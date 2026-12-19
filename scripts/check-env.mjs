import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const requiredMajor = 24;
const currentMajor = Number(process.versions.node.split('.')[0]);

if (Number.isNaN(currentMajor) || currentMajor < requiredMajor) {
  console.error(
    `Node.js >= ${requiredMajor}.x is required. Current version: ${process.versions.node}`,
  );
  process.exit(1);
}

const envPath = resolve(process.cwd(), '.env');
const envExamplePath = resolve(process.cwd(), '.env.example');

console.log(`Node.js version OK: v${process.versions.node}`);

if (!existsSync(envPath)) {
  console.warn(
    `Notice: .env not found at ${envPath}. Copy ${envExamplePath} to .env before starting apps.`,
  );
} else {
  console.log('Local .env file detected.');
}
