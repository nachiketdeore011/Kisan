import {
  FulfilmentExecutionType,
  FulfilmentLifecycleStatus,
} from '../../../generated/prisma/client';
import { FulfilmentLifecycleService } from '../fulfilment-lifecycle.service';

describe('FulfilmentLifecycleService', () => {
  const service = new FulfilmentLifecycleService();

  it('enforces valid and invalid transitions across HOME_DELIVERY and STORE_PICKUP', () => {
    expect(() =>
      service.assertValidTransition({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        currentStatus: FulfilmentLifecycleStatus.SCHEDULED,
        targetStatus: FulfilmentLifecycleStatus.PROCESSING,
      }),
    ).not.toThrow();

    expect(() =>
      service.assertValidTransition({
        fulfilmentType: FulfilmentExecutionType.STORE_PICKUP,
        currentStatus: FulfilmentLifecycleStatus.PACKED,
        targetStatus: FulfilmentLifecycleStatus.READY_FOR_PICKUP,
      }),
    ).not.toThrow();

    expect(() =>
      service.assertValidTransition({
        fulfilmentType: FulfilmentExecutionType.STORE_PICKUP,
        currentStatus: FulfilmentLifecycleStatus.PACKED,
        targetStatus: FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
      }),
    ).toThrow('not applicable to STORE_PICKUP');

    expect(() =>
      service.assertValidTransition({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        currentStatus: FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
        targetStatus: FulfilmentLifecycleStatus.DELIVERED,
        verified: false,
      }),
    ).toThrow('requires successful OTP or QR verification');

    expect(() =>
      service.assertValidTransition({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        currentStatus: FulfilmentLifecycleStatus.DELIVERED,
        targetStatus: FulfilmentLifecycleStatus.RESCHEDULED,
      }),
    ).toThrow('already completed');
  });

  it('computes Sunday preorder Friday cutoff in Asia/Kolkata accurately', () => {
    const targetSunday = service.parseIsoDateAsUtcMidnight('2026-12-20'); // Sunday
    const result = service.computeSundayCutoffUtc({
      targetSundayDate: targetSunday,
      cutoffWeekday: 5, // Friday
      cutoffTime: '18:00',
      prepOffsetDays: 1, // Saturday
      timezone: 'Asia/Kolkata',
    });

    // Friday 2026-12-18 18:00 IST == 2026-12-18T12:30:00.000Z
    expect(result.sundayDateIst).toBe('2026-12-20');
    expect(result.preparationDateIst).toBe('2026-12-19');
    expect(result.cutoffAtUtc.toISOString()).toBe('2026-12-18T12:30:00.000Z');

    expect(() =>
      service.computeSundayCutoffUtc({
        targetSundayDate: service.parseIsoDateAsUtcMidnight('2026-12-19'), // Saturday
        cutoffWeekday: 5,
        cutoffTime: '18:00',
        prepOffsetDays: 1,
        timezone: 'Asia/Kolkata',
      }),
    ).toThrow('must fall on a Sunday');
  });
});
