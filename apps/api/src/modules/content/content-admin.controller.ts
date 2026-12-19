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
import { ContentService } from './content.service';
import {
  ContentDecisionDto,
  CreateAnnouncementDto,
  CreateContentPageDto,
  PublishContentDto,
  UpdateAnnouncementDto,
  UpdateContentPageDto,
  UploadMediaAssetDto,
} from './dto/content.dto';

@ApiTags('Admin CMS Content')
@ApiBearerAuth('bearer')
@UseFilters(StandardErrorExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/content')
export class ContentAdminController {
  constructor(private readonly contentService: ContentService) {}

  @Get('pages')
  listPages(@CurrentActor() actor: AuthenticatedActor) {
    return this.contentService.listPages(actor);
  }

  @Post('pages')
  @HttpCode(HttpStatus.CREATED)
  createPage(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateContentPageDto) {
    return this.contentService.createPage(actor, dto);
  }

  @Get('pages/:pageId')
  getPage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
  ) {
    return this.contentService.getPageById(actor, pageId);
  }

  @Patch('pages/:pageId')
  updatePage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
    @Body() dto: UpdateContentPageDto,
  ) {
    return this.contentService.updatePage(actor, pageId, dto);
  }

  @Post('pages/:pageId/submit')
  @HttpCode(HttpStatus.OK)
  submitPage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
  ) {
    return this.contentService.submitPage(actor, pageId);
  }

  @Post('pages/:pageId/approve')
  @HttpCode(HttpStatus.OK)
  approvePage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
    @Body() dto: ContentDecisionDto,
  ) {
    return this.contentService.approvePage(actor, pageId, dto);
  }

  @Post('pages/:pageId/reject')
  @HttpCode(HttpStatus.OK)
  rejectPage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
    @Body() dto: ContentDecisionDto,
  ) {
    return this.contentService.rejectPage(actor, pageId, dto);
  }

  @Post('pages/:pageId/publish')
  @HttpCode(HttpStatus.OK)
  publishPage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
    @Body() dto: PublishContentDto,
  ) {
    return this.contentService.publishPage(actor, pageId, dto);
  }

  @Post('pages/:pageId/archive')
  @HttpCode(HttpStatus.OK)
  archivePage(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
  ) {
    return this.contentService.archivePage(actor, pageId);
  }

  @Get('pages/:pageId/revisions')
  listRevisions(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('pageId', new ParseUUIDPipe({ version: '4' })) pageId: string,
  ) {
    return this.contentService.listRevisions(actor, pageId);
  }

  @Post('announcements')
  @HttpCode(HttpStatus.CREATED)
  createAnnouncement(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateAnnouncementDto,
  ) {
    return this.contentService.createAnnouncement(actor, dto);
  }

  @Patch('announcements/:announcementId')
  updateAnnouncement(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('announcementId', new ParseUUIDPipe({ version: '4' })) announcementId: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.contentService.updateAnnouncement(actor, announcementId, dto);
  }

  @Get('media')
  listMedia(@CurrentActor() actor: AuthenticatedActor) {
    return this.contentService.listMedia(actor);
  }

  @Post('media')
  @HttpCode(HttpStatus.CREATED)
  uploadMedia(@CurrentActor() actor: AuthenticatedActor, @Body() dto: UploadMediaAssetDto) {
    return this.contentService.uploadMedia(actor, dto);
  }

  @Delete('media/:mediaId')
  deleteMedia(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('mediaId', new ParseUUIDPipe({ version: '4' })) mediaId: string,
  ) {
    return this.contentService.deleteMedia(actor, mediaId);
  }
}
