import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const requiredMajor = 24;
const currentMajor = Number(process.versions.node.split('.')[0]);

if (Number.isNaN(currentMajor) || currentMajor < requiredMajor) {
  console.error(
    `Node.js >= ${requiredMajor}.x is required. Current version: ${process.versions.node}`,
  );
  process.exit(1);
}

console.log(`Node.js version OK: v${process.versions.node}`);

function parseEnvFile(filePath) {
  const result = {};
  if (!existsSync(filePath)) return result;
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

const rootEnvPath = resolve(process.cwd(), '.env');
const apiEnvPath = resolve(process.cwd(), 'apps/api/.env');
const envExamplePath = resolve(process.cwd(), '.env.example');

const hasRootEnv = existsSync(rootEnvPath);
const hasApiEnv = existsSync(apiEnvPath);

if (!hasRootEnv && !hasApiEnv) {
  console.warn(
    `Notice: No .env found at ${rootEnvPath}. Copy ${envExamplePath} to .env before starting apps.`,
  );
  console.warn(
    'Generate AUTH_TOKEN_SECRET with: node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'base64url\'))"',
  );
  process.exit(0);
}

const merged = {
  ...parseEnvFile(rootEnvPath),
  ...parseEnvFile(apiEnvPath),
  ...process.env,
};

const errors = [];
const warnings = [];

if (!merged.DATABASE_URL) {
  errors.push('DATABASE_URL is missing.');
} else if (!/^postgres(ql)?:\/\/.+/i.test(merged.DATABASE_URL)) {
  errors.push('DATABASE_URL must start with postgresql:// or postgres://.');
}

if (!merged.REDIS_URL) {
  warnings.push('REDIS_URL is not set (required for BullMQ workers).');
} else if (!/^rediss?:\/\/.+/i.test(merged.REDIS_URL)) {
  errors.push('REDIS_URL must start with redis:// or rediss://.');
}

if (!merged.AUTH_TOKEN_SECRET) {
  warnings.push(
    'AUTH_TOKEN_SECRET is not set. Required for login/OTP/sessions. Generate with: node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'base64url\'))"',
  );
} else if (merged.AUTH_TOKEN_SECRET.length < 32) {
  errors.push('AUTH_TOKEN_SECRET must be at least 32 characters long (value hidden).');
}

if (merged.NEXT_PUBLIC_API_URL) {
  if (!/^https?:\/\/.+/i.test(merged.NEXT_PUBLIC_API_URL)) {
    errors.push('NEXT_PUBLIC_API_URL must be an http:// or https:// origin.');
  } else if (/\/api\/v1\/?$/i.test(merged.NEXT_PUBLIC_API_URL)) {
    warnings.push(
      'NEXT_PUBLIC_API_URL includes /api/v1. Prefer setting only the origin (e.g. http://localhost:4000); the shared client appends /api/v1 automatically.',
    );
  }
}

const nodeEnv = merged.NODE_ENV || 'development';
if (nodeEnv === 'production' && (!merged.PAYMENT_PROVIDER || merged.PAYMENT_PROVIDER === 'MOCK')) {
  errors.push('PAYMENT_PROVIDER cannot be MOCK or unset when NODE_ENV=production.');
}

if (hasRootEnv) console.log('Root .env detected.');
if (hasApiEnv) console.log('apps/api/.env detected.');

for (const warning of warnings) {
  console.warn(`WARN: ${warning}`);
}

if (errors.length > 0) {
  for (const err of errors) {
    console.error(`ERROR: ${err}`);
  }
  process.exit(1);
}

console.log('Environment validation OK (secret values were not printed).');
