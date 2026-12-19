import { performance } from 'node:perf_hooks';

const baseUrl = (process.env.LOAD_TEST_BASE_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
const durationSeconds = Number(process.env.LOAD_TEST_DURATION_SECONDS ?? '30');
const concurrency = Number(process.env.LOAD_TEST_CONCURRENT_USERS ?? '5');
const paths = ['/api/v1/health/readiness', '/api/v1/catalogue/categories'];

const endAt = Date.now() + durationSeconds * 1000;
const latencies = [];
let requests = 0;
let errors = 0;

function percentile(sorted, fraction) {
  if (sorted.length === 0) return 0;
  const index = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index];
}

async function worker(workerId) {
  let routeIndex = workerId % paths.length;
  while (Date.now() < endAt) {
    const path = paths[routeIndex % paths.length];
    routeIndex += 1;
    const started = performance.now();
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: { 'x-correlation-id': `load-${workerId}-${requests + 1}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) errors += 1;
    } catch {
      errors += 1;
    } finally {
      latencies.push(performance.now() - started);
      requests += 1;
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, (_, index) => worker(index)));

latencies.sort((a, b) => a - b);
const elapsedSeconds = durationSeconds;
console.log(
  JSON.stringify(
    {
      baseUrl,
      durationSeconds: elapsedSeconds,
      concurrentUsers: concurrency,
      requests,
      requestsPerSecond: Number((requests / elapsedSeconds).toFixed(2)),
      medianLatencyMs: Number(percentile(latencies, 0.5).toFixed(2)),
      p95LatencyMs: Number(percentile(latencies, 0.95).toFixed(2)),
      p99LatencyMs: Number(percentile(latencies, 0.99).toFixed(2)),
      errorRatePercent: Number(((errors / Math.max(1, requests)) * 100).toFixed(2)),
    },
    null,
    2,
  ),
);
