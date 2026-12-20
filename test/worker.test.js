import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { findStatusSha, handleRequest, dispatchScan } from '../src/worker.js';

test('worker resolves the status branch sha from git refs', () => {
  const sha = 'a'.repeat(40);
  const refs = `001e# service=git-upload-pack\n0000${sha} refs/heads/status\u0000multi_ack\n`;
  assert.equal(findStatusSha(refs), sha);
  assert.equal(findStatusSha('0000deadbeef refs/heads/main\u0000'), null);
});

test('worker serves fresh status from the immutable commit URL with no-store', async () => {
  const sha = '1234567890abcdef1234567890abcdef12345678';
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.includes('/info/refs')) return new Response(`${sha} refs/heads/status\u0000multi_ack`);
    return new Response('{"servers":[]}');
  };
  const response = await handleRequest(new Request('https://servers.theziver.com/status.json'), {}, fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { servers: [] });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.includes('info/refs'));
  assert.ok(calls[1].url.endsWith(`/${sha}/servers.json`));
  assert.equal(calls[1].options.cf.cacheTtl, 0);
});

test('worker redirects server.theziver.com to servers.theziver.com', async () => {
  const response = await handleRequest(new Request('https://server.theziver.com/site/app.js?x=1'), {}, async () => {
    throw new Error('must not fetch');
  });
  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), 'https://servers.theziver.com/site/app.js?x=1');
});

test('worker caches /status.json for 60 seconds and exposes dispatch health', async () => {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(request) {
        const value = store.get(request.url);
        return value ? value.clone() : undefined;
      },
      async put(request, response) {
        store.set(request.url, response.clone());
      }
    }
  };
  const sha = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd';
  let fetches = 0;
  const fetchImpl = async (url) => {
    fetches++;
    if (url.includes('/info/refs')) return new Response(`${sha} refs/heads/status\u0000`);
    return new Response('{"servers":[]}');
  };
  try {
    const first = await handleRequest(new Request('https://servers.theziver.com/status.json?t=1'), {}, fetchImpl);
    const second = await handleRequest(new Request('https://servers.theziver.com/status.json?t=2'), {}, fetchImpl);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('cache-control'), 'no-store');
    assert.equal(fetches, 2);
    const health = await handleRequest(new Request('https://servers.theziver.com/health.json'), {}, fetchImpl);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, null);
  } finally {
    delete globalThis.caches;
  }
});

test('worker retries dispatch on 5xx but not on 4xx', async () => {
  const token = 'github_pat_test_token_1234567890abcdef';
  let calls = 0;
  const retryFetch = async () => {
    calls++;
    return new Response(null, { status: calls === 1 ? 500 : 204 });
  };
  assert.equal(await dispatchScan({ GITHUB_DISPATCH_TOKEN: token }, retryFetch), true);
  assert.equal(calls, 2);
  let forbiddenCalls = 0;
  await assert.rejects(
    dispatchScan({ GITHUB_DISPATCH_TOKEN: token }, async () => {
      forbiddenCalls++;
      return new Response('no', { status: 403 });
    }),
    /HTTP 403/
  );
  assert.equal(forbiddenCalls, 1);
});

test('worker delegates static files to assets and reports upstream failures', async () => {
  let assetRequest;
  const env = { ASSETS: { fetch: async (request) => { assetRequest = request; return new Response('asset'); } } };
  const page = await handleRequest(new Request('https://servers.theziver.com/site/app.js'), env, async () => {
    throw new Error('must not fetch');
  });
  assert.equal(assetRequest.url, 'https://servers.theziver.com/site/app.js');
  assert.equal(await page.text(), 'asset');

  const failed = await handleRequest(
    new Request('https://servers.theziver.com/status.json'),
    env,
    async () => new Response('no', { status: 500 })
  );
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get('cache-control'), 'no-store');
  assert.equal(typeof worker.fetch, 'function');
  assert.equal(typeof worker.scheduled, 'function');
});

test('worker cron dispatches the scan workflow with the configured token', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return new Response(null, { status: 204 });
  };
  const token = 'github_pat_test_token_1234567890abcdef';
  assert.equal(await dispatchScan({ GITHUB_DISPATCH_TOKEN: token }, fetchImpl), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/FishStructuredChaos/servers/actions/workflows/scan.yml/dispatches');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${token}`);
  assert.deepEqual(JSON.parse(calls[0].options.body), { ref: 'main' });
  assert.equal(await dispatchScan({}, fetchImpl), false);
  await assert.rejects(dispatchScan({ GITHUB_DISPATCH_TOKEN: 'short' }, fetchImpl), /looks invalid/);
  await assert.rejects(dispatchScan({ GITHUB_DISPATCH_TOKEN: '\u0016' }, fetchImpl), /looks invalid/);
  await assert.rejects(
    dispatchScan({ GITHUB_DISPATCH_TOKEN: token }, async () => new Response('no', { status: 403 })),
    /HTTP 403/
  );
});
