import { json, RequestError } from "./http.js";
import { validateEntry } from "../public/entries.js";

const timeout = () => AbortSignal.timeout(10000);

async function providerJson(url, label, { accessDeniedMessage, ...options } = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: timeout(), redirect: "error" });
  } catch {
    throw new RequestError(502, `${label} could not be reached. Try again in a moment.`);
  }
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
  if (query.length < 2 || query.length > 100) throw new RequestError(400, "Enter an anime title between 2 and 100 characters.");
  const endpoint = new URL("https://api.tenrai.org/v1/anime");
  endpoint.search = new URLSearchParams({ q: query, limit: "10", sfw: "true" });
  const { data } = await providerJson(endpoint, "Tenrai");
  if (!Array.isArray(data)) throw new RequestError(502, "Tenrai returned an unreadable catalog.");

  const anime = [];
  for (const item of data) {
    const episodes = Number.isInteger(item?.episodes) && item.episodes > 0 && item.episodes <= 10000 ? item.episodes : null;
    const { entry } = validateEntry({
      category: "anime", status: "planned", watched: 0, total: episodes,
      title: (item?.title_english || item?.title)?.slice(0, 100),
      external: { source: "mal", id: String(item?.mal_id), cover: item?.images?.webp?.image_url || item?.images?.jpg?.image_url },
    });
    if (entry) anime.push({ ...entry, year: item.year || item.aired?.prop?.from?.year, format: item.type });
  }
  return json({ anime });
}

export async function steamLibrary(env) {
  if (!env.STEAM_API_KEY || !/^\d{17}$/.test(env.STEAM_ID || "")) {
    throw new RequestError(503, "Set STEAM_API_KEY and STEAM_ID on the server to connect Steam.");
  }
  const endpoint = new URL("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/");
  endpoint.search = new URLSearchParams({
    key: env.STEAM_API_KEY,
    input_json: `{"steamid":${env.STEAM_ID},"include_appinfo":true,"include_played_free_games":true}`,
  });
  const { response } = await providerJson(endpoint, "Steam", {
    accessDeniedMessage: "Steam denied access. Check that STEAM_API_KEY is an active Steam Web API key and that Steam shares this account's Game Details.",
  });
  if (!Array.isArray(response?.games)) {
    if (response?.game_count === 0) return json({ games: [] });
    throw new RequestError(422, "Steam did not share this library. Check the Steam ID and Game Details privacy settings.");
  }
  const games = [];
  for (const game of response.games) {
    const played = game.playtime_forever;
    const refreshHours = Number.isFinite(played) && played >= 0;
    const { entry } = validateEntry({
      category: "games", platform: "Steam", status: "backlog", title: game.name?.slice(0, 100),
      hours: refreshHours ? Math.min(played / 60, 100000) : 0,
      external: { source: "steam", id: String(game.appid) },
    });
    if (entry) games.push({ ...entry, refreshHours });
  }
  return json({ games });
}
