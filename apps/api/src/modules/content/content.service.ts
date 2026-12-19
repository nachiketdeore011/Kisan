import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  ContentPageStatus,
  ContentPageType,
  Prisma,
  RoleCode,
} from '../../generated/prisma/client';
import { MinioObjectStorageService } from '../../shared/storage/minio-object-storage.service';
import type {
  ContentDecisionDto,
  CreateAnnouncementDto,
  CreateContentPageDto,
  PublishContentDto,
  UpdateAnnouncementDto,
  UpdateContentPageDto,
  UploadMediaAssetDto,
} from './dto/content.dto';

const ALLOWED_MEDIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const LEGAL_PAGE_TYPES = new Set<ContentPageType>([
  ContentPageType.PRIVACY_POLICY,
  ContentPageType.TERMS,
  ContentPageType.SHIPPING_POLICY,
  ContentPageType.REFUND_POLICY,
]);

export function verifyImageMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly objectStorage: MinioObjectStorageService,
  ) {}

  private assertPermission(
    actor: AuthenticatedActor,
    permission: string,
    requireMainAdmin = false,
  ): Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new AppException(
        'Staff authorization is required for CMS operations',
        HttpStatus.FORBIDDEN,
        'CONTENT_PERMISSION_DENIED',
      );
    }
    if (requireMainAdmin && !actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new AppException(
        'Only the main administrator can perform this CMS action',
        HttpStatus.FORBIDDEN,
        'CONTENT_MAIN_ADMIN_REQUIRED',
      );
    }
    if (!actor.permissions.includes(permission)) {
      throw new AppException(
        `Missing required permission: ${permission}`,
        HttpStatus.FORBIDDEN,
        'CONTENT_PERMISSION_DENIED',
      );
    }
    return actor;
  }

  // Public APIs
  async getPublishedPageBySlug(slug: string, locale = 'en') {
    const page = await this.prisma.contentPage.findFirst({
      where: {
        slug: slug.trim().toLowerCase(),
        status: ContentPageStatus.PUBLISHED,
      },
      include: {
        blocks: {
          where: { isVisible: true },
          orderBy: { sortOrder: 'asc' },
          include: { mediaAsset: { select: { id: true, storageKey: true, altText: true, mimeType: true } } },
        },
        translations: {
          where: { locale: locale.toLowerCase(), approvalStatus: ApprovalStatus.APPROVED },
          take: 1,
        },
      },
    });
    if (!page) {
      throw new AppException('Published content page not found', HttpStatus.NOT_FOUND, 'CONTENT_NOT_FOUND');
    }

    const tr = page.translations[0];
    return {
      id: page.id,
      slug: page.slug,
      pageType: page.pageType,
      locale: tr ? locale : 'en',
      isFallback: !tr && locale !== 'en',
      title: tr?.title ?? page.title,
      seoTitle: tr?.seoTitle ?? page.seoTitle,
      seoDescription: tr?.seoDescription ?? page.seoDescription,
      publishedAt: page.publishedAt,
      blocks: tr?.blocksJson ?? page.blocks,
    };
  }

  async getHomepage(locale = 'en') {
    try {
      return await this.getPublishedPageBySlug('homepage', locale);
    } catch {
      return {
        slug: 'homepage',
        pageType: ContentPageType.HOMEPAGE,
        locale,
        isFallback: true,
        title: 'Storefront Homepage',
        blocks: [],
      };
    }
  }

  async getActiveAnnouncements(language = 'en', placement = 'TOP_BAR') {
    const now = new Date();
    return this.prisma.announcement.findMany({
      where: {
        isActive: true,
        placement,
        language: { in: [language.toLowerCase(), 'en'] },
        OR: [{ startsAt: null }, { startsAt: { lte: now } }],
        AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      take: 10,
    });
  }

  // Admin APIs
  async listPages(actor: AuthenticatedActor) {
    this.assertPermission(actor, 'content.read');
    return this.prisma.contentPage.findMany({
      include: { _count: { select: { blocks: true, revisions: true } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getPageById(actor: AuthenticatedActor, pageId: string) {
    this.assertPermission(actor, 'content.read');
    const page = await this.prisma.contentPage.findUnique({
      where: { id: pageId },
      include: {
        blocks: { orderBy: { sortOrder: 'asc' }, include: { mediaAsset: true } },
        approvalHistory: { orderBy: { recordedAt: 'desc' } },
      },
    });
    if (!page) {
      throw new AppException('Content page not found', HttpStatus.NOT_FOUND, 'CONTENT_NOT_FOUND');
    }
    return page;
  }

  async createPage(actor: AuthenticatedActor, dto: CreateContentPageDto) {
    const staff = this.assertPermission(actor, 'content.manage');
    const existing = await this.prisma.contentPage.findUnique({ where: { slug: dto.slug } });
    if (existing) {
      throw new AppException('A content page with this slug already exists', HttpStatus.CONFLICT, 'CONTENT_SLUG_EXISTS');
    }

    return this.prisma.$transaction(async (tx) => {
      const page = await tx.contentPage.create({
        data: {
          title: dto.title.trim(),
          slug: dto.slug.trim().toLowerCase(),
          pageType: dto.pageType,
          status: ContentPageStatus.DRAFT,
          seoTitle: dto.seoTitle?.trim() || null,
          seoDescription: dto.seoDescription?.trim() || null,
          canonicalPath: dto.canonicalPath?.trim() || null,
          createdByUserId: staff.userId,
          updatedByUserId: staff.userId,
          blocks: {
            create: (dto.blocks ?? []).map((b, idx) => ({
              blockType: b.blockType,
              config: b.config as Prisma.InputJsonValue,
              sortOrder: b.sortOrder ?? idx,
              isVisible: b.isVisible ?? true,
              mediaAssetId: b.mediaAssetId ?? null,
            })),
          },
        },
        include: { blocks: { orderBy: { sortOrder: 'asc' } } },
      });

      await tx.contentRevision.create({
        data: {
          pageId: page.id,
          revisionNumber: 1,
          previousSnapshot: Prisma.JsonNull,
          updatedSnapshot: page as unknown as Prisma.InputJsonValue,
          changeDescription: 'Initial draft created',
          authorUserId: staff.userId,
        },
      });
      return page;
    });
  }

  async updatePage(actor: AuthenticatedActor, pageId: string, dto: UpdateContentPageDto) {
    const staff = this.assertPermission(actor, 'content.manage');
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.contentPage.findUnique({
        where: { id: pageId },
        include: { blocks: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!existing) {
        throw new AppException('Content page not found', HttpStatus.NOT_FOUND, 'CONTENT_NOT_FOUND');
      }

      const lastRev = await tx.contentRevision.findFirst({
        where: { pageId },
        orderBy: { revisionNumber: 'desc' },
      });

      if (dto.blocks) {
        await tx.contentBlock.deleteMany({ where: { pageId } });
        await tx.contentBlock.createMany({
          data: dto.blocks.map((b, idx) => ({
            pageId,
            blockType: b.blockType,
            config: b.config as Prisma.InputJsonValue,
            sortOrder: b.sortOrder ?? idx,
            isVisible: b.isVisible ?? true,
            mediaAssetId: b.mediaAssetId ?? null,
          })),
        });
      }

      const updated = await tx.contentPage.update({
        where: { id: pageId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.seoTitle !== undefined ? { seoTitle: dto.seoTitle.trim() || null } : {}),
          ...(dto.seoDescription !== undefined ? { seoDescription: dto.seoDescription.trim() || null } : {}),
          status: ContentPageStatus.DRAFT,
          updatedByUserId: staff.userId,
        },
        include: { blocks: { orderBy: { sortOrder: 'asc' } } },
      });

      await tx.contentRevision.create({
        data: {
          pageId,
          revisionNumber: (lastRev?.revisionNumber ?? 0) + 1,
          previousSnapshot: existing as unknown as Prisma.InputJsonValue,
          updatedSnapshot: updated as unknown as Prisma.InputJsonValue,
          changeDescription: dto.changeDescription.trim(),
          authorUserId: staff.userId,
        },
      });
      return updated;
    });
  }

  async submitPage(actor: AuthenticatedActor, pageId: string) {
    const staff = this.assertPermission(actor, 'content.manage');
    const page = await this.prisma.contentPage.findUnique({ where: { id: pageId } });
    if (!page) throw new AppException('Content page not found', HttpStatus.NOT_FOUND, 'CONTENT_NOT_FOUND');
    return this.prisma.contentPage.update({
      where: { id: pageId },
      data: { status: ContentPageStatus.PENDING_APPROVAL, updatedByUserId: staff.userId },
    });
  }

  async approvePage(actor: AuthenticatedActor, pageId: string, dto: ContentDecisionDto) {
    const staff = this.assertPermission(actor, 'content.approve', true);
    return this.prisma.$transaction(async (tx) => {
      const page = await tx.contentPage.findUnique({ where: { id: pageId } });
      if (!page) throw new AppException('Content page not found', HttpStatus.NOT_FOUND, 'CONTENT_NOT_FOUND');
      const updated = await tx.contentPage.update({
        where: { id: pageId },
        data: { status: ContentPageStatus.APPROVED, updatedByUserId: staff.userId },
      });
      await tx.contentApprovalHistory.create({
        data: {
          pageId,
          decision: ApprovalStatus.APPROVED,
          reason: dto.reason?.trim() || null,
          proposedByUserId: page.updatedByUserId ?? page.createdByUserId,
          decidedByUserId: staff.userId,
        },
      });
      return updated;
    });
  }

  async rejectPage(actor: AuthenticatedActor, pageId: string, dto: ContentDecisionDto) {
    const staff = this.assertPermission(actor, 'content.approve', true);
    return this.prisma.$transaction(async (tx) => {
      const page = await tx.contentPage.findUnique({ where: { id: pageId } });
      if (!page) throw new AppException('Content page not found', HttpStatus.NOT_FOUND, 'CONTENT_NOT_FOUND');
      const updated = await tx.contentPage.update({
        where: { id: pageId },
        data: { status: ContentPageStatus.REJECTED, updatedByUserId: staff.userId },
      });
      await tx.contentApprovalHistory.create({
        data: {
          pageId,
          decision: ApprovalStatus.REJECTED,
          reason: dto.reason?.trim() || 'Rejected by reviewer',
          proposedByUserId: page.updatedByUserId ?? page.createdByUserId,
          decidedByUserId: staff.userId,
        },
      });
      return updated;
    });
  }

  async publishPage(actor: AuthenticatedActor, pageId: string, dto: PublishContentDto) {
    const staff = this.assertPermission(actor, 'content.publish');
    const page = await this.prisma.contentPage.findUnique({ where: { id: pageId } });
    if (!page) throw new AppException('Content page not found', HttpStatus.NOT_FOUND, 'CONTENT_NOT_FOUND');
    if (
      LEGAL_PAGE_TYPES.has(page.pageType) &&
      page.status !== ContentPageStatus.APPROVED &&
      !staff.roles.includes(RoleCode.MAIN_ADMIN)
    ) {
      throw new AppException(
        'Legal and policy pages must be approved by MAIN_ADMIN before publication',
        HttpStatus.CONFLICT,
        'CONTENT_APPROVAL_REQUIRED',
      );
    }

    const scheduledAt = dto.scheduledAt ? new Date(dto.scheduledAt) : null;
    const isFuture = scheduledAt && scheduledAt > new Date();

    return this.prisma.contentPage.update({
      where: { id: pageId },
      data: {
        status: isFuture ? ContentPageStatus.SCHEDULED : ContentPageStatus.PUBLISHED,
        scheduledAt: isFuture ? scheduledAt : null,
        publishedAt: isFuture ? null : new Date(),
        updatedByUserId: staff.userId,
      },
    });
  }

  async archivePage(actor: AuthenticatedActor, pageId: string) {
    const staff = this.assertPermission(actor, 'content.manage');
    return this.prisma.contentPage.update({
      where: { id: pageId },
      data: { status: ContentPageStatus.ARCHIVED, updatedByUserId: staff.userId },
    });
  }

  async listRevisions(actor: AuthenticatedActor, pageId: string) {
    this.assertPermission(actor, 'content.read');
    return this.prisma.contentRevision.findMany({
      where: { pageId },
      orderBy: { revisionNumber: 'desc' },
    });
  }

  async createAnnouncement(actor: AuthenticatedActor, dto: CreateAnnouncementDto) {
    this.assertPermission(actor, 'content.manage');
    return this.prisma.announcement.create({
      data: {
        text: dto.text.trim(),
        placement: dto.placement ?? 'TOP_BAR',
        language: (dto.language ?? 'en').toLowerCase(),
        linkUrl: dto.linkUrl?.trim() || null,
        priority: dto.priority ?? 0,
        isActive: dto.isActive ?? true,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
        endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
      },
    });
  }

  async updateAnnouncement(
    actor: AuthenticatedActor,
    announcementId: string,
    dto: UpdateAnnouncementDto,
  ) {
    this.assertPermission(actor, 'content.manage');
    return this.prisma.announcement.update({
      where: { id: announcementId },
      data: {
        ...(dto.text !== undefined ? { text: dto.text.trim() } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.linkUrl !== undefined ? { linkUrl: dto.linkUrl.trim() || null } : {}),
      },
    });
  }

  async listMedia(actor: AuthenticatedActor) {
    this.assertPermission(actor, 'content.read');
    return this.prisma.mediaAsset.findMany({
      include: { _count: { select: { contentBlocks: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async uploadMedia(actor: AuthenticatedActor, dto: UploadMediaAssetDto) {
    const staff = this.assertPermission(actor, 'content.media.manage');
    if (!ALLOWED_MEDIA_MIMES.has(dto.mimeType)) {
      throw new AppException('Only JPEG, PNG, and WebP images are permitted', HttpStatus.BAD_REQUEST, 'CONTENT_MEDIA_INVALID');
    }

    const buffer = Buffer.from(dto.contentBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_MEDIA_BYTES || !verifyImageMagicBytes(buffer, dto.mimeType)) {
      throw new AppException(
        'Uploaded file failed image signature or size validation (max 5 MB)',
        HttpStatus.BAD_REQUEST,
        'CONTENT_MEDIA_INVALID',
      );
    }

    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const ext = dto.mimeType === 'image/png' ? 'png' : dto.mimeType === 'image/webp' ? 'webp' : 'jpg';
    const bucketName = this.objectStorage.getDefaultSupportBucket();
    const storageKey = `cms/${randomUUID()}.${ext}`;

    await this.objectStorage.putPrivateBinaryObject({
      bucketName,
      objectKey: storageKey,
      buffer,
      contentType: dto.mimeType,
      sha256Checksum: sha256,
      errorCode: 'CONTENT_MEDIA_INVALID',
    });

    return this.prisma.mediaAsset.create({
      data: {
        bucketName,
        storageKey,
        originalFilename: dto.originalFilename.trim(),
        mimeType: dto.mimeType,
        fileSizeBytes: buffer.length,
        altText: dto.altText.trim(),
        sha256Checksum: sha256,
        uploadedByUserId: staff.userId,
      },
    });
  }

  async deleteMedia(actor: AuthenticatedActor, mediaId: string) {
    this.assertPermission(actor, 'content.media.manage');
    const inUse = await this.prisma.contentBlock.count({
      where: { mediaAssetId: mediaId, page: { status: ContentPageStatus.PUBLISHED } },
    });
    if (inUse > 0) {
      throw new AppException(
        'Cannot delete media asset referenced by published content',
        HttpStatus.CONFLICT,
        'CONTENT_MEDIA_IN_USE',
      );
    }
    await this.prisma.mediaAsset.delete({ where: { id: mediaId } });
    return { deleted: true, id: mediaId };
  }
}
