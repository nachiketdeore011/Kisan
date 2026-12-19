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
import { InventoryBatchStatus } from '../../generated/prisma/client';
import { InventoryAdminService } from './inventory-admin.service';
import { InventoryExceptionFilter } from './inventory-exception.filter';
import {
  BatchStatusReasonDto,
  CreatePurchaseReceiptDto,
  InspectPurchaseReceiptDto,
  InventoryAlertQueryDto,
  InventoryBalanceQueryDto,
  InventoryBatchQueryDto,
  InventoryMovementQueryDto,
  InventoryReceiptQueryDto,
  StockAdjustmentDto,
  StockTransferDto,
  SubmitPurchaseReceiptDto,
} from './dto/inventory.dto';

@ApiTags('Admin Inventory & Warehouse Operations')
@ApiBearerAuth('bearer')
@UseFilters(InventoryExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/inventory')
export class InventoryAdminController {
  constructor(private readonly inventoryService: InventoryAdminService) {}

  @Get('receipts')
  @ApiOperation({ summary: 'List goods receipt notes (GRNs)' })
  listReceipts(@CurrentActor() actor: AuthenticatedActor, @Query() query: InventoryReceiptQueryDto) {
    return this.inventoryService.listReceipts(actor, query);
  }

  @Post('receipts')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a draft goods receipt note (GRN)' })
  createReceipt(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreatePurchaseReceiptDto) {
    return this.inventoryService.createReceipt(actor, dto);
  }

  @Get('receipts/:receiptId')
  @ApiOperation({ summary: 'Get GRN details including batches and inspections' })
  getReceipt(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('receiptId', new ParseUUIDPipe({ version: '4' })) receiptId: string,
  ) {
    return this.inventoryService.getReceiptById(actor, receiptId);
  }

  @Post('receipts/:receiptId/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit received quantities and create quarantined batches' })
  submitReceipt(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('receiptId', new ParseUUIDPipe({ version: '4' })) receiptId: string,
    @Body() dto: SubmitPurchaseReceiptDto,
  ) {
    return this.inventoryService.submitReceipt(actor, receiptId, dto);
  }

  @Post('receipts/:receiptId/inspect')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Inspect GRN batches with partial acceptance/rejection' })
  inspectReceipt(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('receiptId', new ParseUUIDPipe({ version: '4' })) receiptId: string,
    @Body() dto: InspectPurchaseReceiptDto,
  ) {
    return this.inventoryService.inspectReceipt(actor, receiptId, dto);
  }

  @Post('receipts/:receiptId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Idempotently complete an inspected GRN' })
  completeReceipt(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('receiptId', new ParseUUIDPipe({ version: '4' })) receiptId: string,
  ) {
    return this.inventoryService.completeReceipt(actor, receiptId);
  }

  @Get('batches')
  @ApiOperation({ summary: 'List inventory batches ordered FEFO/FIFO' })
  listBatches(@CurrentActor() actor: AuthenticatedActor, @Query() query: InventoryBatchQueryDto) {
    return this.inventoryService.listBatches(actor, query);
  }

  @Get('batches/:batchId')
  @ApiOperation({ summary: 'Get batch detail, balances, inspections & movements' })
  getBatch(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('batchId', new ParseUUIDPipe({ version: '4' })) batchId: string,
  ) {
    return this.inventoryService.getBatchById(actor, batchId);
  }

  @Post('batches/:batchId/quarantine')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move a batch into quarantine' })
  quarantineBatch(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('batchId', new ParseUUIDPipe({ version: '4' })) batchId: string,
    @Body() dto: BatchStatusReasonDto,
  ) {
    return this.inventoryService.changeBatchStatus(
      actor,
      batchId,
      InventoryBatchStatus.QUARANTINED,
      dto,
    );
  }

  @Post('batches/:batchId/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release a qualified batch for sale' })
  releaseBatch(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('batchId', new ParseUUIDPipe({ version: '4' })) batchId: string,
    @Body() dto: BatchStatusReasonDto,
  ) {
    return this.inventoryService.changeBatchStatus(
      actor,
      batchId,
      InventoryBatchStatus.RELEASED,
      dto,
    );
  }

  @Post('batches/:batchId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hold/block a batch from allocation' })
  blockBatch(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('batchId', new ParseUUIDPipe({ version: '4' })) batchId: string,
    @Body() dto: BatchStatusReasonDto,
  ) {
    return this.inventoryService.changeBatchStatus(
      actor,
      batchId,
      InventoryBatchStatus.ON_HOLD,
      dto,
    );
  }

  @Get('balances')
  @ApiOperation({ summary: 'List current stock balances per batch and warehouse' })
  listBalances(@CurrentActor() actor: AuthenticatedActor, @Query() query: InventoryBalanceQueryDto) {
    return this.inventoryService.listBalances(actor, query);
  }

  @Get('movements')
  @ApiOperation({ summary: 'List immutable stock movement ledger entries' })
  listMovements(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: InventoryMovementQueryDto,
  ) {
    return this.inventoryService.listMovements(actor, query);
  }

  @Post('adjustments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Apply a controlled manual stock adjustment with ledger entry' })
  adjustStock(@CurrentActor() actor: AuthenticatedActor, @Body() dto: StockAdjustmentDto) {
    return this.inventoryService.adjustStock(actor, dto);
  }

  @Post('transfers')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Transfer batch stock between warehouses atomically' })
  transferStock(@CurrentActor() actor: AuthenticatedActor, @Body() dto: StockTransferDto) {
    return this.inventoryService.transferStock(actor, dto);
  }

  @Get('alerts')
  @ApiOperation({ summary: 'List inventory low-stock, expiry, and quarantine alerts' })
  listAlerts(@CurrentActor() actor: AuthenticatedActor, @Query() query: InventoryAlertQueryDto) {
    return this.inventoryService.listAlerts(actor, query);
  }

  @Post('alerts/evaluate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Scan stock and expiry rules to persist current inventory alerts' })
  evaluateAlerts(@CurrentActor() actor: AuthenticatedActor) {
    return this.inventoryService.evaluateAndPersistAlerts(actor);
  }

  @Post('alerts/:alertId/acknowledge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Acknowledge an inventory alert' })
  acknowledgeAlert(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('alertId', new ParseUUIDPipe({ version: '4' })) alertId: string,
  ) {
    return this.inventoryService.acknowledgeAlert(actor, alertId);
  }
}
