import { PreferredLanguage } from '../../../generated/prisma/client';

export type NotificationLocale = 'en' | 'mr' | 'hi';

export interface LocalizedMessage {
  title: string;
  body: string;
}

export type LocalizedTemplateBundle = Record<NotificationLocale, LocalizedMessage> &
  Partial<Record<NotificationLocale, LocalizedMessage>>;

export function toNotificationLocale(language?: PreferredLanguage | string | null): NotificationLocale {
  if (!language) {
    return 'en';
  }
  const normalized = String(language).toUpperCase();
  if (normalized === 'MARATHI' || normalized === 'MR') {
    return 'mr';
  }
  if (normalized === 'HINDI' || normalized === 'HI') {
    return 'hi';
  }
  return 'en';
}

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      out += input[i];
    }
  }
  return out.trim();
}

export function interpolateTemplate(
  template: string,
  variables: Record<string, string | number | boolean | null | undefined>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const raw = variables[key];
    if (raw === null || raw === undefined) {
      return '';
    }
    // Strip ASCII control characters to prevent log/header injection.
    return stripControlChars(String(raw));
  });
}

export function resolveLocalizedTemplate(
  bundle: Partial<Record<NotificationLocale, LocalizedMessage>> & { en: LocalizedMessage },
  language: PreferredLanguage | string | null | undefined,
  variables: Record<string, string | number | boolean | null | undefined> = {},
): { locale: NotificationLocale; title: string; body: string } {
  const requested = toNotificationLocale(language);
  const chosen = bundle[requested] ?? bundle.en;
  const effectiveLocale: NotificationLocale = bundle[requested] ? requested : 'en';
  return {
    locale: effectiveLocale,
    title: interpolateTemplate(chosen.title, variables),
    body: interpolateTemplate(chosen.body, variables),
  };
}

export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 1) {
    return '***@***';
  }
  const local = email.slice(0, at);
  const domain = email.slice(at);
  return `${local.slice(0, 2)}***${domain}`;
}

export function maskMobile(mobile: string): string {
  if (mobile.length <= 4) {
    return '****';
  }
  return `${'*'.repeat(Math.max(0, mobile.length - 4))}${mobile.slice(-4)}`;
}
