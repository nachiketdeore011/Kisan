'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import { businessApi, type BusinessOrderDetail, formatPaise } from '@/lib/business-api';

export default function BusinessOrderDetailPage() {
  const params = useParams<{ orderId: string }>();
  const router = useRouter();
  const orderId = params?.orderId ?? '';
  const [order, setOrder] = useState<BusinessOrderDetail | null>(null);
  const [refunds, setRefunds] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState<unknown>(null);

  const loadDetail = useCallback(async () => {
    if (!orderId) return;
    setError(null);
    try {
      const [detail, refRes] = await Promise.all([
        businessApi.getOrderDetails(orderId),
        businessApi.getOrderRefunds(orderId),
      ]);
      setOrder(detail);
      setRefunds(refRes.refunds);
    } catch (err) {
      setError(err);
    }
  }, [orderId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDetail();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadDetail]);

  const handleReorder = async () => {
    if (!orderId) return;
    setError(null);
    try {
      await businessApi.reorderOrder(orderId);
      router.push('/business/cart');
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title={order ? `Order ${order.orderNumber}` : 'Business Order Detail'}
      subtitle="Immutable wholesale line snapshots, advance payment status, GST invoice download, and credit notes."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />

        {order && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-6 shadow-sm">
              <div>
                <div className="flex items-center gap-3">
                  <h2 className="font-display text-xl font-semibold text-text-primary">
                    {order.orderNumber}
                  </h2>
                  <StatusPill status={order.orderStatus} />
                </div>
                <p className="mt-1 text-sm text-text-secondary">
                  Total: <strong>{formatPaise(order.totalPayablePaise, order.currency)}</strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {order.invoices.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void businessApi.downloadOrderInvoicePdf(order.orderId).catch(setError)
                    }
                    className="rounded-md border border-brand-primary px-3.5 py-2 text-xs font-medium text-brand-primary hover:bg-surface-cream"
                  >
                    Download B2B Invoice PDF
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleReorder()}
                  className="rounded-md bg-brand-primary px-4 py-2 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                >
                  Reorder Items
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
              <h3 className="font-display text-lg font-semibold text-text-primary">Line Items</h3>
              <div className="mt-3 divide-y divide-border text-sm">
                {order.items.map((item) => (
                  <div key={item.id} className="flex flex-wrap justify-between gap-2 py-2.5">
                    <div>
                      <div className="font-medium text-text-primary">
                        {item.productNameSnapshot} ({item.variantNameSnapshot})
                      </div>
                      <div className="font-mono text-xs text-text-secondary">
                        SKU: {item.skuSnapshot} • Qty {item.quantity} ×{' '}
                        {formatPaise(item.unitSellingPricePaise, order.currency)} (
                        {item.pricingSource})
                      </div>
                    </div>
                    <div className="font-semibold text-text-primary">
                      {formatPaise(item.finalLineTotalPaise, order.currency)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
                <h3 className="font-display text-base font-semibold text-text-primary">Payments</h3>
                {order.payments.length === 0 ? (
                  <p className="mt-2 text-xs text-text-secondary">Awaiting payment initiation.</p>
                ) : (
                  <ul className="mt-3 space-y-2 text-xs">
                    {order.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between">
                        <span>
                          {p.paymentMethod} • {p.paymentReference}
                        </span>
                        <StatusPill status={p.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
                <h3 className="font-display text-base font-semibold text-text-primary">
                  GST Invoices
                </h3>
                {order.invoices.length === 0 ? (
                  <p className="mt-2 text-xs text-text-secondary">Issued after payment capture.</p>
                ) : (
                  <ul className="mt-3 space-y-2 text-xs">
                    {order.invoices.map((inv) => (
                      <li key={inv.id} className="space-y-1">
                        <div className="flex justify-between font-medium">
                          <span>{inv.invoiceNumber}</span>
                          <StatusPill status={inv.status} />
                        </div>
                        <div className="text-text-secondary">
                          Type: {inv.invoiceType} • GSTIN: {inv.buyerGstin || 'N/A'}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
                <h3 className="font-display text-base font-semibold text-text-primary">
                  Refunds & Credit Notes
                </h3>
                <p className="mt-2 text-xs text-text-secondary">
                  Refunds recorded: {refunds.length} • Credit notes issued:{' '}
                  {order.creditNotes.length}
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </B2bPortalShell>
  );
}
