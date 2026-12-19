import { SupportTicketPriority, SupportTicketStatus } from '../../../generated/prisma/client';
import {
  DEFAULT_SLA_TARGETS,
  INITIAL_SUPPORT_CATEGORIES,
  SupportLifecycleService,
} from '../support-lifecycle.service';

describe('SupportLifecycleService', () => {
  const service = new SupportLifecycleService();

  it('validates configurable categories and enforces state transition matrix', () => {
    expect(service.assertCategoryEnabled('product_quality', [...INITIAL_SUPPORT_CATEGORIES])).toBe(
      'PRODUCT_QUALITY',
    );
    expect(() =>
      service.assertCategoryEnabled('UNKNOWN_CAT', [...INITIAL_SUPPORT_CATEGORIES]),
    ).toThrow("Support category 'UNKNOWN_CAT' is not enabled or supported");

    expect(() =>
      service.assertValidTransition(SupportTicketStatus.OPEN, SupportTicketStatus.IN_PROGRESS),
    ).not.toThrow();
    expect(() =>
      service.assertValidTransition(SupportTicketStatus.CLOSED, SupportTicketStatus.OPEN),
    ).toThrow('Transition from CLOSED to OPEN is not permitted');
  });

  it('enforces configurable reopen window and rejects non-resolved tickets', () => {
    const now = new Date('2026-12-19T00:00:00.000Z');
    const twoDaysAgo = new Date('2026-12-17T00:00:00.000Z');
    const tenDaysAgo = new Date('2026-12-09T00:00:00.000Z');

    expect(() =>
      service.assertCustomerCanReopen({
        status: SupportTicketStatus.RESOLVED,
        resolvedAt: twoDaysAgo,
        closedAt: null,
        allowReopenResolved: true,
        allowReopenClosed: false,
        reopenWindowDays: 7,
        now,
      }),
    ).not.toThrow();

    expect(() =>
      service.assertCustomerCanReopen({
        status: SupportTicketStatus.RESOLVED,
        resolvedAt: tenDaysAgo,
        closedAt: null,
        allowReopenResolved: true,
        allowReopenClosed: false,
        reopenWindowDays: 7,
        now,
      }),
    ).toThrow('Resolved ticket can only be reopened within 7 days');

    expect(() =>
      service.assertCustomerCanReopen({
        status: SupportTicketStatus.IN_PROGRESS,
        resolvedAt: null,
        closedAt: null,
        allowReopenResolved: true,
        allowReopenClosed: false,
        reopenWindowDays: 7,
        now,
      }),
    ).toThrow('Ticket in status IN_PROGRESS cannot be reopened');
  });

  it('computes SLA targets in UTC with Asia/Kolkata date and detects overdue tickets', () => {
    const createdAt = new Date('2026-12-18T19:00:00.000Z');
    const urgentTargets = service.computeSlaTargetsUtc({
      createdAt,
      priority: SupportTicketPriority.URGENT,
      category: 'PAYMENT_ISSUE',
      slaConfig: DEFAULT_SLA_TARGETS,
    });

    // 19:00Z is 00:30+05:30 next day in Asia/Kolkata
    expect(urgentTargets.createdDateIst).toBe('2026-12-19');
    expect(urgentTargets.firstResponseTargetAt.toISOString()).toBe('2026-12-18T19:30:00.000Z');

    const overdue = service.isTicketOverdue({
      status: SupportTicketStatus.OPEN,
      firstResponseAt: null,
      slaFirstResponseTargetAt: urgentTargets.firstResponseTargetAt,
      slaResolutionTargetAt: urgentTargets.resolutionTargetAt,
      now: new Date('2026-12-18T19:35:00.000Z'),
    });
    expect(overdue.firstResponseOverdue).toBe(true);
    expect(overdue.resolutionOverdue).toBe(false);
    expect(overdue.isOverdue).toBe(true);
  });
});
