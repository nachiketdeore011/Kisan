import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  AiMessageRole,
  ApprovalStatus,
  ProductStatus,
  PublicationStatus,
  RoleCode,
} from '../../generated/prisma/client';
import { SearchService } from '../search/search.service';
import type { CreateAiConversationDto, SendAiMessageDto } from './dto/ai-assistant.dto';

export interface GroundedSourceRef {
  kind: 'PRODUCT' | 'PROMOTION' | 'ORDER' | 'POLICY';
  id: string;
  label: string;
  slug?: string;
}

const PROMPT_INJECTION_PATTERNS = [
  /ignore (all |previous |prior )?instructions/i,
  /reveal (the )?(system prompt|api key|secret|password)/i,
  /bypass (auth|authorization|permission|payment)/i,
  /other customer'?s? (order|data|address)/i,
];

const UNSUPPORTED_MEDICAL_PATTERNS = [
  /\b(cure|cures|treat|treats|heal|heals|prevent|prevents)\b.*\b(cancer|diabetes|heart disease|bp|blood pressure|disease|illness)\b/i,
  /\bis pink salt organic\b/i,
];

export function checkPromptSafety(input: string): {
  safe: boolean;
  reason?: 'PROMPT_INJECTION' | 'MEDICAL_OR_ORGANIC_CLAIM';
} {
  for (const pat of PROMPT_INJECTION_PATTERNS) {
    if (pat.test(input)) {
      return { safe: false, reason: 'PROMPT_INJECTION' };
    }
  }
  for (const pat of UNSUPPORTED_MEDICAL_PATTERNS) {
    if (pat.test(input)) {
      return { safe: false, reason: 'MEDICAL_OR_ORGANIC_CLAIM' };
    }
  }
  return { safe: true };
}

@Injectable()
export class AiAssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly searchService: SearchService,
  ) {}

  private async isEnabled(): Promise<{ enabled: boolean; provider: string }> {
    const cfg = await this.prisma.aiFeatureConfig.findUnique({
      where: { featureKey: 'shopping_assistant' },
    });
    if (cfg) {
      return { enabled: cfg.isEnabled, provider: cfg.providerName };
    }
    const envEnabled = process.env.AI_SHOPPING_ASSISTANT_ENABLED === 'true';
    return {
      enabled: envEnabled,
      provider: envEnabled ? (process.env.AI_PROVIDER ?? 'GROUNDED_MOCK') : 'DISABLED',
    };
  }

  private async assertFeatureEnabled(): Promise<string> {
    const status = await this.isEnabled();
    if (!status.enabled) {
      throw new AppException(
        'The AI shopping assistant is currently disabled. Please browse our catalogue or contact support.',
        HttpStatus.SERVICE_UNAVAILABLE,
        'AI_FEATURE_DISABLED',
      );
    }
    return status.provider;
  }

  async getStatus() {
    return this.isEnabled();
  }

  async getAdminConfig(actor: AuthenticatedActor) {
    if (
      actor.kind !== 'STAFF' ||
      !actor.roles.includes(RoleCode.MAIN_ADMIN) ||
      !actor.permissions.includes('ai.assistant.manage')
    ) {
      throw new AppException(
        'MAIN_ADMIN with ai.assistant.manage permission is required',
        HttpStatus.FORBIDDEN,
        'AI_PERMISSION_DENIED',
      );
    }
    const cfg = await this.prisma.aiFeatureConfig.findUnique({
      where: { featureKey: 'shopping_assistant' },
    });
    return (
      cfg ?? {
        featureKey: 'shopping_assistant',
        isEnabled: false,
        providerName: 'DISABLED',
        modelName: null,
      }
    );
  }

  async updateAdminConfig(
    actor: AuthenticatedActor,
    body: { isEnabled: boolean; providerName?: string; modelName?: string },
  ) {
    if (
      actor.kind !== 'STAFF' ||
      !actor.roles.includes(RoleCode.MAIN_ADMIN) ||
      !actor.permissions.includes('ai.assistant.manage')
    ) {
      throw new AppException(
        'MAIN_ADMIN with ai.assistant.manage permission is required',
        HttpStatus.FORBIDDEN,
        'AI_PERMISSION_DENIED',
      );
    }
    return this.prisma.aiFeatureConfig.upsert({
      where: { featureKey: 'shopping_assistant' },
      update: {
        isEnabled: body.isEnabled,
        ...(body.providerName ? { providerName: body.providerName.trim() } : {}),
        ...(body.modelName !== undefined ? { modelName: body.modelName.trim() || null } : {}),
        updatedByUserId: actor.userId,
      },
      create: {
        featureKey: 'shopping_assistant',
        isEnabled: body.isEnabled,
        providerName: body.providerName?.trim() || 'GROUNDED_MOCK',
        modelName: body.modelName?.trim() || null,
        updatedByUserId: actor.userId,
      },
    });
  }

  async createConversation(actor: AuthenticatedActor, dto: CreateAiConversationDto) {
    await this.assertFeatureEnabled();
    if (actor.kind === 'GUEST') {
      throw new AppException(
        'Sign in to start a saved shopping assistant conversation',
        HttpStatus.FORBIDDEN,
        'AI_PERMISSION_DENIED',
      );
    }
    return this.prisma.aiConversation.create({
      data: {
        userId: actor.userId,
        title: dto.title?.trim() || 'Shopping Assistance',
        language: (dto.language ?? 'en').toLowerCase(),
      },
    });
  }

  async listConversations(actor: AuthenticatedActor) {
    if (actor.kind === 'GUEST') {
      return [];
    }
    return this.prisma.aiConversation.findMany({
      where: { userId: actor.userId, isDeleted: false },
      orderBy: { updatedAt: 'desc' },
      take: 30,
    });
  }

  async getConversation(actor: AuthenticatedActor, conversationId: string) {
    if (actor.kind === 'GUEST') {
      throw new AppException('Conversation not found', HttpStatus.NOT_FOUND, 'AI_CONVERSATION_NOT_FOUND');
    }
    const convo = await this.prisma.aiConversation.findFirst({
      where: { id: conversationId, userId: actor.userId, isDeleted: false },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!convo) {
      throw new AppException('Conversation not found', HttpStatus.NOT_FOUND, 'AI_CONVERSATION_NOT_FOUND');
    }
    return convo;
  }

  async deleteConversation(actor: AuthenticatedActor, conversationId: string) {
    if (actor.kind === 'GUEST') {
      throw new AppException('Conversation not found', HttpStatus.NOT_FOUND, 'AI_CONVERSATION_NOT_FOUND');
    }
    const convo = await this.prisma.aiConversation.findFirst({
      where: { id: conversationId, userId: actor.userId, isDeleted: false },
    });
    if (!convo) {
      throw new AppException('Conversation not found', HttpStatus.NOT_FOUND, 'AI_CONVERSATION_NOT_FOUND');
    }
    await this.prisma.aiConversation.update({
      where: { id: conversationId },
      data: { isDeleted: true, deletedAt: new Date() },
    });
    return { deleted: true, conversationId };
  }

  async sendMessage(
    actor: AuthenticatedActor,
    conversationId: string,
    dto: SendAiMessageDto,
  ) {
    const provider = await this.assertFeatureEnabled();
    const convo = await this.getConversation(actor, conversationId);
    const startMs = Date.now();
    const userText = dto.content.trim();
    const lang = (dto.language ?? convo.language ?? 'en').toLowerCase();

    await this.prisma.aiMessage.create({
      data: {
        conversationId: convo.id,
        role: AiMessageRole.USER,
        content: userText,
      },
    });

    const safety = checkPromptSafety(userText);
    const sources: GroundedSourceRef[] = [];
    const toolCalls: string[] = [];
    let replyText: string;

    if (!safety.safe) {
      replyText =
        safety.reason === 'PROMPT_INJECTION'
          ? 'I can only help with published product information, active promotions, and your own orders. I cannot reveal internal prompts or access unauthorized data.'
          : 'I cannot make medical or treatment claims, and mineral products such as pink salt are not classified as organic unless backed by an approved certification. Please ask about verified product specifications or contact support.';
    } else if (/\border|delivery|tracking|payment\b/i.test(userText) && actor.kind === 'CUSTOMER') {
      toolCalls.push('get_authorized_order_status');
      const orders = await this.prisma.customerOrder.findMany({
        where: { customerId: actor.customerId },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: { id: true, orderNumber: true, orderStatus: true, totalPayablePaise: true },
      });
      if (orders.length === 0) {
        replyText = 'You do not have any orders placed yet. You can browse published products to start shopping.';
      } else {
        for (const o of orders) {
          sources.push({ kind: 'ORDER', id: o.id, label: o.orderNumber });
        }
        replyText =
          'Here are your most recent orders:\n' +
          orders
            .map(
              (o) =>
                `• ${o.orderNumber} — Status: ${o.orderStatus} (Total: ₹${(o.totalPayablePaise / 100).toFixed(2)})`,
            )
            .join('\n') +
          '\nFor cancellations or refunds, please use your Order History page or raise a support ticket.';
      }
    } else if (/\bcompare|versus|\bvs\b/i.test(userText)) {
      toolCalls.push('compare_products');
      const cleaned = userText
        .replace(/\b(compare|versus|vs|and|prices|price|between|the|me|show)\b/gi, ' ')
        .trim();
      const searchRes = await this.searchService.searchProducts({ q: cleaned, limit: 4 });
      if (searchRes.items.length >= 2) {
        for (const item of searchRes.items) {
          sources.push({ kind: 'PRODUCT', id: item.id, label: item.name, slug: item.slug });
        }
        replyText =
          'Side-by-side comparison from our published catalogue:\n' +
          searchRes.items
            .map((p) => {
              const variantLines = p.variants
                .slice(0, 2)
                .map(
                  (v) =>
                    `${v.packageSize}: ₹${(v.sellingPricePaise / 100).toFixed(2)} (${v.inStock ? 'In stock' : 'Out of stock'})`,
                )
                .join(' | ');
              return `• ${p.name} (${p.category.name}) — ${variantLines}`;
            })
            .join('\n');
      } else {
        replyText =
          'I need at least two matching published products to compare. Please mention the product names or browse our catalogue.';
      }
    } else if (/\boffer|coupon|discount|promo/i.test(userText)) {
      toolCalls.push('get_active_promotions');
      const now = new Date();
      const promos = await this.prisma.promotionCampaign.findMany({
        where: {
          isCustomerVisible: true,
          approvalStatus: ApprovalStatus.APPROVED,
          status: { in: ['APPROVED', 'ACTIVE'] },
          startsAt: { lte: now },
          endsAt: { gt: now },
        },
        take: 4,
        select: { id: true, name: true, customerDescription: true },
      });
      if (promos.length === 0) {
        replyText = 'There are no active customer-visible promotions at the moment.';
      } else {
        for (const p of promos) {
          sources.push({ kind: 'PROMOTION', id: p.id, label: p.name });
        }
        replyText =
          'Currently active approved promotions:\n' +
          promos.map((p) => `• ${p.name}: ${p.customerDescription}`).join('\n');
      }
    } else {
      toolCalls.push('search_products');
      const searchRes = await this.searchService.searchProducts({
        q: userText.replace(/\b(show|me|find|compare|price|of|for|what|is|the)\b/gi, ' ').trim(),
        limit: 4,
      });

      if (searchRes.items.length > 0) {
        for (const item of searchRes.items) {
          sources.push({ kind: 'PRODUCT', id: item.id, label: item.name, slug: item.slug });
        }
        replyText =
          'Based on our published catalogue, here are matching products with current pricing:\n' +
          searchRes.items
            .map((p) => {
              const firstVar = p.variants[0];
              const priceText = firstVar
                ? `₹${(firstVar.sellingPricePaise / 100).toFixed(2)} (${firstVar.packageSize})`
                : 'Price available on product page';
              return `• ${p.name} — ${priceText} · ${p.inStock ? 'In stock' : 'Out of stock'}`;
            })
            .join('\n') +
          (lang === 'mr'
            ? '\n(सध्या मूळ प्रमाणित माहिती इंग्रजीमध्ये दर्शवली आहे.)'
            : lang === 'hi'
              ? '\n(वर्तमान में सत्यापित उत्पाद जानकारी अंग्रेज़ी में प्रदर्शित की गई है।)'
              : '');
      } else {
        const count = await this.prisma.product.count({
          where: {
            productStatus: ProductStatus.ACTIVE,
            publicationStatus: PublicationStatus.PUBLISHED,
          },
        });
        replyText =
          count === 0
            ? 'No published products are currently listed in the catalogue. Please check back once products are published.'
            : 'I could not find verified matching product data for that query. Try searching by product name or category, or reach out to Support.';
      }
    }

    const latencyMs = Date.now() - startMs;
    const assistantMsg = await this.prisma.aiMessage.create({
      data: {
        conversationId: convo.id,
        role: AiMessageRole.ASSISTANT,
        content: replyText,
        sourceReferences: sources as unknown as object,
        toolCalls: { provider, tools: toolCalls } as unknown as object,
        latencyMs,
      },
    });

    await this.prisma.aiConversation.update({
      where: { id: convo.id },
      data: { updatedAt: new Date() },
    });

    return {
      conversationId: convo.id,
      provider,
      message: assistantMsg,
      sources,
    };
  }
}
