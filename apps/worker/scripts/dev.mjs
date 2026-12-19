import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const workerDir = process.cwd();
const repoRoot = resolve(workerDir, '../..');
const apiRuntimeDist = resolve(repoRoot, 'apps/api/dist/worker-runtime.js');
const workerEntryDist = resolve(workerDir, 'dist/index.js');

function runSync(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (!existsSync(apiRuntimeDist)) {
  console.log('[worker:dev] @kisan/api dist/worker-runtime.js missing — building dependencies...');
  runSync('pnpm', ['--filter', '@kisan/contracts', 'build'], repoRoot);
  runSync('pnpm', ['--filter', '@kisan/api', 'build'], repoRoot);
}

if (!existsSync(workerEntryDist)) {
  console.log('[worker:dev] @kisan/worker dist/index.js missing — running initial build...');
  runSync('pnpm', ['exec', 'tsc'], workerDir);
}

const tscWatch = spawn('pnpm', ['exec', 'tsc', '--watch', '--preserveWatchOutput'], {
  cwd: workerDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

const nodeWatch = spawn('node', ['--watch', 'dist/index.js'], {
  cwd: workerDir,
  stdio: 'inherit',
  shell: false,
});

function shutdown(signal) {
  console.log(`[worker:dev] Received ${signal}, shutting down...`);
  if (!tscWatch.killed) tscWatch.kill(signal);
  if (!nodeWatch.killed) nodeWatch.kill(signal);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

nodeWatch.on('exit', (code) => {
  if (!tscWatch.killed) tscWatch.kill();
  process.exit(code ?? 0);
});
