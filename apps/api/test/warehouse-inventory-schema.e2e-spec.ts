import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import {
  BatchInspectionStatus,
  InventoryBatchStatus,
  InventoryInspectionType,
  PackageUnit,
  ProductStatus,
  PublicationStatus,
  PurchaseReceiptStatus,
  ReservationStatus,
  StockMovementType,
  SupplierStatus,
  SupplierType,
  UserType,
} from '../src/generated/prisma/client';

describe('Task 8 Supplier, Warehouse, Batch & Inventory Schema (PostgreSQL integration)', () => {
  let prisma: PrismaService;
  let closeModule: () => Promise<void>;

  const createdBatchIds: string[] = [];
  const createdReceiptItemIds: string[] = [];
  const createdReceiptIds: string[] = [];
  const createdLocationIds: string[] = [];
  const createdWarehouseIds: string[] = [];
  const createdSupplierIds: string[] = [];
  const createdVariantIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdStaffIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    closeModule = () => moduleRef.close();
    await prisma.$connect();
  });

  afterAll(async () => {
    if (createdBatchIds.length > 0) {
      await prisma.inventoryReservation.deleteMany({
        where: { inventoryBatchId: { in: createdBatchIds } },
      });
      await prisma.stockMovement.deleteMany({
        where: { inventoryBatchId: { in: createdBatchIds } },
      });
      await prisma.inventoryBalance.deleteMany({
        where: { inventoryBatchId: { in: createdBatchIds } },
      });
      await prisma.inventoryInspection.deleteMany({
        where: { inventoryBatchId: { in: createdBatchIds } },
      });
      await prisma.inventoryBatch.deleteMany({
        where: { id: { in: createdBatchIds } },
      });
    }
    if (createdReceiptItemIds.length > 0) {
      await prisma.purchaseReceiptItem.deleteMany({
        where: { id: { in: createdReceiptItemIds } },
      });
    }
    if (createdReceiptIds.length > 0) {
      await prisma.purchaseReceipt.deleteMany({
        where: { id: { in: createdReceiptIds } },
      });
    }
    if (createdLocationIds.length > 0) {
      await prisma.warehouseLocation.deleteMany({
        where: { id: { in: createdLocationIds } },
      });
    }
    if (createdWarehouseIds.length > 0) {
      await prisma.warehouse.deleteMany({
        where: { id: { in: createdWarehouseIds } },
      });
    }
    if (createdSupplierIds.length > 0) {
      await prisma.supplier.deleteMany({
        where: { id: { in: createdSupplierIds } },
      });
    }
    if (createdVariantIds.length > 0) {
      await prisma.inventoryAlertSetting.deleteMany({
        where: { productVariantId: { in: createdVariantIds } },
      });
      await prisma.productVariant.deleteMany({
        where: { id: { in: createdVariantIds } },
      });
    }
    if (createdProductIds.length > 0) {
      await prisma.product.deleteMany({
        where: { id: { in: createdProductIds } },
      });
    }
    if (createdCategoryIds.length > 0) {
      await prisma.category.deleteMany({
        where: { id: { in: createdCategoryIds } },
      });
    }
    if (createdStaffIds.length > 0) {
      await prisma.staffProfile.deleteMany({
        where: { id: { in: createdStaffIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await closeModule();
  });

  it('enforces quarantine, partial acceptance, expired batch blocking, FEFO ordering, balance & reservation rules, and immutable ledger', async () => {
    const suffix = Date.now().toString().slice(-6);

    const staffUser = await prisma.user.create({
      data: {
        mobileNumber: `+919500${suffix}1`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Warehouse Manager',
            employeeRef: `DEV-WH-${suffix}`,
            department: 'Warehouse',
          },
        },
      },
      include: { staffProfile: true },
    });
    createdUserIds.push(staffUser.id);
    const staffId = staffUser.staffProfile!.id;
    createdStaffIds.push(staffId);

    const category = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Inventory Oils ${suffix}`,
        slug: `dev-test-inv-oils-${suffix}`,
      },
    });
    createdCategoryIds.push(category.id);

    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        name: `[DEV-TEST] Batch Tracked Oil ${suffix}`,
        slug: `dev-test-batch-oil-${suffix}`,
        shortDescription: 'Dev test product for inventory validation.',
        description: 'Dev test product description.',
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        createdByUserId: staffUser.id,
      },
    });
    createdProductIds.push(product.id);

    const variant = await prisma.productVariant.create({
      data: {
        productId: product.id,
        sku: `DEV-INV-${suffix}-1L`,
        variantName: '1 L',
        packageQuantity: 1,
        packageUnit: PackageUnit.L,
        sellingPricePaise: 50000,
      },
    });
    createdVariantIds.push(variant.id);

    await prisma.inventoryAlertSetting.create({
      data: {
        productVariantId: variant.id,
        lowStockThreshold: 15,
        expiryAlertDaysBefore: [45, 30, 7],
      },
    });

    const supplier = await prisma.supplier.create({
      data: {
        businessName: `[DEV-TEST] Producer Co ${suffix}`,
        supplierCode: `DEV-SUP-${suffix}`,
        contactPerson: '[DEV-TEST] Supplier Contact',
        phoneNumber: `+919500${suffix}2`,
        businessAddress: 'Nashik Road',
        pinCode: '422101',
        supplierType: SupplierType.FARMER_OR_PRODUCER,
        status: SupplierStatus.ACTIVE,
      },
    });
    createdSupplierIds.push(supplier.id);

    const warehouse = await prisma.warehouse.create({
      data: {
        name: '[DEV-TEST] Nashik Central Warehouse',
        warehouseCode: `DEV-WH-NSK-${suffix}`,
        address: 'MIDC Ambad',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422010',
        contactNumber: `+919500${suffix}3`,
      },
    });
    createdWarehouseIds.push(warehouse.id);

    const location = await prisma.warehouseLocation.create({
      data: {
        warehouseId: warehouse.id,
        locationCode: 'A-01-R1',
        storageSection: 'Cold-Pressed Oils',
        shelfOrRackRef: 'Rack 1',
      },
    });
    createdLocationIds.push(location.id);

    const receipt = await prisma.purchaseReceipt.create({
      data: {
        grnNumber: `DEV-GRN-${suffix}`,
        supplierId: supplier.id,
        warehouseId: warehouse.id,
        receiptStatus: PurchaseReceiptStatus.RECEIVED,
        actualReceivedDate: new Date(),
        receivedByStaffId: staffId,
      },
    });
    createdReceiptIds.push(receipt.id);

    const receiptItem = await prisma.purchaseReceiptItem.create({
      data: {
        receiptId: receipt.id,
        productVariantId: variant.id,
        quantityExpected: 100,
        quantityReceived: 100,
        quantityAccepted: 80,
        quantityRejected: 20,
        unitPurchaseCostPaise: 32000,
      },
    });
    createdReceiptItemIds.push(receiptItem.id);

    // 1. Quarantined batch with pending inspection cannot be released
    await expect(
      prisma.inventoryBatch.create({
        data: {
          batchNumber: `DEV-B-QUAR-${suffix}`,
          productVariantId: variant.id,
          supplierId: supplier.id,
          purchaseReceiptItemId: receiptItem.id,
          warehouseId: warehouse.id,
          receivedDate: new Date(),
          receivedQuantity: 50,
          acceptedQuantity: 50,
          currentBatchQuantity: 50,
          batchStatus: InventoryBatchStatus.RELEASED,
          inspectionStatus: BatchInspectionStatus.PENDING,
        },
      }),
    ).rejects.toThrow();

    // 2. Expired batch cannot be released
    const pastDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await expect(
      prisma.inventoryBatch.create({
        data: {
          batchNumber: `DEV-B-EXP-${suffix}`,
          productVariantId: variant.id,
          supplierId: supplier.id,
          purchaseReceiptItemId: receiptItem.id,
          warehouseId: warehouse.id,
          expiryDate: pastDate,
          receivedDate: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
          receivedQuantity: 20,
          acceptedQuantity: 20,
          currentBatchQuantity: 20,
          batchStatus: InventoryBatchStatus.RELEASED,
          inspectionStatus: BatchInspectionStatus.PASSED,
        },
      }),
    ).rejects.toThrow();

    // 3. Create 3 eligible batches + 1 quarantined batch to test FEFO ordering & exclusions
    const dayMs = 24 * 60 * 60 * 1000;
    const earlierExpiry = new Date(Date.now() + 30 * dayMs);
    const laterExpiry = new Date(Date.now() + 90 * dayMs);

    const quarantinedBatch = await prisma.inventoryBatch.create({
      data: {
        batchNumber: `DEV-B-Q-${suffix}`,
        productVariantId: variant.id,
        supplierId: supplier.id,
        purchaseReceiptItemId: receiptItem.id,
        warehouseId: warehouse.id,
        warehouseLocationId: location.id,
        expiryDate: new Date(Date.now() + 10 * dayMs),
        receivedDate: new Date(),
        receivedQuantity: 25,
        acceptedQuantity: 0,
        rejectedQuantity: 0,
        currentBatchQuantity: 0,
        batchStatus: InventoryBatchStatus.QUARANTINED,
        inspectionStatus: BatchInspectionStatus.PENDING,
      },
    });
    createdBatchIds.push(quarantinedBatch.id);

    // Partial acceptance batch (80 accepted, 20 rejected) expiring later (90d)
    const partialBatchLater = await prisma.inventoryBatch.create({
      data: {
        batchNumber: `DEV-B-LATER-${suffix}`,
        productVariantId: variant.id,
        supplierId: supplier.id,
        purchaseReceiptItemId: receiptItem.id,
        warehouseId: warehouse.id,
        warehouseLocationId: location.id,
        expiryDate: laterExpiry,
        receivedDate: new Date(Date.now() - 5 * dayMs),
        receivedQuantity: 100,
        acceptedQuantity: 80,
        rejectedQuantity: 20,
        currentBatchQuantity: 80,
        batchStatus: InventoryBatchStatus.RELEASED,
        inspectionStatus: BatchInspectionStatus.PARTIALLY_PASSED,
      },
    });
    createdBatchIds.push(partialBatchLater.id);

    await prisma.inventoryInspection.create({
      data: {
        inventoryBatchId: partialBatchLater.id,
        purchaseReceiptItemId: receiptItem.id,
        inspectionType: InventoryInspectionType.QUALITY_CHECK,
        inspectionStatus: BatchInspectionStatus.PARTIALLY_PASSED,
        receivedQuantity: 100,
        acceptedQuantity: 80,
        rejectedQuantity: 20,
        inspectionNotes: '20 damaged seals rejected',
        inspectionDate: new Date(),
        inspectedByStaffId: staffId,
      },
    });

    // Batch expiring earlier (30d)
    const earlierBatch = await prisma.inventoryBatch.create({
      data: {
        batchNumber: `DEV-B-EARLIER-${suffix}`,
        productVariantId: variant.id,
        supplierId: supplier.id,
        purchaseReceiptItemId: receiptItem.id,
        warehouseId: warehouse.id,
        warehouseLocationId: location.id,
        expiryDate: earlierExpiry,
        receivedDate: new Date(),
        receivedQuantity: 40,
        acceptedQuantity: 40,
        rejectedQuantity: 0,
        currentBatchQuantity: 40,
        batchStatus: InventoryBatchStatus.RELEASED,
        inspectionStatus: BatchInspectionStatus.PASSED,
      },
    });
    createdBatchIds.push(earlierBatch.id);

    // Non-expiring batch (expiryDate null -> FIFO fallback after dated batches)
    const noExpiryBatch = await prisma.inventoryBatch.create({
      data: {
        batchNumber: `DEV-B-NOEXP-${suffix}`,
        productVariantId: variant.id,
        supplierId: supplier.id,
        purchaseReceiptItemId: receiptItem.id,
        warehouseId: warehouse.id,
        warehouseLocationId: location.id,
        expiryDate: null,
        receivedDate: new Date(Date.now() - 20 * dayMs),
        receivedQuantity: 30,
        acceptedQuantity: 30,
        rejectedQuantity: 0,
        currentBatchQuantity: 30,
        batchStatus: InventoryBatchStatus.RELEASED,
        inspectionStatus: BatchInspectionStatus.PASSED,
      },
    });
    createdBatchIds.push(noExpiryBatch.id);

    await prisma.inventoryBalance.createMany({
      data: [
        {
          productVariantId: variant.id,
          warehouseId: warehouse.id,
          inventoryBatchId: quarantinedBatch.id,
          onHandQuantity: 25,
          reservedQuantity: 0,
        },
        {
          productVariantId: variant.id,
          warehouseId: warehouse.id,
          inventoryBatchId: partialBatchLater.id,
          onHandQuantity: 80,
          reservedQuantity: 10,
        },
        {
          productVariantId: variant.id,
          warehouseId: warehouse.id,
          inventoryBatchId: earlierBatch.id,
          onHandQuantity: 40,
          reservedQuantity: 5,
        },
        {
          productVariantId: variant.id,
          warehouseId: warehouse.id,
          inventoryBatchId: noExpiryBatch.id,
          onHandQuantity: 30,
          reservedQuantity: 0,
        },
      ],
    });

    // Verify FEFO view: excludes quarantinedBatch, orders earlierExpiry -> laterExpiry -> noExpiry
    const fefoRows = await prisma.$queryRaw<
      Array<{ batch_number: string; available_quantity: number }>
    >`
      SELECT "batch_number", "available_quantity"
      FROM "v_fefo_available_batches"
      WHERE "product_variant_id" = ${variant.id}::uuid
    `;

    expect(fefoRows).toEqual([
      { batch_number: `DEV-B-EARLIER-${suffix}`, available_quantity: 35 },
      { batch_number: `DEV-B-LATER-${suffix}`, available_quantity: 70 },
      { batch_number: `DEV-B-NOEXP-${suffix}`, available_quantity: 30 },
    ]);

    // Balance constraint: reserved > on_hand must fail
    await expect(
      prisma.inventoryBalance.update({
        where: {
          productVariantId_warehouseId_inventoryBatchId: {
            productVariantId: variant.id,
            warehouseId: warehouse.id,
            inventoryBatchId: earlierBatch.id,
          },
        },
        data: { reservedQuantity: 41 },
      }),
    ).rejects.toThrow();

    // Reservation deduplication for active checkout
    const checkoutRefId = randomUUID();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await prisma.inventoryReservation.create({
      data: {
        productVariantId: variant.id,
        inventoryBatchId: earlierBatch.id,
        warehouseId: warehouse.id,
        referenceType: 'CHECKOUT_SESSION',
        referenceId: checkoutRefId,
        reservedQuantity: 5,
        reservationStatus: ReservationStatus.ACTIVE,
        expiresAt,
      },
    });

    await expect(
      prisma.inventoryReservation.create({
        data: {
          productVariantId: variant.id,
          inventoryBatchId: earlierBatch.id,
          warehouseId: warehouse.id,
          referenceType: 'CHECKOUT_SESSION',
          referenceId: checkoutRefId,
          reservedQuantity: 2,
          reservationStatus: ReservationStatus.ACTIVE,
          expiresAt,
        },
      }),
    ).rejects.toThrow();

    // Stock movement ledger: manual adjustment requires reason & immutability blocks updates
    await expect(
      prisma.stockMovement.create({
        data: {
          productVariantId: variant.id,
          warehouseId: warehouse.id,
          inventoryBatchId: earlierBatch.id,
          movementType: StockMovementType.MANUAL_ADJUSTMENT,
          quantityChange: -1,
          previousQuantity: 40,
          resultingQuantity: 39,
          referenceType: 'MANUAL',
          performedByStaffId: staffId,
        },
      }),
    ).rejects.toThrow();

    const movement = await prisma.stockMovement.create({
      data: {
        productVariantId: variant.id,
        warehouseId: warehouse.id,
        inventoryBatchId: earlierBatch.id,
        movementType: StockMovementType.RELEASE_FROM_QUARANTINE,
        quantityChange: 40,
        previousQuantity: 0,
        resultingQuantity: 40,
        referenceType: 'INSPECTION',
        performedByStaffId: staffId,
      },
    });

    await expect(
      prisma.stockMovement.update({
        where: { id: movement.id },
        data: { quantityChange: 50 },
      }),
    ).rejects.toThrow();
  });
});
