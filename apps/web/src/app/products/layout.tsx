import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Natural Pantry Products',
  description: 'Browse published natural pantry essentials and verified product variants.',
  alternates: { canonical: '/products' },
};

export default function ProductsLayout({ children }: { children: ReactNode }) {
  return children;
}
