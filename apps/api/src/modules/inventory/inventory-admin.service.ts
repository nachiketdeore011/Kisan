import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  BatchInspectionStatus,
  InventoryAlertSeverity,
  InventoryAlertStatus,
  InventoryAlertType,
  InventoryBatchStatus,
  PurchaseReceiptStatus,
  StockMovementType,
} from '../../generated/prisma/client';
import { INVENTORY_PERMISSIONS, InventoryAccessPolicy } from './inventory-access.policy';
import { INVENTORY_ERROR_CODES } from './inventory-errors';
import type {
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

@Injectable()
export class InventoryAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessPolicy: InventoryAccessPolicy,
  ) {}

  private generateGrnNumber(): string {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    return `GRN-${date}-${suffix}`;
  }

  async listReceipts(actor: AuthenticatedActor, query: InventoryReceiptQueryDto) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.READ);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      ...(query.status ? { receiptStatus: query.status } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.purchaseReceipt.findMany({
        where,
        include: {
          supplier: { select: { id: true, businessName: true, supplierCode: true } },
          warehouse: { select: { id: true, name: true, warehouseCode: true } },
          items: { include: { batches: true, productVariant: { select: { id: true, sku: true, variantName: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.purchaseReceipt.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getReceiptById(actor: AuthenticatedActor, receiptId: string) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.READ);
    const receipt = await this.prisma.purchaseReceipt.findUnique({
      where: { id: receiptId },
      include: {
        supplier: true,
        warehouse: true,
        items: {
          include: {
            productVariant: { select: { id: true, sku: true, variantName: true } },
            batches: { include: { inspections: true, balances: true } },
          },
        },
      },
    });
    if (!receipt) {
      throw new AppException(
        'Purchase receipt (GRN) not found',
        HttpStatus.NOT_FOUND,
        INVENTORY_ERROR_CODES.INVENTORY_RECEIPT_NOT_FOUND,
      );
    }
    return receipt;
  }

  async createReceipt(actor: AuthenticatedActor, dto: CreatePurchaseReceiptDto) {
    const staff = this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.RECEIVE);

    const [supplier, warehouse] = await Promise.all([
      this.prisma.supplier.findUnique({ where: { id: dto.supplierId } }),
      this.prisma.warehouse.findUnique({ where: { id: dto.warehouseId } }),
    ]);
    if (!supplier) {
      throw new AppException(
        'Supplier not found',
        HttpStatus.NOT_FOUND,
        INVENTORY_ERROR_CODES.INVENTORY_SUPPLIER_NOT_FOUND,
      );
    }
    if (!warehouse) {
      throw new AppException(
        'Warehouse not found',
        HttpStatus.NOT_FOUND,
        INVENTORY_ERROR_CODES.INVENTORY_WAREHOUSE_NOT_FOUND,
      );
    }

    const variantIds = Array.from(new Set(dto.items.map((i) => i.productVariantId)));
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      select: { id: true },
    });
    if (variants.length !== variantIds.length) {
      throw new AppException(
        'One or more referenced product variants do not exist',
        HttpStatus.NOT_FOUND,
        INVENTORY_ERROR_CODES.INVENTORY_VARIANT_NOT_FOUND,
      );
    }

    return this.prisma.purchaseReceipt.create({
      data: {
        grnNumber: this.generateGrnNumber(),
        supplierId: dto.supplierId,
        warehouseId: dto.warehouseId,
        supplierInvoiceNumber: dto.supplierInvoiceNumber?.trim() || null,
        expectedArrivalDate: dto.expectedArrivalDate ? new Date(dto.expectedArrivalDate) : null,
        receiptStatus: PurchaseReceiptStatus.DRAFT,
        receivedByStaffId: staff.staffId,
        notes: dto.notes?.trim() || null,
        items: {
          create: dto.items.map((item) => ({
            productVariantId: item.productVariantId,
            quantityExpected: item.quantityExpected,
            quantityReceived: item.quantityReceived ?? 0,
            unitPurchaseCostPaise: item.unitPurchaseCostPaise,
            notes: item.notes?.trim() || null,
          })),
        },
      },
      include: { items: true },
    });
  }

  async submitReceipt(
    actor: AuthenticatedActor,
    receiptId: string,
    dto: SubmitPurchaseReceiptDto,
  ) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.RECEIVE);

    return this.prisma.$transaction(async (tx) => {
      const receipt = await tx.purchaseReceipt.findUnique({
        where: { id: receiptId },
        include: { items: true },
      });
      if (!receipt) {
        throw new AppException(
          'Purchase receipt (GRN) not found',
          HttpStatus.NOT_FOUND,
          INVENTORY_ERROR_CODES.INVENTORY_RECEIPT_NOT_FOUND,
        );
      }
      if (
        receipt.receiptStatus !== PurchaseReceiptStatus.DRAFT &&
        receipt.receiptStatus !== PurchaseReceiptStatus.EXPECTED
      ) {
        throw new AppException(
          'Only DRAFT or EXPECTED receipts can be submitted as received',
          HttpStatus.CONFLICT,
          INVENTORY_ERROR_CODES.INVENTORY_RECEIPT_INVALID_STATUS,
        );
      }

      const itemMap = new Map(receipt.items.map((i) => [i.id, i]));
      const now = new Date();
      let allMatchExpected = true;

      for (const entry of dto.items) {
        const line = itemMap.get(entry.receiptItemId);
        if (!line) {
          throw new AppException(
            'Receipt line item does not belong to this GRN',
            HttpStatus.BAD_REQUEST,
            INVENTORY_ERROR_CODES.INVENTORY_INSPECTION_INVALID,
          );
        }
        if (entry.quantityReceived < line.quantityExpected) {
          allMatchExpected = false;
        }

        await tx.purchaseReceiptItem.update({
          where: { id: line.id },
          data: { quantityReceived: entry.quantityReceived },
        });

        await tx.inventoryBatch.create({
          data: {
            batchNumber: entry.batchNumber.trim(),
            productVariantId: line.productVariantId,
            supplierId: receipt.supplierId,
            purchaseReceiptItemId: line.id,
            warehouseId: receipt.warehouseId,
            warehouseLocationId: entry.warehouseLocationId ?? null,
            manufacturingDate: entry.manufacturingDate ? new Date(entry.manufacturingDate) : null,
            expiryDate: entry.expiryDate ? new Date(entry.expiryDate) : null,
            receivedDate: now,
            receivedQuantity: entry.quantityReceived,
            acceptedQuantity: 0,
            rejectedQuantity: 0,
            currentBatchQuantity: 0,
            batchStatus: InventoryBatchStatus.QUARANTINED,
            inspectionStatus: BatchInspectionStatus.PENDING,
          },
        });
      }

      return tx.purchaseReceipt.update({
        where: { id: receipt.id },
        data: {
          receiptStatus: allMatchExpected
            ? PurchaseReceiptStatus.INSPECTION_PENDING
            : PurchaseReceiptStatus.PARTIALLY_RECEIVED,
          actualReceivedDate: now,
        },
        include: { items: { include: { batches: true } } },
      });
    });
  }

  async inspectReceipt(
    actor: AuthenticatedActor,
    receiptId: string,
    dto: InspectPurchaseReceiptDto,
  ) {
    const staff = this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.INSPECT);

    return this.prisma.$transaction(async (tx) => {
      const receipt = await tx.purchaseReceipt.findUnique({
        where: { id: receiptId },
        include: { items: { include: { batches: true } } },
      });
      if (!receipt) {
        throw new AppException(
          'Purchase receipt (GRN) not found',
          HttpStatus.NOT_FOUND,
          INVENTORY_ERROR_CODES.INVENTORY_RECEIPT_NOT_FOUND,
        );
      }
      if (
        receipt.receiptStatus !== PurchaseReceiptStatus.INSPECTION_PENDING &&
        receipt.receiptStatus !== PurchaseReceiptStatus.PARTIALLY_RECEIVED &&
        receipt.receiptStatus !== PurchaseReceiptStatus.RECEIVED
      ) {
        throw new AppException(
          'Receipt is not eligible for inspection in its current status',
          HttpStatus.CONFLICT,
          INVENTORY_ERROR_CODES.INVENTORY_RECEIPT_INVALID_STATUS,
        );
      }

      const now = new Date();
      for (const entry of dto.batches) {
        const batch = await tx.inventoryBatch.findUnique({
          where: { id: entry.inventoryBatchId },
          include: { purchaseReceiptItem: true },
        });
        if (!batch || batch.purchaseReceiptItem.receiptId !== receipt.id) {
          throw new AppException(
            'Batch does not belong to this purchase receipt',
            HttpStatus.NOT_FOUND,
            INVENTORY_ERROR_CODES.INVENTORY_BATCH_NOT_FOUND,
          );
        }
        if (entry.acceptedQuantity + entry.rejectedQuantity > batch.receivedQuantity) {
          throw new AppException(
            'Accepted plus rejected quantity cannot exceed received quantity',
            HttpStatus.BAD_REQUEST,
            INVENTORY_ERROR_CODES.INVENTORY_INSPECTION_INVALID,
          );
        }

        const inspectionStatus =
          entry.acceptedQuantity === batch.receivedQuantity && entry.rejectedQuantity === 0
            ? BatchInspectionStatus.PASSED
            : entry.acceptedQuantity === 0
              ? BatchInspectionStatus.FAILED
              : BatchInspectionStatus.PARTIALLY_PASSED;

        const batchStatus =
          entry.acceptedQuantity > 0
            ? InventoryBatchStatus.RELEASED
            : InventoryBatchStatus.REJECTED;

        await tx.inventoryInspection.create({
          data: {
            inventoryBatchId: batch.id,
            purchaseReceiptItemId: batch.purchaseReceiptItemId,
            inspectionType: entry.inspectionType,
            inspectionStatus,
            receivedQuantity: batch.receivedQuantity,
            acceptedQuantity: entry.acceptedQuantity,
            rejectedQuantity: entry.rejectedQuantity,
            inspectionNotes: entry.inspectionNotes?.trim() || null,
            rejectionReason: entry.rejectionReason?.trim() || null,
            inspectionDate: now,
            inspectedByStaffId: staff.staffId,
          },
        });

        await tx.inventoryBatch.update({
          where: { id: batch.id },
          data: {
            acceptedQuantity: entry.acceptedQuantity,
            rejectedQuantity: entry.rejectedQuantity,
            currentBatchQuantity: entry.acceptedQuantity,
            inspectionStatus,
            batchStatus,
          },
        });

        await tx.purchaseReceiptItem.update({
          where: { id: batch.purchaseReceiptItemId },
          data: {
            quantityAccepted: { increment: entry.acceptedQuantity },
            quantityRejected: { increment: entry.rejectedQuantity },
          },
        });

        if (entry.acceptedQuantity > 0) {
          const existingBalance = await tx.inventoryBalance.findUnique({
            where: {
              productVariantId_warehouseId_inventoryBatchId: {
                productVariantId: batch.productVariantId,
                warehouseId: batch.warehouseId,
                inventoryBatchId: batch.id,
              },
            },
          });

          const prevQty = existingBalance?.onHandQuantity ?? 0;
          if (existingBalance) {
            await tx.inventoryBalance.update({
              where: { id: existingBalance.id },
              data: { onHandQuantity: { increment: entry.acceptedQuantity } },
            });
          } else {
            await tx.inventoryBalance.create({
              data: {
                productVariantId: batch.productVariantId,
                warehouseId: batch.warehouseId,
                inventoryBatchId: batch.id,
                onHandQuantity: entry.acceptedQuantity,
                reservedQuantity: 0,
              },
            });
          }

          await tx.stockMovement.create({
            data: {
              productVariantId: batch.productVariantId,
              warehouseId: batch.warehouseId,
              inventoryBatchId: batch.id,
              movementType: StockMovementType.RECEIPT,
              quantityChange: entry.acceptedQuantity,
              previousQuantity: prevQty,
              resultingQuantity: prevQty + entry.acceptedQuantity,
              referenceType: 'PURCHASE_RECEIPT',
              referenceId: receipt.id,
              reason: `GRN ${receipt.grnNumber} accepted after inspection`,
              performedByStaffId: staff.staffId,
            },
          });
        }
      }

      return tx.purchaseReceipt.findUniqueOrThrow({
        where: { id: receipt.id },
        include: { items: { include: { batches: { include: { inspections: true, balances: true } } } } },
      });
    });
  }

  async completeReceipt(actor: AuthenticatedActor, receiptId: string) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.INSPECT);
    const receipt = await this.prisma.purchaseReceipt.findUnique({
      where: { id: receiptId },
      include: { items: { include: { batches: true } } },
    });
    if (!receipt) {
      throw new AppException(
        'Purchase receipt (GRN) not found',
        HttpStatus.NOT_FOUND,
        INVENTORY_ERROR_CODES.INVENTORY_RECEIPT_NOT_FOUND,
      );
    }
    if (receipt.receiptStatus === PurchaseReceiptStatus.COMPLETED) {
      return receipt; // idempotent
    }
    const pendingBatch = receipt.items
      .flatMap((i) => i.batches)
      .find((b) => b.inspectionStatus === BatchInspectionStatus.PENDING);
    if (pendingBatch) {
      throw new AppException(
        'All received batches must be inspected before completing the GRN',
        HttpStatus.CONFLICT,
        INVENTORY_ERROR_CODES.INVENTORY_RECEIPT_INVALID_STATUS,
      );
    }

    return this.prisma.purchaseReceipt.update({
      where: { id: receiptId },
      data: { receiptStatus: PurchaseReceiptStatus.COMPLETED },
      include: { items: { include: { batches: true } } },
    });
  }

  async listBatches(actor: AuthenticatedActor, query: InventoryBatchQueryDto) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.READ);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      ...(query.productVariantId ? { productVariantId: query.productVariantId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.batchStatus ? { batchStatus: query.batchStatus } : {}),
      ...(query.inspectionStatus ? { inspectionStatus: query.inspectionStatus } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.inventoryBatch.findMany({
        where,
        include: {
          productVariant: { select: { id: true, sku: true, variantName: true } },
          warehouse: { select: { id: true, name: true, warehouseCode: true } },
          balances: true,
        },
        orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }],
        skip,
        take: limit,
      }),
      this.prisma.inventoryBatch.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getBatchById(actor: AuthenticatedActor, batchId: string) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.READ);
    const batch = await this.prisma.inventoryBatch.findUnique({
      where: { id: batchId },
      include: {
        productVariant: true,
        supplier: { select: { id: true, businessName: true, supplierCode: true } },
        warehouse: true,
        balances: true,
        inspections: { orderBy: { inspectionDate: 'desc' } },
        stockMovements: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    if (!batch) {
      throw new AppException(
        'Inventory batch not found',
        HttpStatus.NOT_FOUND,
        INVENTORY_ERROR_CODES.INVENTORY_BATCH_NOT_FOUND,
      );
    }
    return batch;
  }

  async changeBatchStatus(
    actor: AuthenticatedActor,
    batchId: string,
    targetStatus: InventoryBatchStatus,
    dto: BatchStatusReasonDto,
  ) {
    const staff = this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.MANAGE);

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findUnique({ where: { id: batchId } });
      if (!batch) {
        throw new AppException(
          'Inventory batch not found',
          HttpStatus.NOT_FOUND,
          INVENTORY_ERROR_CODES.INVENTORY_BATCH_NOT_FOUND,
        );
      }

      if (targetStatus === InventoryBatchStatus.RELEASED && batch.acceptedQuantity <= 0) {
        throw new AppException(
          'Cannot release a batch with zero accepted quantity',
          HttpStatus.CONFLICT,
          INVENTORY_ERROR_CODES.INVENTORY_BATCH_INVALID_STATUS,
        );
      }

      const updated = await tx.inventoryBatch.update({
        where: { id: batchId },
        data: { batchStatus: targetStatus },
      });

      if (
        targetStatus === InventoryBatchStatus.RELEASED &&
        batch.batchStatus === InventoryBatchStatus.QUARANTINED
      ) {
        await tx.stockMovement.create({
          data: {
            productVariantId: batch.productVariantId,
            warehouseId: batch.warehouseId,
            inventoryBatchId: batch.id,
            movementType: StockMovementType.RELEASE_FROM_QUARANTINE,
            quantityChange: 0,
            previousQuantity: batch.currentBatchQuantity,
            resultingQuantity: batch.currentBatchQuantity,
            referenceType: 'INVENTORY_BATCH',
            referenceId: batch.id,
            reason: dto.reason.trim(),
            performedByStaffId: staff.staffId,
          },
        });
      }

      return updated;
    });
  }

  async listBalances(actor: AuthenticatedActor, query: InventoryBalanceQueryDto) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.READ);
    return this.prisma.inventoryBalance.findMany({
      where: {
        ...(query.productVariantId ? { productVariantId: query.productVariantId } : {}),
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      },
      include: {
        productVariant: { select: { id: true, sku: true, variantName: true } },
        warehouse: { select: { id: true, name: true, warehouseCode: true } },
        inventoryBatch: {
          select: {
            id: true,
            batchNumber: true,
            batchStatus: true,
            inspectionStatus: true,
            expiryDate: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async listMovements(actor: AuthenticatedActor, query: InventoryMovementQueryDto) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.READ);
    const page = query.page ?? 1;
    const limit = query.limit ?? 30;
    const skip = (page - 1) * limit;

    const where = {
      ...(query.productVariantId ? { productVariantId: query.productVariantId } : {}),
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.inventoryBatchId ? { inventoryBatchId: query.inventoryBatchId } : {}),
      ...(query.movementType ? { movementType: query.movementType } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        include: {
          productVariant: { select: { id: true, sku: true, variantName: true } },
          warehouse: { select: { id: true, name: true, warehouseCode: true } },
          inventoryBatch: { select: { id: true, batchNumber: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async adjustStock(actor: AuthenticatedActor, dto: StockAdjustmentDto) {
    const staff = this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.ADJUST);

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findUnique({ where: { id: dto.inventoryBatchId } });
      if (!batch) {
        throw new AppException(
          'Inventory batch not found',
          HttpStatus.NOT_FOUND,
          INVENTORY_ERROR_CODES.INVENTORY_BATCH_NOT_FOUND,
        );
      }

      const balance = await tx.inventoryBalance.findUnique({
        where: {
          productVariantId_warehouseId_inventoryBatchId: {
            productVariantId: batch.productVariantId,
            warehouseId: batch.warehouseId,
            inventoryBatchId: batch.id,
          },
        },
      });
      const prevQty = balance?.onHandQuantity ?? 0;
      const reservedQty = balance?.reservedQuantity ?? 0;
      const nextQty = prevQty + dto.quantityChange;
      if (nextQty < 0 || nextQty < reservedQty) {
        throw new AppException(
          'Adjustment would cause negative or below-reserved stock',
          HttpStatus.CONFLICT,
          INVENTORY_ERROR_CODES.INVENTORY_NEGATIVE_STOCK_PREVENTED,
        );
      }

      if (balance) {
        await tx.inventoryBalance.update({
          where: { id: balance.id },
          data: { onHandQuantity: nextQty },
        });
      } else {
        await tx.inventoryBalance.create({
          data: {
            productVariantId: batch.productVariantId,
            warehouseId: batch.warehouseId,
            inventoryBatchId: batch.id,
            onHandQuantity: nextQty,
            reservedQuantity: 0,
          },
        });
      }

      await tx.inventoryBatch.update({
        where: { id: batch.id },
        data: { currentBatchQuantity: nextQty },
      });

      return tx.stockMovement.create({
        data: {
          productVariantId: batch.productVariantId,
          warehouseId: batch.warehouseId,
          inventoryBatchId: batch.id,
          movementType: dto.movementType,
          quantityChange: dto.quantityChange,
          previousQuantity: prevQty,
          resultingQuantity: nextQty,
          referenceType: 'MANUAL_ADJUSTMENT',
          referenceId: batch.id,
          reason: dto.reason.trim(),
          performedByStaffId: staff.staffId,
        },
      });
    });
  }

  async transferStock(actor: AuthenticatedActor, dto: StockTransferDto) {
    const staff = this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.TRANSFER);

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findUnique({ where: { id: dto.sourceBatchId } });
      if (!batch) {
        throw new AppException(
          'Source batch not found',
          HttpStatus.NOT_FOUND,
          INVENTORY_ERROR_CODES.INVENTORY_BATCH_NOT_FOUND,
        );
      }
      if (batch.warehouseId === dto.destinationWarehouseId) {
        throw new AppException(
          'Destination warehouse must differ from source warehouse',
          HttpStatus.BAD_REQUEST,
          INVENTORY_ERROR_CODES.INVENTORY_TRANSFER_INVALID,
        );
      }

      const destWarehouse = await tx.warehouse.findUnique({
        where: { id: dto.destinationWarehouseId },
      });
      if (!destWarehouse) {
        throw new AppException(
          'Destination warehouse not found',
          HttpStatus.NOT_FOUND,
          INVENTORY_ERROR_CODES.INVENTORY_WAREHOUSE_NOT_FOUND,
        );
      }

      const sourceBalance = await tx.inventoryBalance.findUnique({
        where: {
          productVariantId_warehouseId_inventoryBatchId: {
            productVariantId: batch.productVariantId,
            warehouseId: batch.warehouseId,
            inventoryBatchId: batch.id,
          },
        },
      });
      const available = (sourceBalance?.onHandQuantity ?? 0) - (sourceBalance?.reservedQuantity ?? 0);
      if (!sourceBalance || available < dto.quantity) {
        throw new AppException(
          'Insufficient available stock in source warehouse for transfer',
          HttpStatus.CONFLICT,
          INVENTORY_ERROR_CODES.INVENTORY_INSUFFICIENT_STOCK,
        );
      }

      await tx.inventoryBalance.update({
        where: { id: sourceBalance.id },
        data: { onHandQuantity: { decrement: dto.quantity } },
      });

      const destBalance = await tx.inventoryBalance.findUnique({
        where: {
          productVariantId_warehouseId_inventoryBatchId: {
            productVariantId: batch.productVariantId,
            warehouseId: dto.destinationWarehouseId,
            inventoryBatchId: batch.id,
          },
        },
      });
      const destPrev = destBalance?.onHandQuantity ?? 0;
      if (destBalance) {
        await tx.inventoryBalance.update({
          where: { id: destBalance.id },
          data: { onHandQuantity: { increment: dto.quantity } },
        });
      } else {
        await tx.inventoryBalance.create({
          data: {
            productVariantId: batch.productVariantId,
            warehouseId: dto.destinationWarehouseId,
            inventoryBatchId: batch.id,
            onHandQuantity: dto.quantity,
            reservedQuantity: 0,
          },
        });
      }

      const [outMove, inMove] = await Promise.all([
        tx.stockMovement.create({
          data: {
            productVariantId: batch.productVariantId,
            warehouseId: batch.warehouseId,
            inventoryBatchId: batch.id,
            movementType: StockMovementType.TRANSFER_OUT,
            quantityChange: -dto.quantity,
            previousQuantity: sourceBalance.onHandQuantity,
            resultingQuantity: sourceBalance.onHandQuantity - dto.quantity,
            referenceType: 'WAREHOUSE_TRANSFER',
            referenceId: dto.destinationWarehouseId,
            reason: dto.reason.trim(),
            performedByStaffId: staff.staffId,
          },
        }),
        tx.stockMovement.create({
          data: {
            productVariantId: batch.productVariantId,
            warehouseId: dto.destinationWarehouseId,
            inventoryBatchId: batch.id,
            movementType: StockMovementType.TRANSFER_IN,
            quantityChange: dto.quantity,
            previousQuantity: destPrev,
            resultingQuantity: destPrev + dto.quantity,
            referenceType: 'WAREHOUSE_TRANSFER',
            referenceId: batch.warehouseId,
            reason: dto.reason.trim(),
            performedByStaffId: staff.staffId,
          },
        }),
      ]);

      return { transferOut: outMove, transferIn: inMove };
    });
  }

  async listAlerts(actor: AuthenticatedActor, query: InventoryAlertQueryDto) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.ALERTS_READ);
    return this.prisma.inventoryAlert.findMany({
      where: {
        ...(query.status ? { alertStatus: query.status } : {}),
        ...(query.productVariantId ? { productVariantId: query.productVariantId } : {}),
      },
      include: {
        productVariant: { select: { id: true, sku: true, variantName: true } },
        warehouse: { select: { id: true, name: true, warehouseCode: true } },
        inventoryBatch: { select: { id: true, batchNumber: true, expiryDate: true } },
      },
      orderBy: [{ severity: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async evaluateAndPersistAlerts(actor: AuthenticatedActor) {
    this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.MANAGE);
    const created: string[] = [];

    const settings = await this.prisma.inventoryAlertSetting.findMany({
      where: { enableLowStockAlerts: true },
    });

    for (const s of settings) {
      const agg = await this.prisma.$queryRaw<Array<{ avail: bigint | number }>>`
        SELECT COALESCE(SUM(GREATEST(ib.on_hand_quantity - ib.reserved_quantity, 0)), 0)::bigint AS avail
        FROM inventory_balances ib
        INNER JOIN inventory_batches b ON b.id = ib.inventory_batch_id
        WHERE ib.product_variant_id = ${s.productVariantId}::uuid
          AND b.batch_status = 'RELEASED'
          AND (b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE)
      `;
      const avail = Number(agg[0]?.avail ?? 0);
      if (avail <= s.lowStockThreshold) {
        const type =
          avail === 0 ? InventoryAlertType.OUT_OF_STOCK : InventoryAlertType.LOW_STOCK;
        const severity =
          avail === 0 ? InventoryAlertSeverity.CRITICAL : InventoryAlertSeverity.WARNING;
        const dedupKey = `${type}:${s.productVariantId}`;
        const alert = await this.prisma.inventoryAlert.upsert({
          where: { dedupKey },
          update: { observedValue: avail, alertStatus: InventoryAlertStatus.OPEN },
          create: {
            alertType: type,
            severity,
            productVariantId: s.productVariantId,
            thresholdValue: s.lowStockThreshold,
            observedValue: avail,
            message:
              avail === 0
                ? 'Sellable stock is exhausted (0 units available)'
                : `Sellable stock (${avail}) is at or below threshold (${s.lowStockThreshold})`,
            dedupKey,
          },
        });
        created.push(alert.id);
      }
    }

    const soon = new Date();
    soon.setDate(soon.getDate() + 30);
    const expiringBatches = await this.prisma.inventoryBatch.findMany({
      where: {
        batchStatus: InventoryBatchStatus.RELEASED,
        currentBatchQuantity: { gt: 0 },
        expiryDate: { lte: soon },
      },
    });
    const today = new Date();
    for (const b of expiringBatches) {
      const isExpired = b.expiryDate !== null && b.expiryDate < today;
      const type = isExpired
        ? InventoryAlertType.EXPIRED_BATCH
        : InventoryAlertType.NEAR_EXPIRY;
      const dedupKey = `${type}:${b.id}`;
      const alert = await this.prisma.inventoryAlert.upsert({
        where: { dedupKey },
        update: { observedValue: b.currentBatchQuantity },
        create: {
          alertType: type,
          severity: isExpired ? InventoryAlertSeverity.CRITICAL : InventoryAlertSeverity.WARNING,
          productVariantId: b.productVariantId,
          warehouseId: b.warehouseId,
          inventoryBatchId: b.id,
          observedValue: b.currentBatchQuantity,
          message: isExpired
            ? `Batch ${b.batchNumber} has expired`
            : `Batch ${b.batchNumber} expires within 30 days`,
          dedupKey,
        },
      });
      created.push(alert.id);
    }

    return { evaluatedSettings: settings.length, evaluatedBatches: expiringBatches.length, alertIds: created };
  }

  async acknowledgeAlert(actor: AuthenticatedActor, alertId: string) {
    const staff = this.accessPolicy.assertStaffPermission(actor, INVENTORY_PERMISSIONS.ALERTS_READ);
    const alert = await this.prisma.inventoryAlert.findUnique({ where: { id: alertId } });
    if (!alert) {
      throw new AppException(
        'Inventory alert not found',
        HttpStatus.NOT_FOUND,
        INVENTORY_ERROR_CODES.INVENTORY_ALERT_NOT_FOUND,
      );
    }
    return this.prisma.inventoryAlert.update({
      where: { id: alertId },
      data: {
        alertStatus: InventoryAlertStatus.ACKNOWLEDGED,
        acknowledgedByUserId: staff.userId,
        acknowledgedAt: new Date(),
      },
    });
  }
}
