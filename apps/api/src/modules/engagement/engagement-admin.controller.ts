import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { ProductReviewStatus } from '../../generated/prisma/client';
import { EngagementExceptionFilter } from './engagement-exception.filter';
import { EngagementService } from './engagement.service';
import { AdminReviewsQueryDto, ReviewModerationDecisionDto } from './dto/engagement.dto';

@ApiTags('Admin Review Moderation')
@ApiBearerAuth('bearer')
@UseFilters(EngagementExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/reviews')
export class EngagementAdminController {
  constructor(private readonly engagementService: EngagementService) {}

  @Get()
  @ApiOperation({ summary: 'List product reviews for moderation' })
  listReviews(@CurrentActor() actor: AuthenticatedActor, @Query() query: AdminReviewsQueryDto) {
    return this.engagementService.listAdminReviews(actor, query);
  }

  @Get(':reviewId')
  @ApiOperation({ summary: 'Get review details and immutable moderation audit history' })
  getReview(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
  ) {
    return this.engagementService.getAdminReviewById(actor, reviewId);
  }

  @Post(':reviewId/approve')
  @HttpCode(HttpStatus.OK)
  approveReview(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
    @Body() dto: ReviewModerationDecisionDto,
  ) {
    return this.engagementService.moderateReview(
      actor,
      reviewId,
      ProductReviewStatus.APPROVED,
      dto,
    );
  }

  @Post(':reviewId/reject')
  @HttpCode(HttpStatus.OK)
  rejectReview(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
    @Body() dto: ReviewModerationDecisionDto,
  ) {
    return this.engagementService.moderateReview(
      actor,
      reviewId,
      ProductReviewStatus.REJECTED,
      dto,
    );
  }

  @Post(':reviewId/hide')
  @HttpCode(HttpStatus.OK)
  hideReview(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
    @Body() dto: ReviewModerationDecisionDto,
  ) {
    return this.engagementService.moderateReview(
      actor,
      reviewId,
      ProductReviewStatus.HIDDEN,
      dto,
    );
  }
}
