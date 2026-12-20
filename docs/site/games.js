function game(id, label, kind, defaultPort, aliases, icon, steamAppId = null) {
    return { id, label, kind, defaultPort, aliases: [id, ...aliases], icon, steamAppId };
}

const GAMES = [
    game("rust", "RUST", "a2s", 28015, [], "fa-solid fa-gear", 252490),
    game("cs2", "CS2", "a2s", 27015, ["counter-strike 2", "counter strike 2", "counterstrike 2"], "fa-solid fa-crosshairs", 730),
    game("gmod", "GARRY'S MOD", "a2s", 27015, ["garry's mod", "garrys mod", "garry s mod", "garry's mod 13"], "fa-solid fa-wrench", 4000),
    game("tf2", "TEAM FORTRESS 2", "a2s", 27015, ["team fortress 2"], "fa-solid fa-bullseye", 440),
    game("l4d2", "LEFT 4 DEAD 2", "a2s", 27015, ["left 4 dead 2"], "fa-solid fa-skull-crossbones", 550),
    game("css", "COUNTER-STRIKE: SOURCE", "a2s", 27015, ["counter-strike: source", "counter strike source"], "fa-solid fa-shield-halved", 240),
    game("hl2dm", "HALF-LIFE 2 DEATHMATCH", "a2s", 27015, ["half-life 2 deathmatch"], "fa-solid fa-radiation", 320),
    game("minecraft", "MINECRAFT", "minecraft", 25565, ["minecraft java", "minecraft java edition", "minecraft: java edition", "minecraft: java", "mcje"], "fa-solid fa-cube"),
    game("sbox", "S&BOX", "manual", null, ["sbox", "s&box", "s & box", "s and box"], "fa-solid fa-box-open", 590830)
];

const ALIASES = new Map();
const ICONS = new Map();
const STEAM_APPS = new Map();
const STORE_URLS = new Map([
    ["minecraft", "https://www.minecraft.net/"]
]);
for (const entry of GAMES) {
    ICONS.set(entry.id, entry.icon);
    if (entry.steamAppId) STEAM_APPS.set(entry.id, entry.steamAppId);
    for (const alias of entry.aliases) ALIASES.set(alias, entry);
}

export function findGame(key) {
    return ALIASES.get(key) ?? null;
}

export function gameIcon(id) {
    return ICONS.get(id) ?? "fa-solid fa-gamepad";
}

export function gameLogoUrl(id) {
    const appId = STEAM_APPS.get(id);
    return appId ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/logo.png` : "";
}

export function gameStoreUrl(id) {
    if (STORE_URLS.has(id)) return STORE_URLS.get(id);
    const appId = STEAM_APPS.get(id);
    return appId ? `https://store.steampowered.com/app/${appId}/` : "";
}
