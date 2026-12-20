const REPO = "FishStructuredChaos/servers";
const STATUS_BRANCH = "status";
const REFS_URL = `https://github.com/${REPO}.git/info/refs?service=git-upload-pack`;
const RAW_BASE = `https://raw.githubusercontent.com/${REPO}`;
const DISPATCH_URL = `https://api.github.com/repos/${REPO}/actions/workflows/scan.yml/dispatches`;
const STATUS_CACHE_KEY_URL = "https://servers.theziver.com/status.json";
const HEALTH_CACHE_KEY_URL = "https://servers.theziver.com/__dispatch-health";
const STATUS_CACHE_TTL_SECONDS = 60;

function getCache() {
    return typeof caches !== "undefined" && caches && caches.default ? caches.default : null;
}

async function cacheMatch(keyUrl) {
    const cache = getCache();
    if (!cache) return null;
    try {
        return await cache.match(new Request(keyUrl));
    } catch {
        return null;
    }
}

async function cachePut(keyUrl, response) {
    const cache = getCache();
    if (!cache) return;
    try {
        await cache.put(new Request(keyUrl), response);
    } catch {
        /* cache is best-effort */
    }
}

function jsonResponse(text, status, cacheControl) {
    return new Response(text, {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": cacheControl
        }
    });
}

export async function dispatchScan(env, fetchImpl = fetch) {
    const token = env && env.GITHUB_DISPATCH_TOKEN;
    if (!token) return false;
    if (typeof token !== "string" || token.length < 20 || /\s|[\u0000-\u001f\u007f]/.test(token)) {
        throw new Error(`GITHUB_DISPATCH_TOKEN looks invalid (${typeof token === "string" ? token.length : 0} chars); paste the full token again`);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const response = await fetchImpl(DISPATCH_URL, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: "application/vnd.github+json",
                    "X-GitHub-Api-Version": "2022-11-28",
                    "User-Agent": "fish-servers-worker",
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ ref: "main" })
            });
            if (response.ok) return true;
            const detail = await response.text().catch(() => "");
            const error = new Error(`Workflow dispatch failed with HTTP ${response.status}${detail ? `: ${detail.slice(0, 400)}` : ""}`);
            error.status = response.status;
            throw error;
        } catch (error) {
            if (error && error.status && error.status < 500) throw error;
            if (attempt === 1) throw error;
        }
    }
    return false;
}

export function findStatusSha(refsText) {
    const match = refsText.match(new RegExp(`([0-9a-f]{40}) refs/heads/${STATUS_BRANCH}(?:\\u0000|\\s|$)`));
    return match ? match[1] : null;
}

async function fetchFreshStatus(fetchImpl) {
    const refsResponse = await fetchImpl(REFS_URL, {
        headers: { "User-Agent": "fish-servers-worker" },
        cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!refsResponse.ok) throw new Error(`Git refs request failed with HTTP ${refsResponse.status}`);
    const sha = findStatusSha(await refsResponse.text());
    if (!sha) throw new Error(`Branch ${STATUS_BRANCH} was not found`);

    const rawResponse = await fetchImpl(`${RAW_BASE}/${sha}/servers.json`, {
        headers: { "User-Agent": "fish-servers-worker" },
        cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!rawResponse.ok) throw new Error(`Status request failed with HTTP ${rawResponse.status}`);
    return rawResponse;
}

export async function handleRequest(request, env, fetchImpl = fetch) {
    const url = new URL(request.url);
    if (url.hostname === "server.theziver.com") {
        const target = new URL(request.url);
        target.protocol = "https:";
        target.hostname = "servers.theziver.com";
        return Response.redirect(target.toString(), 301);
    }
    if (url.pathname === "/health.json") {
        const cached = await cacheMatch(HEALTH_CACHE_KEY_URL);
        let record = { ok: null, note: "no dispatch recorded" };
        if (cached) {
            try { record = await cached.json(); } catch { /* keep default */ }
        }
        return jsonResponse(JSON.stringify(record), 200, "no-store");
    }
    if (url.pathname === "/status.json") {
        if (request.method !== "GET" && request.method !== "HEAD") {
            return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
        }
        const useCache = request.method === "GET";
        if (useCache) {
            const cached = await cacheMatch(STATUS_CACHE_KEY_URL);
            if (cached) return jsonResponse(await cached.text(), 200, "no-store");
        }
        try {
            const upstream = await fetchFreshStatus(fetchImpl);
            const text = await upstream.text();
            JSON.parse(text);
            if (useCache) {
                await cachePut(STATUS_CACHE_KEY_URL, jsonResponse(text, 200, `public, max-age=${STATUS_CACHE_TTL_SECONDS}`));
            }
            return new Response(request.method === "HEAD" ? null : text, {
                headers: {
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": "no-store"
                }
            });
        } catch {
            return jsonResponse(JSON.stringify({ error: "status unavailable" }), 502, "no-store");
        }
    }
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
}

export default {
    fetch(request, env) {
        return handleRequest(request, env);
    },
    async scheduled(controller, env, ctx) {
        let record;
        try {
            const dispatched = await dispatchScan(env);
            if (!dispatched) {
                console.warn("GITHUB_DISPATCH_TOKEN is not set; skipping scheduled workflow dispatch.");
                record = { ok: false, at: new Date().toISOString(), error: "GITHUB_DISPATCH_TOKEN is not set" };
            }
            else {
                record = { ok: true, at: new Date().toISOString() };
            }
        } catch (error) {
            console.error("Scheduled scan dispatch failed", error && error.stack ? error.stack : error);
            record = { ok: false, at: new Date().toISOString(), error: String(error && error.message ? error.message : error) };
        }
        await cachePut(HEALTH_CACHE_KEY_URL, jsonResponse(JSON.stringify(record), 200, "public, max-age=86400"));
    }
};
