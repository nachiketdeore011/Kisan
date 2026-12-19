'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { commerceRequest } from '@/lib/commerce-api';
import { useLocale } from '@/lib/i18n';

interface ChatMsg {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
}

export function AiAssistantWidget() {
  const pathname = usePathname();
  const { locale, t } = useLocale();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void commerceRequest<{ enabled: boolean }>('/api/v1/ai/shopping/status')
        .then((res) => setEnabled(res.enabled))
        .catch(() => setEnabled(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (pathname?.startsWith('/admin')) {
    return null;
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || sending) return;
    setSending(true);
    setError(null);
    const text = input.trim();
    setInput('');
    try {
      let cid = conversationId;
      if (!cid) {
        const created = await commerceRequest<{ id: string }>('/api/v1/ai/shopping/conversations', {
          method: 'POST',
          body: JSON.stringify({ language: locale }),
        });
        cid = created.id;
        setConversationId(cid);
      }
      setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'USER', content: text }]);
      const res = await commerceRequest<{ message: { id: string; content: string } }>(
        `/api/v1/ai/shopping/conversations/${cid}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({ content: text, language: locale }),
        },
      );
      setMessages((prev) => [
        ...prev,
        { id: res.message.id, role: 'ASSISTANT', content: res.message.content },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in to use the shopping assistant.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed right-5 bottom-5 z-50">
      {open && (
        <div className="mb-3 flex w-80 max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-xl border border-border-strong bg-surface shadow-xl sm:w-96">
          <div className="flex items-center justify-between bg-brand-primary px-4 py-3 text-brand-primary-foreground">
            <span className="font-display text-base font-medium">{t('ai.title')}</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs underline opacity-85 hover:opacity-100"
            >
              Close
            </button>
          </div>

          <div className="max-h-72 space-y-3 overflow-y-auto p-4 text-sm">
            {!enabled ? (
              <div className="space-y-2 text-xs text-text-secondary">
                <p>{t('ai.disabled')}</p>
                <Link href="/contact" className="font-medium text-brand-primary underline">
                  Go to Support
                </Link>
              </div>
            ) : messages.length === 0 ? (
              <p className="text-xs text-text-secondary">
                Ask about published products, pack sizes, current prices, active promotions, or your
                own recent orders.
              </p>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg px-3 py-2 text-xs whitespace-pre-line ${
                    m.role === 'USER'
                      ? 'ml-8 bg-brand-primary text-brand-primary-foreground'
                      : 'mr-8 bg-surface-cream text-text-primary'
                  }`}
                >
                  {m.content}
                </div>
              ))
            )}
            {error && <p className="text-xs text-error">{error}</p>}
          </div>

          {enabled && (
            <form onSubmit={(e) => void handleSend(e)} className="flex gap-2 border-t border-border p-3">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t('ai.placeholder')}
                className="min-w-0 flex-1 rounded-md border border-border-strong bg-background px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={sending}
                className="rounded-md bg-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary-foreground disabled:opacity-50"
              >
                {t('ai.send')}
              </button>
            </form>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center rounded-full bg-brand-primary px-4 py-2.5 text-xs font-medium text-brand-primary-foreground shadow-md transition-colors hover:bg-brand-primary-hover"
      >
        {open ? 'Hide Assistant' : t('ai.title')}
      </button>
    </div>
  );
}
