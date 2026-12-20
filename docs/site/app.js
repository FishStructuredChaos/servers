import { findGame, gameIcon, gameLogoUrl, gameStoreUrl } from "./games.js";

export const SERVER_LIST_URL = "https://raw.githubusercontent.com/FishStructuredChaos/servers/status/servers.json";
const LIVE_STATUS_URL = "/status.json";
const SERVER_REGISTRY_URL = "https://gist.githubusercontent.com/FishStructuredChaos/d1774ed0b3a864c0c99fd2c3524aa417/raw/fish-game-servers.json";
const BLOCKED_URL_PROTOCOLS = new Set(["javascript:", "data:", "vbscript:", "blob:", "file:", "about:"]);
const FETCH_TIMEOUT_MS = 10000;
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const CLOCK_INTERVAL_MS = 60 * 1000;
const OTHER_GAME = { id: "other", label: "OTHER" };
function cleanText(value, maxLength) {
    if (typeof value !== "string")
        return "";
    const text = value.replace(/\s+/g, " ").trim();
    return text.length > maxLength ? text.slice(0, maxLength).trim() : text;
}
function cleanAddress(value) {
    if (typeof value !== "string")
        return "";
    const text = value.trim();
    if (!text || text.length > 128 || /\s/.test(text))
        return "";
    return text;
}
function toCount(value) {
    if (typeof value === "number") {
        return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
    }
    if (typeof value !== "string" || value.trim() === "")
        return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
}
function toPort(value) {
    const port = toCount(value);
    return port !== null && port >= 1 && port <= 65535 ? port : null;
}
function cleanLobbyId(value) {
    if (typeof value !== "string" && typeof value !== "number")
        return "";
    const text = String(value).trim();
    return /^\d{1,24}$/.test(text) ? text : "";
}
function safeConnectUrl(value) {
    if (typeof value !== "string")
        return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 500 || /[\u0000-\u001f\u007f]/.test(trimmed))
        return null;
    try {
        const url = new URL(trimmed);
        if (!BLOCKED_URL_PROTOCOLS.has(url.protocol.toLowerCase()))
            return trimmed;
    }
    catch {
        return null;
    }
    return null;
}
export function countryFlagUrl(code) {
    return /^[A-Z]{2}$/.test(code) ? `https://flagcdn.com/${code.toLowerCase()}.svg` : null;
}
export function getCountryName(code) {
    try {
        const DisplayNames = Intl.DisplayNames;
        if (DisplayNames) {
            const name = new DisplayNames(["en"], { type: "region" }).of(code);
            if (name && !/^unknown/i.test(name) && name.toUpperCase() !== code)
                return name;
        }
    }
    catch {
        // Fall through to the country code.
    }
    return code;
}
function isKnownCountryCode(code) {
    if (code === "UK") return true;
    try {
        const name = getCountryName(code);
        return Boolean(name) && name.toUpperCase() !== code && !/^unknown/i.test(name);
    }
    catch {
        return false;
    }
}
export function normalizeServerGame(value) {
    const raw = cleanText(value, 40);
    if (!raw)
        return OTHER_GAME;
    const key = raw.toLowerCase().replace(/[\u2018\u2019`]/g, "'");
    const known = findGame(key);
    if (known)
        return { id: known.id, label: known.label };
    const id = key
        .replace(/&/g, " and ")
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "other";
    return { id, label: raw.toUpperCase() };
}
function hasPortSuffix(host) {
    if (host.startsWith("["))
        return /^\[[^\]]+\]:\d+$/.test(host);
    return host.split(":").length === 2 && /:\d+$/.test(host);
}
function buildAddress(record) {
    const explicit = cleanAddress(record.address);
    if (explicit)
        return explicit;
    let host = cleanAddress(record.host) || cleanAddress(record.ip);
    if (!host)
        return "";
    const port = toPort(record.port);
    if (port === null || hasPortSuffix(host))
        return host;
    if (host.includes(":") && !host.startsWith("["))
        host = `[${host}]`;
    return `${host}:${port}`;
}
function normalizeServerEntry(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return null;
    const record = raw;
    const gameRaw = cleanText(record.game, 40);
    if (!gameRaw)
        return null;
    const game = normalizeServerGame(gameRaw);
    const address = buildAddress(record);
    const lobbyId = cleanLobbyId(record.lobby_id ?? record.lobbyId);
    const connectUrl = safeConnectUrl(record.connect_url ?? record.connectUrl);
    const connectCommand = cleanText(record.connect_command ?? record.connectCommand, 160);
    if (!address && !lobbyId && !connectUrl && !connectCommand)
        return null;
    const name = cleanText(record.name, 80) || address || (lobbyId ? `lobby ${lobbyId}` : "") || gameRaw;
    const players = toCount(record.players);
    const maxPlayers = toCount(record.max_players ?? record.maxPlayers);
    const map = cleanText(record.map, 48);
    const rawTags = Array.isArray(record.tags) ? record.tags : typeof record.tags === "string" ? record.tags.split(",") : [];
    const tagCountry = rawTags
        .filter(tag => typeof tag === "string")
        .map(tag => tag.trim().toUpperCase())
        .find(tag => /^[A-Z]{2}$/.test(tag) && isKnownCountryCode(tag)) || "";
    const countryRaw = cleanText(record.country ?? record.country_code, 40).toUpperCase() || tagCountry;
    const countryCode = countryRaw === "UK" ? "GB" : /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : "";
    const countryName = countryCode ? getCountryName(countryCode) : "";
    const description = cleanText(record.description, 200);
    const statusRaw = typeof record.status === "string" ? record.status.trim().toLowerCase() : "";
    const status = statusRaw === "online" ? "online" : statusRaw === "offline" ? "offline" : "unknown";
    const updatedRaw = record.updated_at ?? record.updatedAt ?? record.last_updated;
    let updatedAt = "";
    let updatedAtMs = null;
    if (typeof updatedRaw === "string" || typeof updatedRaw === "number") {
        const parsedTime = Date.parse(String(updatedRaw));
        if (!Number.isNaN(parsedTime)) {
            updatedAt = new Date(parsedTime).toISOString();
            updatedAtMs = parsedTime;
        }
    }
    return {
        gameId: game.id,
        gameLabel: game.label,
        gameLogo: gameIcon(game.id),
        name,
        address,
        lobbyId,
        players,
        maxPlayers,
        map,
        countryCode,
        countryName,
        description,
        status,
        updatedAt,
        updatedAtMs,
        connectUrl,
        connectCommand
    };
}
export function parseServerList(data) {
    let rawList = null;
    if (Array.isArray(data)) {
        rawList = data;
    }
    else if (data && typeof data === "object") {
        const servers = data.servers;
        if (Array.isArray(servers))
            rawList = servers;
    }
    if (!rawList)
        return { servers: [], skipped: 0, found: false };
    const servers = [];
    let skipped = 0;
    for (const raw of rawList) {
        const entry = normalizeServerEntry(raw);
        if (entry)
            servers.push(entry);
        else
            skipped++;
    }
    return { servers, skipped, found: true };
}
function compareNames(a, b) {
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        || a.gameLabel.localeCompare(b.gameLabel, undefined, { sensitivity: "base" });
}
function compareNullableDesc(a, b) {
    if (a === null && b === null)
        return 0;
    if (a === null)
        return 1;
    if (b === null)
        return -1;
    return b - a;
}
export function computeNameColumnWidth(maxNatural, available) {
    return Math.max(114, Math.min(Math.ceil(maxNatural) + 6, available));
}
export function sortServers(servers, sort = "players") {
    const result = servers.slice();
    result.sort((a, b) => {
        if (sort === "name")
            return compareNames(a, b);
        if (sort === "map") {
            if (a.map && b.map) {
                const byMap = a.map.localeCompare(b.map, undefined, { sensitivity: "base" });
                if (byMap !== 0)
                    return byMap;
            }
            else if (a.map) {
                return -1;
            }
            else if (b.map) {
                return 1;
            }
            return compareNames(a, b);
        }
        if (sort === "updated") {
            const byUpdated = compareNullableDesc(a.updatedAtMs, b.updatedAtMs);
            if (byUpdated !== 0)
                return byUpdated;
            const byPlayers = compareNullableDesc(a.players, b.players);
            return byPlayers !== 0 ? byPlayers : compareNames(a, b);
        }
        const byPlayers = compareNullableDesc(a.players, b.players);
        return byPlayers !== 0 ? byPlayers : compareNames(a, b);
    });
    return result;
}
export function buildConnectInfo(server) {
    const target = server.lobbyId || server.address;
    let url = server.connectUrl;
    if (!url && server.address) {
        if (server.gameId === "rust")
            url = `steam://rungameid/252490//+connect ${server.address}`;
        else if (server.gameId === "cs2" || server.gameId === "gmod")
            url = `steam://connect/${server.address}`;
    }
    if (!url && server.gameId === "sbox" && target)
        url = `steam://run/590830//+connect%20${encodeURIComponent(target)}/`;
    let copyText = "";
    let copyIsCommand = false;
    if (server.connectCommand) {
        copyText = server.connectCommand;
        copyIsCommand = true;
    }
    else if (server.gameId === "rust" && server.address) {
        copyText = `client.connect ${server.address}`;
        copyIsCommand = true;
    }
    else if ((server.gameId === "cs2" || server.gameId === "gmod") && server.address) {
        copyText = `connect ${server.address}`;
        copyIsCommand = true;
    }
    else if (server.gameId === "sbox" && target) {
        copyText = `connect ${target}`;
        copyIsCommand = true;
    }
    else {
        copyText = target;
    }
    const primaryLabel = url ? "Connect" : copyIsCommand ? "Copy connect" : "Copy address";
    return { url, copyText, primaryLabel };
}
export function formatUpdated(iso, nowMs = Date.now()) {
    const time = Date.parse(iso);
    if (Number.isNaN(time))
        return "";
    const minutes = Math.max(0, Math.floor((nowMs - time) / 60000));
    if (minutes < 1)
        return "Updated just now";
    if (minutes < 60)
        return `Updated ${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return `Updated ${hours}h ago`;
    return `Updated ${Math.floor(hours / 24)}d ago`;
}
async function fetchText(url) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok)
        throw new Error(`HTTP ${response.status}`);
    return response.text();
}
async function fetchServerListText() {
    const cacheBust = `?t=${Date.now()}`;
    try {
        return await fetchText(`${LIVE_STATUS_URL}${cacheBust}`);
    }
    catch {
        // GitHub Pages has no Worker status endpoint; use the status branch directly.
    }
    try {
        return await fetchText(`${SERVER_LIST_URL}${cacheBust}`);
    }
    catch (primaryError) {
        // The worker's status branch may not exist yet; fall back to the registry Gist.
        try {
            return await fetchText(`${SERVER_REGISTRY_URL}${cacheBust}`);
        }
        catch {
            throw primaryError;
        }
    }
}
function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className)
        element.className = className;
    if (text !== undefined)
        element.textContent = text;
    return element;
}
function makeIcon(className) {
    const icon = makeElement("i", className);
    icon.setAttribute("aria-hidden", "true");
    return icon;
}
async function copyToClipboard(text) {
    if (!text)
        return false;
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    }
    catch {
        // Fall back to the selection-based copy below.
    }
    try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const copied = typeof document.execCommand === "function" && document.execCommand("copy");
        area.remove();
        return copied;
    }
    catch {
        return false;
    }
}
function initServerBrowser() {
    const listEl = document.getElementById("server-list");
    if (!listEl)
        return;
    const messageEl = document.getElementById("servers-message");
    const messageIconEl = document.getElementById("servers-message-icon");
    const messageTextEl = document.getElementById("servers-message-text");
    const retryEl = document.getElementById("servers-retry");
    const toastEl = document.getElementById("servers-toast");
    if (!messageEl || !messageIconEl || !messageTextEl)
        return;
    let servers = [];
    let toastTimer;
    function setMessage(iconClass, text, showRetry) {
        if (iconClass === null) {
            messageEl.hidden = true;
            return;
        }
        messageEl.hidden = false;
        messageIconEl.className = iconClass;
        messageTextEl.textContent = text;
        if (retryEl) {
            retryEl.hidden = !showRetry;
            retryEl.disabled = false;
        }
    }
    function showToast(text) {
        if (!toastEl)
            return;
        toastEl.textContent = text;
        toastEl.classList.add("show");
        if (toastTimer !== undefined)
            window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 2200);
    }
    async function handleCopy(text) {
        const copied = await copyToClipboard(text);
        showToast(copied ? `Copied: ${text}` : `Copy failed. Copy this manually: ${text}`);
    }
    function makeCopyButton(label, value, iconOnly = false) {
        const button = makeElement("button", "server-btn server-btn-small");
        button.type = "button";
        button.title = `Copy: ${value}`;
        if (iconOnly) {
            button.classList.add("server-btn-icon");
            button.setAttribute("aria-label", `Copy: ${value}`);
            button.append(makeIcon("fa-solid fa-copy"));
        } else {
            button.append(makeIcon("fa-solid fa-copy"), document.createTextNode(` ${label}`));
        }
        button.addEventListener("click", () => { void handleCopy(value); });
        return button;
    }
    function renderServerRow(server) {
        const connect = buildConnectInfo(server);
        const row = makeElement("li", `server-row${server.status === "offline" ? " is-offline" : ""}`);

        const statusLabel = server.status === "online" ? "Online" : server.status === "offline" ? "Offline" : "Status not reported";
        const game = makeElement("div", "server-game-cell");
        game.title = server.gameLabel;
        const logoUrl = gameLogoUrl(server.gameId);
        const storeUrl = gameStoreUrl(server.gameId);
        const logo = makeElement(storeUrl ? "a" : "span", `server-game-logo server-game-logo--${server.gameId}`);
        if (storeUrl) {
            logo.href = storeUrl;
            logo.target = "_blank";
            logo.rel = "noopener noreferrer";
            logo.title = `Get ${server.gameLabel}`;
            logo.setAttribute("aria-label", `Get ${server.gameLabel}`);
        }
        if (logoUrl) {
            const image = document.createElement("img");
            image.className = "server-game-logo-img";
            image.src = logoUrl;
            image.alt = "";
            image.width = 44;
            image.height = 22;
            image.loading = "lazy";
            image.addEventListener("error", () => image.replaceWith(makeIcon(server.gameLogo)));
            logo.append(image);
        }
        else {
            logo.append(makeIcon(server.gameLogo));
        }
        game.append(logo, makeElement("span", "sr-only", server.gameLabel));
        row.append(game);

        const nameCell = makeElement("div", "server-name-cell");
        const dot = makeElement("span", `server-row-dot is-${server.status}`);
        dot.title = server.updatedAt ? `${statusLabel} · ${formatUpdated(server.updatedAt)}` : statusLabel;
        dot.append(makeElement("span", "sr-only", statusLabel));
        nameCell.append(dot);
        const nameNode = makeElement("span", "server-name-link", server.name);
        if (server.description)
            nameNode.title = server.description;
        nameCell.append(nameNode);
        row.append(nameCell);

        const players = makeElement("div", `server-players-cell${server.players !== null && server.maxPlayers !== null && server.players >= server.maxPlayers ? " is-full" : ""}`);
        if (server.players === null) {
            players.textContent = "—";
        }
        else {
            players.append(makeElement("strong", undefined, String(server.players)));
            if (server.maxPlayers !== null)
                players.append(makeElement("span", "server-players-max", ` / ${server.maxPlayers}`));
        }
        row.append(players);

        const mapCell = makeElement("div", "server-map-cell", server.map || "—");
        if (server.map) mapCell.title = server.map;
        row.append(mapCell);

        const addressText = server.address || (server.lobbyId ? `lobby ${server.lobbyId}` : "");
        const ipCell = makeElement(addressText ? "button" : "div", "server-ip-cell");
        if (addressText) {
            ipCell.type = "button";
            ipCell.title = `Copy IP: ${addressText}`;
            ipCell.setAttribute("aria-label", `Copy IP: ${addressText}`);
            ipCell.addEventListener("click", () => { void handleCopy(addressText); });
        }
        const address = makeElement("span", "server-address-cell", addressText || "—");
        if (addressText) address.title = addressText;
        ipCell.append(address);
        row.append(ipCell);

        const location = makeElement("div", "server-location-cell");
        const flagUrl = countryFlagUrl(server.countryCode);
        if (flagUrl) {
            const flag = document.createElement("img");
            flag.className = "server-flag";
            flag.src = flagUrl;
            flag.alt = "";
            flag.width = 18;
            flag.height = 12;
            flag.loading = "lazy";
            flag.title = server.countryName || server.countryCode;
            flag.addEventListener("error", () => flag.remove());
            location.append(flag);
        }
        location.append(makeElement("span", "server-location-name", server.countryName || server.countryCode || "—"));
        if (server.countryCode) location.title = `${server.countryName} (${server.countryCode})`;
        row.append(location);

        const updated = makeElement("div", "server-updated-cell", server.updatedAt
            ? formatUpdated(server.updatedAt).replace(/^Updated /, "")
            : "—");
        if (server.updatedAt) {
            const date = new Date(server.updatedAt);
            if (!Number.isNaN(date.getTime())) updated.title = date.toLocaleString();
        }
        row.append(updated);

        const actions = makeElement("div", "server-row-actions");
        if (connect.url) {
            const link = makeElement("a", "server-btn server-btn-primary server-btn-small");
            link.href = connect.url;
            link.title = connect.url.toLowerCase().startsWith("steam:") ? "Open in Steam" : "Open connect link";
            link.append(makeIcon("fa-solid fa-play"), document.createTextNode("Connect"));
            actions.append(link);
        }
        else if (connect.copyText) {
            const button = makeCopyButton(connect.primaryLabel, connect.copyText);
            button.classList.add("server-btn-primary");
            actions.append(button);
        }
        row.append(actions);
        return row;
    }
    function layoutServerNames() {
        const table = listEl.parentElement;
        if (!table) return;
        const rows = [...listEl.querySelectorAll(".server-row")];
        for (const link of listEl.querySelectorAll(".server-name-link"))
            link.style.fontSize = "";
        let maxNatural = 120;
        for (const row of rows) {
            const cell = row.querySelector(".server-name-cell");
            const link = row.querySelector(".server-name-link");
            if (!cell || !link) continue;
            const gap = parseFloat(window.getComputedStyle(cell).columnGap) || 0;
            let width = link.scrollWidth;
            let parts = 0;
            for (const child of cell.children) {
                if (child === link) continue;
                width += child.getBoundingClientRect().width;
                parts++;
            }
            if (parts > 0) width += gap * parts;
            maxNatural = Math.max(maxNatural, width);
        }
        const fixed = parseFloat(window.getComputedStyle(table).getPropertyValue("--layout-fixed")) || 874;
        const available = Math.max(114, table.clientWidth - fixed - 2);
        const width = computeNameColumnWidth(maxNatural, available);
        table.style.setProperty("--name-col", `${width}px`);
    }
    function fitServerNames() {
        for (const link of listEl.querySelectorAll(".server-name-link")) {
            let size = parseFloat(window.getComputedStyle(link).fontSize) || 12;
            while (link.scrollWidth > link.clientWidth + 0.5 && size > 6.5) {
                size = Math.max(6.5, size - 0.5);
                link.style.fontSize = `${size}px`;
            }
        }
    }
    function relayoutServerNames() {
        layoutServerNames();
        fitServerNames();
    }
    function render() {
        const visible = sortServers(servers, "players");
        const fragment = document.createDocumentFragment();
        for (const server of visible)
            fragment.append(renderServerRow(server));
        listEl.replaceChildren(fragment);
        relayoutServerNames();
        if (visible.length === 0) {
            setMessage("fa-solid fa-magnifying-glass", "No servers to show.", false);
        }
        else {
            setMessage(null, "", false);
        }
    }
    let lastLoadAt = 0;
    async function loadServers({ quiet = false } = {}) {
        lastLoadAt = Date.now();
        if (!quiet) {
            setMessage("fa-solid fa-spinner fa-spin", "Loading servers…", false);
            listEl.replaceChildren();
        }
        try {
            const text = await fetchServerListText();
            let data;
            try {
                data = JSON.parse(text);
            }
            catch {
                if (quiet) {
                    showToast("Could not refresh server status.");
                    return;
                }
                servers = [];
                setMessage("fa-solid fa-triangle-exclamation", "Servers are updating right now. Please check back in a few minutes.", true);
                return;
            }
            const parsed = parseServerList(data);
            if (quiet && (!parsed.found || parsed.servers.length === 0)) {
                showToast("Could not refresh server status.");
                return;
            }
            servers = parsed.servers;
            if (!parsed.found) {
                setMessage("fa-solid fa-triangle-exclamation", "Servers are updating right now. Please check back in a few minutes.", true);
                return;
            }
            if (servers.length === 0) {
                const textMessage = parsed.skipped > 0
                    ? "Some servers could not be loaded. Please check back soon."
                    : "No servers listed yet. Check back soon!";
                setMessage("fa-solid fa-server", textMessage, true);
                return;
            }
            render();
        }
        catch (error) {
            if (quiet) {
                showToast("Could not refresh server status.");
                return;
            }
            servers = [];
            setMessage("fa-solid fa-triangle-exclamation", "Could not load the server list. Please try again in a moment.", true);
        }
    }
    if (retryEl)
        retryEl.addEventListener("click", () => { void loadServers(); });
    let resizeFrame;
    window.addEventListener("resize", () => {
        window.cancelAnimationFrame(resizeFrame);
        resizeFrame = window.requestAnimationFrame(relayoutServerNames);
    });
    if (document.fonts && document.fonts.ready)
        document.fonts.ready.then(() => { if (servers.length) relayoutServerNames(); });
    window.addEventListener("load", () => { if (servers.length) relayoutServerNames(); });
    window.setInterval(() => {
        if (!document.hidden)
            void loadServers({ quiet: true });
    }, REFRESH_INTERVAL_MS);
    window.setInterval(() => {
        if (!document.hidden && servers.length > 0)
            render();
    }, CLOCK_INTERVAL_MS);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && Date.now() - lastLoadAt >= REFRESH_INTERVAL_MS)
            void loadServers({ quiet: true });
    });
    void loadServers();
}
function startEmbedHeightSync() {
    if (window.parent === window) return;
    const shell = document.querySelector(".servers-shell") || document.body;
    const send = () => {
        const height = Math.ceil(shell.getBoundingClientRect().height) + 2;
        window.parent.postMessage({ type: "fish-servers-height", height }, "*");
    };
    window.addEventListener("message", (event) => {
        if (event.data && event.data.type === "fish-servers-height-request") send();
    });
    if (typeof ResizeObserver !== "undefined") {
        new ResizeObserver(send).observe(shell);
    }
    window.addEventListener("resize", send, { passive: true });
    send();
}

if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
            initServerBrowser();
            startEmbedHeightSync();
        });
    }
    else {
        initServerBrowser();
        startEmbedHeightSync();
    }
}
