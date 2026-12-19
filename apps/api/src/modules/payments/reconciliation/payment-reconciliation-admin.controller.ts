import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { CurrentActor } from '../../../common/decorators/current-actor.decorator';
import { RequireStaffRoles } from '../../../common/decorators/require-actor.decorator';
import { ActorContextGuard } from '../../../common/guards/actor-context.guard';
import {
  PaymentProvider,
  PaymentReconciliationReviewStatus,
  PaymentReconciliationStatus,
  RoleCode,
} from '../../../generated/prisma/client';
import { PaymentReconciliationService } from './payment-reconciliation.service';

class RunReconciliationDto {
  @IsOptional()
  @IsEnum(PaymentProvider)
  provider?: PaymentProvider;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

class ListReconciliationQueryDto {
  @IsOptional()
  @IsEnum(PaymentReconciliationReviewStatus)
  reviewStatus?: PaymentReconciliationReviewStatus;

  @IsOptional()
  @IsEnum(PaymentReconciliationStatus)
  discrepancyStatus?: PaymentReconciliationStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

class ReviewReconciliationDto {
  @IsEnum(['ACKNOWLEDGED', 'RESOLVED'])
  reviewStatus!: 'ACKNOWLEDGED' | 'RESOLVED';

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reviewNote!: string;
}

@ApiTags('Admin Payment Reconciliation')
@ApiBearerAuth('bearer')
@UseGuards(ActorContextGuard)
@RequireStaffRoles(RoleCode.MAIN_ADMIN)
@Controller('admin/payments/reconciliation')
export class PaymentReconciliationAdminController {
  constructor(private readonly reconciliationService: PaymentReconciliationService) {}

  @Post('run')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Run payment and refund reconciliation against active provider (MAIN_ADMIN only)',
  })
  runBatch(@Body() dto: RunReconciliationDto) {
    return this.reconciliationService.runBatchReconciliation(dto);
  }

  @Post('payments/:paymentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reconcile a single internal payment record against the provider' })
  reconcilePayment(@Param('paymentId', new ParseUUIDPipe({ version: '4' })) paymentId: string) {
    return this.reconciliationService.reconcilePaymentById(paymentId);
  }

  @Post('refunds/:refundId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reconcile a single refund record against the provider' })
  reconcileRefund(@Param('refundId', new ParseUUIDPipe({ version: '4' })) refundId: string) {
    return this.reconciliationService.reconcileRefundById(refundId);
  }

  @Get()
  @ApiOperation({ summary: 'List payment and refund reconciliation records and discrepancies' })
  listRecords(@Query() query: ListReconciliationQueryDto) {
    return this.reconciliationService.listRecords(query);
  }

  @Patch(':recordId/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Acknowledge or resolve a reconciliation discrepancy (audit-recorded)' })
  reviewRecord(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('recordId', new ParseUUIDPipe({ version: '4' })) recordId: string,
    @Body() dto: ReviewReconciliationDto,
  ) {
    const reviewerUserId = actor.kind === 'STAFF' ? actor.userId : '';
    return this.reconciliationService.reviewRecord({
      recordId,
      reviewerUserId,
      reviewStatus: dto.reviewStatus,
      reviewNote: dto.reviewNote,
    });
  }
}
