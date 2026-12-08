import { json, RequestError } from "./http.js";
import { animeSeasons, releaseWeekdays, steamCoverUrl, validateEntry } from "../public/entries.js";

const jikanApi = "https://api.jikan.moe/v4";
const tenraiApi = "https://api.tenrai.org/v1";

const timeout = () => AbortSignal.timeout(10000);

async function providerJson(url, label, { accessDeniedMessage, allowMissing, ...options } = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: timeout(), redirect: "error" });
  } catch {
    throw new RequestError(502, `${label} could not be reached. Try again in a moment.`);
  }
  if (allowMissing && response.status === 404) return null;
  if (response.status === 429) throw new RequestError(429, `${label} is rate limiting requests. Try again shortly.`);
  if (accessDeniedMessage && (response.status === 401 || response.status === 403)) {
    throw new RequestError(502, accessDeniedMessage);
  }
  if (!response.ok) throw new RequestError(502, `${label} could not complete this request.`);
  try {
    return await response.json();
  } catch {
    throw new RequestError(502, `${label} returned an unreadable response.`);
  }
}

export async function animeSearch(url) {
  const query = url.searchParams.get("q")?.trim() || "";
  if (query.length < 2 || query.length > 100 || /\p{Cc}/u.test(query)) {
    throw new RequestError(400, "Enter an anime title between 2 and 100 characters.");
  }
  const params = new URLSearchParams({ q: query, limit: "10", sfw: "true" });
  let catalog;
  try {
    catalog = await providerJson(`${jikanApi}/anime?${params}`, "Jikan");
    if (!Array.isArray(catalog?.data)) throw new RequestError(502, "Jikan returned an unreadable catalog.");
  } catch (error) {
    if (error.status !== 502) throw error;
    try {
      catalog = await providerJson(`${tenraiApi}/anime?${params}`, "Tenrai");
      if (!Array.isArray(catalog?.data)) throw error;
    } catch (fallback) {
      throw fallback.status === 429 ? fallback : error;
    }
  }

  const anime = [];
  for (const item of catalog.data) {
    if (!Number.isSafeInteger(item?.mal_id) || item.mal_id <= 0) continue;
    const title = [item.title_english, item.title].find((value) => typeof value === "string" && value.trim());
    const episodes = Number.isInteger(item?.episodes) && item.episodes > 0 && item.episodes <= 10000 ? item.episodes : null;
    const year = item.year ?? item.aired?.prop?.from?.year;
    const season = animeSeasons.find((name) => name.toLowerCase() === item.season) || "";
    const releaseWeekday = releaseWeekdays.find((name) => `${name}s` === item.broadcast?.day) || "";
    const names = (items) => Array.isArray(items)
      ? items.map((item) => item?.name).filter((name) => typeof name === "string" && name.trim()) : [];
    const cover = [item.images?.webp?.image_url, item.images?.jpg?.image_url]
      .find((value) => typeof value === "string"
        && /^https:\/\/cdn\.myanimelist\.net\/images\/anime\/[a-z0-9_/.-]+\.(?:jpg|jpeg|webp|png)$/i.test(value));
    const { entry } = validateEntry({
      category: "anime", status: "planned", watched: 0, total: episodes,
      title: title?.trim().slice(0, 100),
      season, year: Number.isInteger(year) && year >= 1900 && year <= 9999 ? year : null,
      studio: names(item.studios).join(", ").slice(0, 100),
      genres: names(item.genres).slice(0, 20).map((name) => name.trim().slice(0, 40)),
      airing: item.airing === true, releaseWeekday,
      external: { source: "mal", id: String(item.mal_id), cover },
    });
    if (entry) anime.push({ ...entry, format: typeof item.type === "string" ? item.type : "" });
  }
  return json({ anime });
}

export async function animeEpisode(id, episode) {
  const { data } = await providerJson(`${jikanApi}/anime/${id}/episodes/${episode}`, "Jikan", { allowMissing: true }) || {};
  const aired = Date.parse(data?.aired);
  return json({ available: Number.isFinite(aired) && aired <= Date.now() });
}

const steamApi = "https://api.steampowered.com";
const steamIdPattern = /^[1-9]\d{16}$/;
const steamAccessDenied = "Steam denied access. Check that STEAM_API_KEY is an active Steam Web API key.";
const steamPrivacyHelp = "Steam did not share this library. Verify the profile, then open Steam Profile → Edit Profile → Privacy Settings and set Game details to Public.";

function parseSteamAccount(value) {
  if (typeof value !== "string") return;
  const account = value.trim();
  if (steamIdPattern.test(account)) return { id: account };
  let url;
  try {
    url = new URL(/^(?:www\.)?steamcommunity\.com\//i.test(account) ? `https://${account}` : account);
  } catch {
    return;
  }
  if (!["https:", "http:"].includes(url.protocol) || !["steamcommunity.com", "www.steamcommunity.com"].includes(url.hostname)
    || url.username || url.password || url.port) return;
  const profile = /^\/profiles\/([1-9]\d{16})\/?$/.exec(url.pathname);
  if (profile) return { id: profile[1] };
  const vanity = /^\/id\/([a-z0-9_-]{1,64})\/?$/i.exec(url.pathname);
  if (vanity) return { vanity: vanity[1] };
}

async function resolveSteamAccount(env, account, defaultAccount) {
  const input = account?.trim() || defaultAccount;
  const parsed = parseSteamAccount(input);
  if (!parsed) throw new RequestError(400, "Enter a 17-digit SteamID64 or a Steam Community profile URL.");
  if (parsed.id) return parsed.id;
  const endpoint = new URL("/ISteamUser/ResolveVanityURL/v1/", steamApi);
  endpoint.search = new URLSearchParams({ key: env.STEAM_API_KEY, vanityurl: parsed.vanity });
  const { response } = await providerJson(endpoint, "Steam", { accessDeniedMessage: steamAccessDenied }) || {};
  if (response?.success !== 1 || typeof response.steamid !== "string" || !steamIdPattern.test(response.steamid)) {
    throw new RequestError(404, "Steam couldn’t find that profile URL. Check the URL or enter its SteamID64.");
  }
  return response.steamid;
}

export async function steamLibrary(env, account, defaultAccount) {
  if (!env.STEAM_API_KEY) throw new RequestError(503, "Set STEAM_API_KEY on the server to connect Steam.");
  const id = await resolveSteamAccount(env, account, defaultAccount);
  const endpoint = new URL("/IPlayerService/GetOwnedGames/v1/", steamApi);
  endpoint.search = new URLSearchParams({
    key: env.STEAM_API_KEY,
    input_json: `{"steamid":${id},"include_appinfo":true,"include_extended_appinfo":true,"include_played_free_games":true}`,
  });
  const { response } = await providerJson(endpoint, "Steam", {
    accessDeniedMessage: steamAccessDenied,
  }) || {};
  if (!Array.isArray(response?.games)) {
    if (response?.game_count === 0) return json({ games: [] });
    if (response && Object.keys(response).length === 0) throw new RequestError(422, steamPrivacyHelp);
    throw new RequestError(502, "Steam returned an unreadable library.");
  }
  const games = [];
  for (const game of response.games) {
    if (!game || !Number.isInteger(game.appid) || game.appid <= 0) continue;
    const played = game.playtime_forever;
    const refreshHours = Number.isFinite(played) && played >= 0;
    const appId = String(game.appid);
    const lastPlayed = game.rtime_last_played;
    const { entry } = validateEntry({
      category: "games", platform: "Steam", status: "backlog",
      title: typeof game.name === "string" && game.name.trim() ? game.name.trim().slice(0, 100) : `Steam App ${appId}`,
      hours: refreshHours ? Math.min(played / 60, 100000) : 0,
      lastPlayedAt: Number.isInteger(lastPlayed) && lastPlayed > 0 && lastPlayed <= 0xffffffff
        ? new Date(lastPlayed * 1000).toISOString() : undefined,
      external: { source: "steam", id: appId, cover: steamCoverUrl(appId, game.capsule_filename) },
    });
    if (entry) games.push({ ...entry, refreshHours });
  }
  if (response.games.length && !games.length) throw new RequestError(502, "Steam returned an unreadable library.");
  return json({ games });
}
