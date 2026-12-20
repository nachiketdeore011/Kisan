'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest } from '@/lib/commerce-api';

interface CmsPageRow {
  id: string;
  title: string;
  slug: string;
  pageType: string;
  status: string;
  updatedAt: string;
  _count: { blocks: number; revisions: number };
}

export default function AdminContentPage() {
  const [pages, setPages] = useState<CmsPageRow[]>([]);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [pageType, setPageType] = useState('BRAND_STORY');
  const [announcementText, setAnnouncementText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await commerceRequest<CmsPageRow[]>(
        '/api/v1/admin/content/pages',
        {},
        { scope: 'admin' },
      );
      setPages(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'content.read permission required');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function createPage(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(
        '/api/v1/admin/content/pages',
        { method: 'POST', body: JSON.stringify({ title, slug, pageType, blocks: [] }) },
        { scope: 'admin' },
      );
      setTitle('');
      setSlug('');
      setMessage('CMS draft page created.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create page');
    }
  }

  async function act(pageId: string, action: 'submit' | 'approve' | 'publish' | 'archive') {
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(
        `/api/v1/admin/content/pages/${pageId}/${action}`,
        { method: 'POST', body: JSON.stringify({}) },
        { scope: 'admin' },
      );
      setMessage(`Page ${action} succeeded.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to ${action} page`);
    }
  }

  async function createAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(
        '/api/v1/admin/content/announcements',
        {
          method: 'POST',
          body: JSON.stringify({ text: announcementText, placement: 'TOP_BAR', language: 'en' }),
        },
        { scope: 'admin' },
      );
      setAnnouncementText('');
      setMessage('Announcement published.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create announcement');
    }
  }

  return (
    <div className="space-y-8">
      <h1 className="font-display text-3xl font-medium text-text-primary">
        CMS &amp; Brand Content
      </h1>
      {message && (
        <div className="rounded-md bg-success-surface px-4 py-3 text-sm text-success">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={(e) => void createPage(e)}
          className="space-y-3 rounded-xl border border-border bg-surface p-5"
        >
          <h2 className="font-display text-lg font-medium">Create Draft Page</h2>
          <label htmlFor="draft-page-title" className="sr-only">
            Page title
          </label>
          <input
            id="draft-page-title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Page title"
            className="w-full rounded-md border border-border-strong px-3 py-2 text-sm"
          />
          <label htmlFor="draft-page-slug" className="sr-only">
            Page URL slug
          </label>
          <input
            id="draft-page-slug"
            required
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="url-slug (lowercase-hyphens)"
            className="w-full rounded-md border border-border-strong px-3 py-2 text-sm"
          />
          <label htmlFor="draft-page-type" className="sr-only">
            Page type
          </label>
          <select
            id="draft-page-type"
            name="pageType"
            value={pageType}
            onChange={(e) => setPageType(e.target.value)}
            className="w-full rounded-md border border-border-strong px-3 py-2 text-sm"
          >
            <option value="HOMEPAGE">Homepage</option>
            <option value="BRAND_STORY">Brand Story</option>
            <option value="QUALITY">Quality Process</option>
            <option value="FAQ">FAQ</option>
            <option value="SHIPPING_POLICY">Shipping Policy (MAIN_ADMIN approval)</option>
            <option value="REFUND_POLICY">Refund Policy (MAIN_ADMIN approval)</option>
            <option value="PRIVACY_POLICY">Privacy Policy (MAIN_ADMIN approval)</option>
            <option value="TERMS">Terms (MAIN_ADMIN approval)</option>
          </select>
          <button
            type="submit"
            className="rounded-full bg-brand-primary px-5 py-2 text-xs font-medium text-brand-primary-foreground"
          >
            Create Draft
          </button>
        </form>

        <form
          onSubmit={(e) => void createAnnouncement(e)}
          className="space-y-3 rounded-xl border border-border bg-surface p-5"
        >
          <h2 className="font-display text-lg font-medium">Top Bar Announcement</h2>
          <label htmlFor="announcement-text" className="sr-only">
            Announcement text
          </label>
          <input
            id="announcement-text"
            required
            value={announcementText}
            onChange={(e) => setAnnouncementText(e.target.value)}
            placeholder="Announcement text..."
            className="w-full rounded-md border border-border-strong px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="rounded-full bg-brand-secondary px-5 py-2 text-xs font-medium text-brand-secondary-foreground"
          >
            Save Announcement
          </button>
        </form>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full text-sm">
          <thead className="bg-surface-cream text-left text-xs uppercase text-text-secondary">
            <tr>
              <th className="px-4 py-3">Title</th>
              <th className="px-4 py-3">Slug</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Rev</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pages.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3 font-medium">{p.title}</td>
                <td className="px-4 py-3 text-xs text-text-secondary">/{p.slug}</td>
                <td className="px-4 py-3 text-xs">{p.pageType}</td>
                <td className="px-4 py-3 text-xs font-medium">{p.status}</td>
                <td className="px-4 py-3 text-xs">{p._count.revisions}</td>
                <td className="space-x-2 px-4 py-3 text-xs">
                  <button onClick={() => void act(p.id, 'submit')} className="underline">
                    Submit
                  </button>
                  <button onClick={() => void act(p.id, 'approve')} className="underline">
                    Approve
                  </button>
                  <button
                    onClick={() => void act(p.id, 'publish')}
                    className="underline text-success"
                  >
                    Publish
                  </button>
                  <button
                    onClick={() => void act(p.id, 'archive')}
                    className="underline text-error"
                  >
                    Archive
                  </button>
                </td>
              </tr>
            ))}
            {pages.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-text-secondary">
                  No CMS pages yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
