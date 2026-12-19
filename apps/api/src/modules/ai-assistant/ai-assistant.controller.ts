import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { StandardErrorExceptionFilter } from '../../common/filters/standard-error-exception.filter';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { AiAssistantService } from './ai-assistant.service';
import { CreateAiConversationDto, SendAiMessageDto } from './dto/ai-assistant.dto';

@ApiTags('AI Shopping Assistant')
@UseFilters(StandardErrorExceptionFilter)
@Controller()
export class AiAssistantController {
  constructor(private readonly aiService: AiAssistantService) {}

  @Get('ai/shopping/status')
  getStatus() {
    return this.aiService.getStatus();
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('admin/ai/config')
  getAdminConfig(@CurrentActor() actor: AuthenticatedActor) {
    return this.aiService.getAdminConfig(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Patch('admin/ai/config')
  updateAdminConfig(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() body: { isEnabled: boolean; providerName?: string; modelName?: string },
  ) {
    return this.aiService.updateAdminConfig(actor, body);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('ai/shopping/conversations')
  @HttpCode(HttpStatus.CREATED)
  createConversation(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateAiConversationDto,
  ) {
    return this.aiService.createConversation(actor, dto);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('ai/shopping/conversations')
  listConversations(@CurrentActor() actor: AuthenticatedActor) {
    return this.aiService.listConversations(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('ai/shopping/conversations/:conversationId')
  getConversation(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('conversationId', new ParseUUIDPipe({ version: '4' })) conversationId: string,
  ) {
    return this.aiService.getConversation(actor, conversationId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('ai/shopping/conversations/:conversationId/messages')
  @HttpCode(HttpStatus.CREATED)
  sendMessage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('conversationId', new ParseUUIDPipe({ version: '4' })) conversationId: string,
    @Body() dto: SendAiMessageDto,
  ) {
    return this.aiService.sendMessage(actor, conversationId, dto);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Delete('ai/shopping/conversations/:conversationId')
  deleteConversation(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('conversationId', new ParseUUIDPipe({ version: '4' })) conversationId: string,
  ) {
    return this.aiService.deleteConversation(actor, conversationId);
  }
}
