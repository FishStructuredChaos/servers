# ＜＞＜ servers

Standalone FISH server browser site and its free backend. A scheduled GitHub Actions worker reads the server registry Gist, queries each game server, and publishes a live status file. The standalone site renders that status; `theziver.com/servers` embeds the site in an iframe.

- **Standalone site (iframe target):** `https://servers.theziver.com/` (`https://server.theziver.com/` permanently redirects there)
- **GitHub Pages fallback:** `https://fishstructuredchaos.github.io/servers/`
- **Status URL (latest):** `https://raw.githubusercontent.com/FishStructuredChaos/servers/status/servers.json`
- **Registry Gist:** `https://gist.githubusercontent.com/FishStructuredChaos/d1774ed0b3a864c0c99fd2c3524aa417/raw/fish-game-servers.json`

## Standalone site

The browser UI lives in `docs/` (`docs/index.html` + `docs/site/`), so worker source and tests are not served as pages.

**Cloudflare Worker (primary):** `wrangler.toml` deploys the Worker `fish-servers` with static assets from `./docs` and custom domains `servers.theziver.com` and `server.theziver.com`. `server.theziver.com` permanently redirects (301) to `https://servers.theziver.com` with the same path and query. `src/worker.js` serves `/status.json` fresh (it resolves the current `status` branch commit and fetches that immutable `servers.json`, with `Cache-Control: no-store`; the Worker caches the result for 60 seconds, and exposes dispatch health at `/health.json`) and passes every other path to the static assets. `docs/_headers` also marks the site HTML/JS/CSS `no-store`. Deploy from the repo root while logged in to the Cloudflare account that owns `theziver.com`:

```powershell
npx wrangler deploy
```

Wrangler attaches both custom domains and creates their DNS records/certificates automatically (the zone `theziver.com` must be in that Cloudflare account). Those custom domains work even if GitHub Pages is not enabled.

**Reliable 5-minute scan trigger:** GitHub's own `schedule` cron has been unreliable (new public repos can get zero scheduled runs for hours). The Worker therefore has a Cloudflare Cron Trigger (`[triggers] crons = ["*/5 * * * *"]`) that calls GitHub's `workflow_dispatch` API for `scan.yml` every 5 minutes. Create a fine-grained GitHub token with repository access to `FishStructuredChaos/servers` only and **Actions: Read and write**, then store it as the Worker secret `GITHUB_DISPATCH_TOKEN` (never commit it; `wrangler deploy` does not overwrite it):

```powershell
npx wrangler secret put GITHUB_DISPATCH_TOKEN
```

(Or add the same secret in Cloudflare Dashboard → Workers & Pages → `fish-servers` → Settings → Variables and Secrets.) Without that secret the cron runs but skips dispatch and logs a warning. The workflow's own `schedule` trigger stays as a backup; its concurrency group prevents overlapping scans.

**GitHub Pages (optional fallback):** **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` → `/docs` → Save**. `docs/.nojekyll` keeps Jekyll out of the way.

- `docs/index.html` loads `site/app.js` as a module and `site/styles.css` / `site/fonts.css`.
- It fetches same-origin `/status.json` first (fresh Worker route). On GitHub Pages that route does not exist, so it falls back to the published `status` branch JSON and then to the registry Gist if the status branch does not exist yet.
- While open, the page quietly reloads the status every 5 minutes and refreshes relative "Updated" times every minute.
- Its CSP is the meta tag in `docs/index.html`; it allows only local scripts/styles plus Font Awesome, Roboto, flags and the GitHub raw/gist hosts.
- When embedded, `docs/site/app.js` sends its rendered height to the parent (`{ type: "fish-servers-height", height }`). The parent (`theziver.com/servers`) listens for messages only from `https://servers.theziver.com` and resizes the iframe, so filtering/search updates the frame height automatically.

## Admin tool (owner only)

Open **`https://servers.theziver.com/admin/`** (`server.theziver.com/admin` redirects there). It can add, edit and delete registry servers with a simple form, then `PATCH`es the Gist through the GitHub API.

- **Other people cannot add servers.** There is no public write endpoint in the Worker; every save/delete goes straight from the admin page to `api.github.com` with your GitHub token. Visitors without a token can open the page but GitHub rejects their writes.
- **Token handling:** the token lives only in the token input's memory for the open tab. It is not put in `localStorage`, `sessionStorage`, cookies, the URL, `console`, the repo, or any file; it is sent only to `api.github.com`. Reloading the page clears it.
- **Token scope:** create a fine-grained GitHub token with Account permissions → **Gists: Read and write** (or a classic token with only the `gist` scope) and a short expiry. Never put the token in the repo or a URL.
- **Saving:** the form validates entries with the same parser the browser uses. The current Gist value is fetched before saving and checked again after the write; if it changed since the page loaded, saving stops and asks you to reload so newer edits are not overwritten. If the Gist has invalid JSON (like the current `test`), the admin page warns you and saving replaces it with a valid `{ "servers": [...] }` registry. The Actions worker refreshes live status within about 5 minutes, and open browser pages reload it automatically.
- **Hardening:** `docs/admin/index.html` has its own strict CSP (`script-src 'self'`, `style-src 'self'`, `connect-src https://api.github.com`), `noindex`, and `no-referrer`. `docs/_headers` applies `X-Frame-Options: DENY`, `frame-ancestors 'none'` and `no-store` to `/admin/*` on the Cloudflare Worker, while allowing the main site to be framed by `theziver.com`.

## How it works

- `.github/workflows/scan.yml` runs every 5 minutes via the Worker's dispatch trigger (and its own `schedule` trigger as backup) and can also be started manually from **Actions → Scan servers → Run workflow**.
- `src/scan.js` fetches the Gist, scans the servers, and writes `dist/servers.json`.
- The workflow force-pushes that single file to the `status` branch as a one-commit branch, so the repo history does not grow.
- The output is the same `{ "servers": [...] }` format the site already renders; live fields overwrite the registry values.

GitHub Actions on a public repository is free. Scheduled runs can be delayed under load, and GitHub disables schedules after 60 days without repository activity (push any commit or run the workflow manually to keep it active).

After pushing, open **Actions → Scan servers → Run workflow** once (or wait for the next schedule). If the publish step gets a 403, go to **Settings → Actions → General → Workflow permissions** and allow read and write permissions; the workflow already requests `contents: write`. The publish step uses the checkout's short-lived `GITHUB_TOKEN` via git's credential helper, never a token on the command line or in the repo.

## Registry format

Edit the Gist, not this repo. The Gist must contain valid JSON:

```json
{
  "servers": [
    {
      "game": "rust",
      "name": "FISH Rust EU",
      "address": "203.0.113.10:28015",
      "query_port": 28017,
      "description": "Main FISH Rust server."
    },
    {
      "game": "Minecraft",
      "name": "FISH Survival",
      "address": "mc.example.com:25565",
      "map": "Overworld"
    },
    {
      "game": "S&box",
      "name": "FISH Sandbox",
      "address": "203.0.113.20:27015",
      "query_port": 27016,
      "lobby_id": "109775241234567890",
      "map": "Big City"
    }
  ]
}
```

- Required: `game` and one of `address`, `host` + `port`, `lobby_id`, `connect_url`, or `connect_command`. `name` is optional; online A2S scans fill it from the server (the browser shows the address until then).
- `address` without a port uses the game's default port where known (Rust `28015`, CS2/GMod/TF2/L4D2/CS:S/HL2:DM `27015`, Minecraft `25565`).
- `query_port` is the A2S query port when it differs from the game port. **Rust usually needs this** (often `game port + 2`, e.g. `28015` → `28017`). Source games such as CS2 and Garry's Mod normally use the same port.
- `query`: optional override: `"a2s"` for any future Source/Steam-query game, `"minecraft"`, or `"manual"` to skip scanning.
- `map` is automatic for games that report it; set it manually for S&box and Minecraft. Country is auto-detected from the IP (or a 2-letter tag), and optional legacy fields (`country`, `tags`, `description`, `connect_url`, `connect_command`, `lobby_id`) are passed through unchanged.

## What gets scanned

| Game | Method | Updated fields |
|---|---|---|
| Rust, CS2, Garry's Mod, Team Fortress 2, Left 4 Dead 2, CS:S, HL2:DM | A2S_INFO over UDP | `name`, `players`, `max_players`, `map`, `status`, `updated_at` |
| Minecraft Java Edition | Server list ping over TCP | `players`, `max_players`, `status`, `updated_at` (`map` stays as set in the registry) |
| S&box | A2S_INFO over UDP when `address` + `query_port` are set (auto A2S); otherwise manual | `name`, `players`, `max_players`, `map` (from workshop `mapident`, else manual), `status`, `updated_at` |
| Anything else | Not auto-scanned unless `query` is set to `a2s` or `minecraft` | Registry values are kept as-is |

Notes:

- A2S players are human players: bots are subtracted from the reported player count.
- A server that fails to reply within the timeout (default 3 seconds) is published as `"status": "offline"`, `"players": null`. `max_players`, `map` and other registry fields stay as last known.
- Minecraft's status ping does not expose a world/map name, so set `map` in the Gist if you want one shown.

## Local usage

Requires Node.js 20+; there are no dependencies.

```powershell
npm test
$env:REGISTRY_FILE = ".\registry.json"; $env:OUTPUT_FILE = ".\dist\servers.json"; npm run scan
```

Environment variables:

- `REGISTRY_FILE`: read the registry from a local file instead of the Gist.
- `REGISTRY_URL`: override the Gist raw URL.
- `OUTPUT_FILE`: output path (default `dist/servers.json`).
- `QUERY_TIMEOUT_MS`: per-server timeout (default `3000`).
- `SCAN_CONCURRENCY`: parallel queries (default `8`).

## Files

- `wrangler.toml`: Cloudflare Worker `fish-servers` config (custom domains `servers.theziver.com` + `server.theziver.com`, assets from `docs/`, entry point `src/worker.js`).
- `src/worker.js`: serves fresh `/status.json` (no-store, 60s Worker cache), `/health.json` dispatch health, static assets from `docs/`, and the 5-minute Cloudflare cron that dispatches `scan.yml` (with one retry on 5xx).
- `docs/`: standalone server browser (`index.html`, `site/`, `.nojekyll`), owner admin tool (`admin/`) and `_headers`; also usable as GitHub Pages `/docs`.
- `.github/workflows/scan.yml`: scheduled worker and `status` branch publisher.
- `src/scan.js`: CLI entry point.
- `src/registry.js`: Gist parsing, game aliases, default ports, `query` overrides.
- `src/a2s.js`: Source/Rust A2S_INFO query with challenge and split-packet handling.
- `src/minecraft.js`: Minecraft Java status ping.
- `src/scan-core.js`: concurrency, merge logic, online/offline/manual output.
- `test/`: protocol, registry, merge, and CLI tests using local mock servers.
