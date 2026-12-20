import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_REGISTRY_URL, parseRegistry } from './registry.js';
import { scanRegistry } from './scan-core.js';

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

async function readRegistry() {
  if (process.env.REGISTRY_FILE) {
    return fs.readFile(process.env.REGISTRY_FILE, 'utf8');
  }
  const registryUrl = process.env.REGISTRY_URL || DEFAULT_REGISTRY_URL;
  const response = await fetch(`${registryUrl}${registryUrl.includes('?') ? '&' : '?'}t=${Date.now()}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: { 'user-agent': 'fish-servers-worker' }
  });
  if (!response.ok) throw new Error(`Registry request failed with HTTP ${response.status}`);
  return response.text();
}

async function main() {
  const outputFile = process.env.OUTPUT_FILE || 'dist/servers.json';
  const timeoutMs = positiveInt(process.env.QUERY_TIMEOUT_MS, 3000);
  const concurrency = positiveInt(process.env.SCAN_CONCURRENCY, 8);

  let data;
  try {
    data = JSON.parse(await readRegistry());
  } catch (error) {
    throw new Error(`Registry is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  const parsed = parseRegistry(data);
  if (!parsed.found) throw new Error('Registry must be an object with a "servers" array');
  if (parsed.total > 0 && parsed.entries.length === 0) {
    throw new Error(`Registry has ${parsed.skipped} entries but none are valid`);
  }

  const { output, report } = await scanRegistry(parsed.entries, { timeoutMs, concurrency });
  await fs.mkdir(path.dirname(path.resolve(outputFile)), { recursive: true });
  await fs.writeFile(outputFile, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  for (const item of report) {
    const detail = item.detail ? ` (${item.detail})` : '';
    console.log(`${item.status.padEnd(7)} ${item.gameId.padEnd(14)} ${item.name}${detail}`);
  }
  const counts = report.reduce((acc, item) => {
    acc[item.status] = (acc[item.status] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`Scanned ${parsed.entries.length} servers: ${counts.online ?? 0} online, ${counts.offline ?? 0} offline, ${counts.manual ?? 0} manual, ${parsed.skipped} skipped. Output: ${outputFile}`);
}

main().catch((error) => {
  console.error(`Server scan failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
