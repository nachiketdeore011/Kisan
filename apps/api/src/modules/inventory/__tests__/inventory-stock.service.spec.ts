import { InventoryStockService } from '../inventory-stock.service';
import { PrismaService } from '../../../database/prisma.service';

describe('InventoryStockService (FEFO unit)', () => {
  it('allocates from earliest expiry batch first and prevents overselling', async () => {
    const updates: Array<{ id: string; increment: number }> = [];
    const createdReservations: Array<Record<string, unknown>> = [];

    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          balance_id: 'bal-early',
          inventory_batch_id: 'batch-early',
          warehouse_id: 'wh-1',
          on_hand_quantity: 5,
          reserved_quantity: 2, // 3 avail
          expiry_date: new Date('2027-01-10'),
          received_date: new Date('2026-11-01'),
        },
        {
          balance_id: 'bal-late',
          inventory_batch_id: 'batch-late',
          warehouse_id: 'wh-1',
          on_hand_quantity: 10,
          reserved_quantity: 0, // 10 avail
          expiry_date: new Date('2027-06-01'),
          received_date: new Date('2026-10-01'),
        },
      ]),
      inventoryBalance: {
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          updates.push({ id: where.id, increment: data.reservedQuantity.increment });
        }),
      },
      inventoryReservation: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          createdReservations.push(data);
          return { id: `res-${createdReservations.length}`, ...data };
        }),
      },
      stockMovement: {
        create: jest.fn().mockResolvedValue({}),
      },
    };

    const service = new InventoryStockService({} as unknown as PrismaService);
    const reserved = await service.allocateAndReserveFefoTx(tx as never, {
      items: [{ productVariantId: 'var-1', quantity: 5 }],
      referenceType: 'CUSTOMER_ORDER',
      referenceId: 'ord-1',
      customerOrderId: 'ord-1',
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });

    expect(reserved).toHaveLength(2);
    expect(updates).toEqual([
      { id: 'bal-early', increment: 3 },
      { id: 'bal-late', increment: 2 },
    ]);
  });

  it('rejects reservation when available stock is insufficient', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          balance_id: 'bal-1',
          inventory_batch_id: 'batch-1',
          warehouse_id: 'wh-1',
          on_hand_quantity: 2,
          reserved_quantity: 1,
          expiry_date: null,
          received_date: new Date('2026-10-01'),
        },
      ]),
    };

    const service = new InventoryStockService({} as unknown as PrismaService);
    await expect(
      service.allocateAndReserveFefoTx(tx as never, {
        items: [{ productVariantId: 'var-1', quantity: 4 }],
        referenceType: 'CUSTOMER_ORDER',
        referenceId: 'ord-2',
        expiresAt: new Date(Date.now() + 15 * 60_000),
      }),
    ).rejects.toThrow(/Insufficient sellable stock/);
  });
});
