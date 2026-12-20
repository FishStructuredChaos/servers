import { parseServerList } from "../site/app.js";

const GIST_ID = "d1774ed0b3a864c0c99fd2c3524aa417";
const GIST_FILENAME = "fish-game-servers.json";
const API_BASE = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 15000;
const MANAGED_FIELDS = [
    "game", "name", "address", "host", "ip", "port", "query_port", "queryPort", "country", "country_code",
    "tags", "description", "lobby_id", "lobbyId", "players", "max_players", "maxPlayers", "map", "status",
    "query", "protocol", "connect_url", "connectUrl", "connect_command", "connectCommand"
];
const FORM_FIELDS = [
    "game", "name", "address", "query_port", "description", "lobby_id",
    "map", "query", "connect_url", "connect_command"
];

function clean(value) {
    return typeof value === "string" ? value.trim() : "";
}

function cleanAddress(value) {
    const text = clean(value);
    if (!text) return "";
    if (/\s/.test(text) || text.length > 128) return null;
    return text;
}

function parseNonNegativeInt(value, label, min = 0, max = 1000000) {
    const text = clean(value);
    if (!text) return { ok: true, value: null };
    if (!/^\d+$/.test(text)) return { ok: false, error: `${label} must be a whole number.` };
    const number = Number(text);
    if (number < min || number > max) return { ok: false, error: `${label} must be between ${min} and ${max}.` };
    return { ok: true, value: number };
}

export function parseRegistryContent(content) {
    if (typeof content !== "string") return { base: null, servers: [], invalidJson: true, shapeInvalid: false };
    let data;
    try {
        data = JSON.parse(content);
    } catch {
        return { base: null, servers: [], invalidJson: true, shapeInvalid: false };
    }
    if (Array.isArray(data)) return { base: null, servers: data.slice(), invalidJson: false, shapeInvalid: false };
    if (data && typeof data === "object" && Array.isArray(data.servers)) {
        const base = {};
        for (const [key, value] of Object.entries(data)) {
            if (key !== "servers") base[key] = value;
        }
        return { base, servers: data.servers.slice(), invalidJson: false, shapeInvalid: false };
    }
    return { base: null, servers: [], invalidJson: false, shapeInvalid: true };
}

export function buildRegistryContent(base, servers) {
    const documentData = base && typeof base === "object" && !Array.isArray(base) ? { ...base } : {};
    documentData.servers = servers;
    return `${JSON.stringify(documentData, null, 2)}\n`;
}

export function buildEntryFromForm(values, existing = null) {
    const game = clean(values.game);
    const name = clean(values.name);
    if (!game) return { ok: false, error: "Game is required." };
    if (name.length > 80) return { ok: false, error: "Server name must be 80 characters or fewer." };

    const address = cleanAddress(values.address);
    if (address === null) return { ok: false, error: "Address cannot contain spaces or be longer than 128 characters." };
    const lobbyId = clean(values.lobby_id);
    const connectUrl = clean(values.connect_url);
    const connectCommand = clean(values.connect_command);
    if (!address && !lobbyId && !connectUrl && !connectCommand) {
        return { ok: false, error: "Enter an address (ip:port or hostname), a S&box lobby ID, or a connect URL/command." };
    }
    if (lobbyId && !/^\d{1,24}$/.test(lobbyId)) return { ok: false, error: "S&box lobby ID must be numeric." };

    const queryPort = parseNonNegativeInt(values.query_port, "Query port", 1, 65535);
    if (!queryPort.ok) return queryPort;

    const query = clean(values.query);
    if (query && !["a2s", "minecraft", "manual"].includes(query)) return { ok: false, error: "Unknown scan method." };

    const entry = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...existing } : {};
    for (const key of MANAGED_FIELDS) delete entry[key];

    entry.game = game;
    if (name) entry.name = name;
    if (address) entry.address = address;
    if (queryPort.value !== null) entry.query_port = queryPort.value;
    if (lobbyId) entry.lobby_id = lobbyId;
    if (query) entry.query = query;

    const map = clean(values.map);
    if (map) entry.map = map.slice(0, 48);
    const description = clean(values.description);
    if (description) entry.description = description.slice(0, 200);
    if (connectUrl) entry.connect_url = connectUrl;
    if (connectCommand) entry.connect_command = connectCommand;

    const parsed = parseServerList({ servers: [entry] });
    if (parsed.servers.length !== 1) {
        return { ok: false, error: "That entry is not valid for the server browser. Check the game, address and settings." };
    }
    return { ok: true, entry };
}

export function entryToFormValues(entry) {
    const source = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    const aliases = {
        lobby_id: source.lobby_id ?? source.lobbyId,
        query_port: source.query_port ?? source.queryPort,
        connect_url: source.connect_url ?? source.connectUrl,
        connect_command: source.connect_command ?? source.connectCommand,
        query: source.query ?? source.protocol
    };
    const values = {};
    for (const id of FORM_FIELDS) {
        let value = source[id];
        if ((value === undefined || value === null) && Object.prototype.hasOwnProperty.call(aliases, id))
            value = aliases[id];
        values[id] = value === undefined || value === null ? "" : String(value);
    }
    if (!values.address && (source.host || source.ip)) {
        const host = String(source.host || source.ip);
        const port = source.port !== undefined && source.port !== null && source.port !== "" ? `:${source.port}` : "";
        values.address = `${host}${port}`;
    }
    if (!["", "a2s", "minecraft", "manual"].includes(values.query)) values.query = "";
    return values;
}

export function upsertServer(servers, entry, index = -1) {
    const next = servers.slice();
    if (Number.isInteger(index) && index >= 0 && index < next.length) next[index] = entry;
    else next.push(entry);
    return next;
}

export function removeServer(servers, index) {
    if (!Number.isInteger(index) || index < 0 || index >= servers.length) return servers.slice();
    const next = servers.slice();
    next.splice(index, 1);
    return next;
}

function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function entryAddress(entry) {
    if (typeof entry.address === "string" && entry.address.trim()) return entry.address.trim();
    const host = entry.host || entry.ip;
    if (typeof host === "string" && host.trim()) {
        const port = entry.port !== undefined && entry.port !== null && entry.port !== "" ? `:${entry.port}` : "";
        return `${host.trim()}${port}`;
    }
    if (entry.lobby_id || entry.lobbyId) return `lobby ${entry.lobby_id || entry.lobbyId}`;
    return "";
}

function isTimeout(error) {
    return Boolean(error) && (error.name === "TimeoutError" || error.name === "AbortError");
}

async function githubRequest(token, path, options = {}, fetchImpl = fetch) {
    if (!token) throw new Error("Paste a GitHub token first.");
    const { parseJson = true, ...fetchOptions } = options;
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(fetchOptions.headers || {})
    };
    let response;
    try {
        response = await fetchImpl(`${API_BASE}${path}`, {
            ...fetchOptions,
            headers,
            cache: "no-store",
            signal: fetchOptions.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (error) {
        if (isTimeout(error)) throw new Error("GitHub request timed out. Check your connection and try again.");
        throw error;
    }
    if (!response.ok) {
        if (response.status === 401) throw new Error("GitHub rejected the token (401). Check that it is valid and not expired.");
        if (response.status === 403) throw new Error("GitHub refused the request (403). Check that the token has Gists read/write permission and is not rate-limited.");
        if (response.status === 404) throw new Error("Gist not found (404), or the token cannot access Gists.");
        let detail = "";
        try {
            const body = await response.json();
            if (body && typeof body.message === "string") detail = `: ${body.message}`;
        } catch { /* ignore */ }
        throw new Error(`GitHub request failed (HTTP ${response.status})${detail}`);
    }
    return parseJson ? response.json() : null;
}

async function readGistFile(gist, fetchImpl = fetch) {
    const file = gist && gist.files ? gist.files[GIST_FILENAME] : null;
    if (!file || typeof file.content !== "string") throw new Error(`The Gist does not contain ${GIST_FILENAME}.`);
    if (file.truncated && typeof file.raw_url === "string") {
        let raw;
        try {
            raw = await fetchImpl(file.raw_url, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        } catch (error) {
            if (isTimeout(error)) throw new Error("GitHub request timed out. Check your connection and try again.");
            throw error;
        }
        if (!raw.ok) throw new Error("Could not read the full Gist file.");
        return raw.text();
    }
    return file.content;
}

export async function saveRegistry(nextServers, { token, expectedContent, base = null, fetchImpl = fetch } = {}) {
    const gist = await githubRequest(token, `/gists/${GIST_ID}`, {}, fetchImpl);
    const latest = await readGistFile(gist, fetchImpl);
    if (latest !== expectedContent) {
        throw new Error("The Gist changed since it was loaded. Reload the registry before saving.");
    }
    const content = buildRegistryContent(base, nextServers);
    await githubRequest(token, `/gists/${GIST_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: { [GIST_FILENAME]: { content } } }),
        parseJson: false
    }, fetchImpl);
    const verifyGist = await githubRequest(token, `/gists/${GIST_ID}`, {}, fetchImpl);
    const verified = await readGistFile(verifyGist, fetchImpl);
    if (verified !== content) throw new Error("The Gist changed while saving. Reload before retrying.");
    const saved = parseRegistryContent(content);
    return { content, base: saved.base, servers: saved.servers };
}

function initAdmin() {
    const app = document.getElementById("admin-app");
    if (!app) return;
    const tokenInput = document.getElementById("token");
    const loadBtn = document.getElementById("load-btn");
    const messageEl = document.getElementById("admin-message");
    const workspaceEl = document.getElementById("workspace");
    const warningEl = document.getElementById("registry-warning");
    const form = document.getElementById("server-form");
    const formHeading = document.getElementById("form-heading");
    const saveBtn = document.getElementById("save-btn");
    const cancelBtn = document.getElementById("cancel-edit-btn");
    const listEl = document.getElementById("server-admin-list");
    const emptyEl = document.getElementById("empty-list");
    const countEl = document.getElementById("server-count");
    if (!tokenInput || !loadBtn || !messageEl || !workspaceEl || !warningEl || !form || !formHeading || !saveBtn || !cancelBtn || !listEl || !emptyEl || !countEl) return;

    const state = { base: null, servers: [], loadedContent: "", editingIndex: -1, busy: false };

    function setMessage(text, kind = "info") {
        messageEl.textContent = text;
        messageEl.dataset.kind = kind;
        messageEl.hidden = !text;
    }

    function setBusy(busy) {
        state.busy = busy;
        loadBtn.disabled = busy;
        saveBtn.disabled = busy;
        if (!workspaceEl.hidden) renderList();
    }

    function field(id) {
        return form.elements.namedItem(id);
    }

    function readForm() {
        const values = {};
        for (const id of FORM_FIELDS) {
            const input = field(id);
            values[id] = input && typeof input.value === "string" ? input.value : "";
        }
        return values;
    }

    function resetForm() {
        form.reset();
        state.editingIndex = -1;
        formHeading.textContent = "Add a server";
        saveBtn.textContent = "Add server";
        cancelBtn.hidden = true;
    }

    function startEdit(index) {
        const entry = state.servers[index];
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
        state.editingIndex = index;
        const values = entryToFormValues(entry);
        for (const id of FORM_FIELDS) {
            const input = field(id);
            if (input) input.value = values[id];
        }
        formHeading.textContent = "Edit server";
        saveBtn.textContent = "Save changes";
        cancelBtn.hidden = false;
        form.scrollIntoView({ behavior: "smooth", block: "start" });
        field("name")?.focus({ preventScroll: true });
        setMessage("Editing an existing server. Click Save changes to write it to the Gist.", "info");
    }

    function renderList() {
        listEl.replaceChildren();
        countEl.textContent = String(state.servers.length);
        emptyEl.hidden = state.servers.length > 0;
        state.servers.forEach((server, index) => {
            const valid = server && typeof server === "object" && !Array.isArray(server);
            const name = valid
                ? (typeof server.name === "string" && server.name ? server.name : entryAddress(server) || (typeof server.game === "string" && server.game) || "(unnamed entry)")
                : "(invalid entry)";
            const item = makeElement("li", "admin-item");
            const main = makeElement("div", "admin-item-main");
            main.append(makeElement("div", "admin-item-name", name));
            const parts = [];
            if (valid) {
                if (typeof server.game === "string" && server.game) parts.push(server.game);
                const address = entryAddress(server);
                if (address) parts.push(address);
            }
            main.append(makeElement("div", "admin-item-meta", parts.join(" · ") || "No details"));
            const actions = makeElement("div", "admin-item-actions");
            const editBtn = makeElement("button", "admin-btn admin-btn-small", "Edit");
            editBtn.type = "button";
            editBtn.disabled = !valid || state.busy;
            editBtn.addEventListener("click", () => startEdit(index));
            const deleteBtn = makeElement("button", "admin-btn admin-btn-small admin-btn-danger", "Delete");
            deleteBtn.type = "button";
            deleteBtn.disabled = state.busy;
            deleteBtn.addEventListener("click", () => { void deleteServer(index); });
            actions.append(editBtn, deleteBtn);
            item.append(main, actions);
            listEl.append(item);
        });
    }

    async function loadRegistry() {
        if (state.busy) return;
        const token = tokenInput.value.trim();
        if (!token) {
            workspaceEl.hidden = true;
            setMessage("Paste a GitHub token first.", "error");
            tokenInput.focus();
            return;
        }
        setBusy(true);
        setMessage("Loading registry from GitHub…");
        try {
            const gist = await githubRequest(token, `/gists/${GIST_ID}`);
            const content = await readGistFile(gist);
            const parsed = parseRegistryContent(content);
            if (parsed.shapeInvalid) {
                workspaceEl.hidden = true;
                throw new Error('The Gist JSON is valid but not a { "servers": [...] } registry. Fix it on GitHub first.');
            }
            state.base = parsed.base;
            state.servers = parsed.servers;
            state.loadedContent = content;
            resetForm();
            warningEl.hidden = !parsed.invalidJson;
            warningEl.textContent = parsed.invalidJson
                ? "The Gist currently contains invalid JSON. Saving a server will replace it with a valid { \"servers\": [...] } registry."
                : "";
            workspaceEl.hidden = false;
            renderList();
            setMessage(`Loaded ${state.servers.length} server${state.servers.length === 1 ? "" : "s"} from the Gist.`, "ok");
        } catch (error) {
            workspaceEl.hidden = true;
            setMessage(error instanceof Error ? error.message : String(error), "error");
        } finally {
            setBusy(false);
        }
    }

    async function persistServers(nextServers, successMessage) {
        const saved = await saveRegistry(nextServers, {
            token: tokenInput.value.trim(),
            expectedContent: state.loadedContent,
            base: state.base
        });
        state.base = saved.base;
        state.servers = saved.servers;
        state.loadedContent = saved.content;
        warningEl.hidden = true;
        warningEl.textContent = "";
        renderList();
        setMessage(successMessage, "ok");
    }

    async function deleteServer(index) {
        if (state.busy) return;
        const entry = state.servers[index];
        const name = entry && typeof entry === "object" && typeof entry.name === "string" ? entry.name : "this server";
        if (!window.confirm(`Remove "${name}" from the registry Gist?`)) return;
        setBusy(true);
        setMessage(`Removing "${name}"…`);
        try {
            const nextServers = removeServer(state.servers, index);
            await persistServers(nextServers, `Removed "${name}" from the Gist. The live list updates within about 5 minutes.`);
            if (state.editingIndex === index) resetForm();
            else if (state.editingIndex > index) state.editingIndex -= 1;
        } catch (error) {
            setMessage(error instanceof Error ? error.message : String(error), "error");
        } finally {
            setBusy(false);
        }
    }

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (state.busy) return;
        const existing = state.editingIndex >= 0 ? state.servers[state.editingIndex] : null;
        const built = buildEntryFromForm(readForm(), existing);
        if (!built.ok) {
            setMessage(built.error, "error");
            return;
        }
        const editing = state.editingIndex >= 0;
        const nextServers = upsertServer(state.servers, built.entry, state.editingIndex);
        setBusy(true);
        setMessage("Saving to the GitHub Gist…");
        try {
            await persistServers(
                nextServers,
                `${editing ? "Saved changes to" : "Added"} "${built.entry.name}". Live status refreshes within about 5 minutes.`
            );
            resetForm();
            renderList();
        } catch (error) {
            setMessage(error instanceof Error ? error.message : String(error), "error");
        } finally {
            setBusy(false);
        }
    });

    cancelBtn.addEventListener("click", () => {
        resetForm();
        setMessage("Edit cancelled.", "info");
    });
    loadBtn.addEventListener("click", () => { void loadRegistry(); });
    tokenInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            void loadRegistry();
        }
    });

    setMessage("Paste a GitHub token above to load the registry. Nothing is loaded or changed until you do.", "info");
}

if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAdmin);
    else initAdmin();
}
