import assert from 'node:assert/strict';
import test from 'node:test';
import { PromotionBullWorker } from '../dist/promotion.worker.js';

test('PromotionBullWorker runs reservation expiry recovery tick', async () => {
  let calledWith = null;
  const worker = new PromotionBullWorker({
    handlers: {
      expirePromotionReservations: async (limit) => {
        calledWith = limit;
        return { expiredCount: 3 };
      },
    },
  });

  const result = await worker.runRecoveryTick(50);
  assert.equal(calledWith, 50);
  assert.deepEqual(result, { expiredCount: 3 });
  await worker.close();
});
