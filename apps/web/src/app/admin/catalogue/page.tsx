'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest } from '@/lib/commerce-api';

interface AdminProductRow {
  id: string;
  name: string;
  slug: string;
  productStatus: string;
  publicationStatus: string;
  category: { name: string };
  variants: Array<{ id: string; sku: string; sellingPricePaise: number }>;
}

export default function AdminCataloguePage() {
  const [products, setProducts] = useState<AdminProductRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await commerceRequest<{ items: AdminProductRow[] }>('/api/v1/admin/catalogue/products');
      setProducts(data.items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Staff authorization required');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function act(productId: string, action: 'submit' | 'approve' | 'publish' | 'archive') {
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(`/api/v1/admin/catalogue/products/${productId}/${action}`, { method: 'POST' });
      setMessage(`Product ${action} succeeded.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to ${action} product`);
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-10 space-y-6">
      <h1 className="text-2xl font-semibold text-stone-900">Admin Catalogue Management</h1>
      {message && <div className="rounded-md bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">{message}</div>}
      {error && <div className="rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">{error}</div>}
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Variants</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {products.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3 font-medium">{p.name}</td>
                <td className="px-4 py-3 text-stone-600">{p.category.name}</td>
                <td className="px-4 py-3 text-xs">{p.productStatus} / {p.publicationStatus}</td>
                <td className="px-4 py-3">{p.variants.length}</td>
                <td className="px-4 py-3 space-x-2">
                  <button onClick={() => void act(p.id, 'submit')} className="underline text-xs">Submit</button>
                  <button onClick={() => void act(p.id, 'approve')} className="underline text-xs">Approve</button>
                  <button onClick={() => void act(p.id, 'publish')} className="underline text-xs text-emerald-700">Publish</button>
                  <button onClick={() => void act(p.id, 'archive')} className="underline text-xs text-red-700">Archive</button>
                </td>
              </tr>
            ))}
            {products.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-6 text-center text-stone-500">No products loaded.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  );
}
