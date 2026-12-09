import { saveAnime } from "../public/anime-tracking.js";
import { accountConfig, deleteAccount, isLegacyOwner, requireSession } from "./accounts.js";
import { externalEntryId, saveProject, validDate, validateEntry } from "../public/entries.js";
import { recordsGameActivity } from "../public/game-tracking.js";
import { importBatchSize, importedGames } from "../public/import-data.js";
import { editAnime, importMal, updateEpisodes } from "./anime.js";
import { animeEpisode, animeSearch, steamLibrary } from "./catalogs.js";
import { startGame, updateGame } from "./games.js";
import { json, readJson, RequestError } from "./http.js";
import { malCallbackToken, malRoute } from "./mal.js";
import { actOnProject, editProject } from "./projects.js";
import { syncSteam } from "./steam-sync.js";
import { importWorkspace, readWorkspace, restoreEntry, writeWorkspace } from "./workspace.js";
import { changeCollection } from "../public/game-collections.js";

async function entriesRoute(request, env, id) {
  if (request.method === "GET" && !id) {
    if (!env.DB) return json({ mode: "browser" });
    return json({ mode: "cloud", ...await readWorkspace(env.DB) });
  }
  if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");

  if (request.method === "DELETE" && id) {
    const row = await env.DB.prepare("DELETE FROM entries WHERE id = ? RETURNING data, created_at").bind(id).first();
    if (!row) throw new RequestError(404, "Entry not found.");
    return json({ entry: { ...JSON.parse(row.data), id }, createdAt: row.created_at });
  }
  const creating = request.method === "POST" && !id;
  const updating = request.method === "PATCH" && id;
  if (!creating && !updating) throw new RequestError(405, "This method is unavailable.");
  const input = await readJson(request, 65000);
  let { entry, error } = validateEntry(input);
  if (error) throw new RequestError(400, error);

  if (creating) {
    if (entry.category === "anime") entry = saveAnime(null, input, new Date(), validDate(input.watchDate) ? input.watchDate : undefined);
    if (entry.category === "games") {
      entry.playSecondsByMonth = {};
      delete entry.steamHoursTracked;
    }
    if (entry.category === "projects") {
      try {
        entry = saveProject(null, input, new Date());
      } catch (error) {
        throw new RequestError(400, error.message);
      }
    }
    const entryId = externalEntryId(entry.external) || crypto.randomUUID();
    if (!entry.activityAt && recordsGameActivity(null, entry)) entry.activityAt = new Date().toISOString();
    const { meta } = await env.DB.prepare("INSERT INTO entries (id, data) VALUES (?, ?) ON CONFLICT(id) DO NOTHING")
      .bind(entryId, JSON.stringify(entry)).run();
    if (!meta.changes) throw new RequestError(409, "This title is already in your library.");
    return json({ ...entry, id: entryId }, 201);
  }

  if (entry.category === "games") return await updateGame(env.DB, id, input, entry);
  if (entry.category === "anime") return await editAnime(env.DB, id, input);
  return await editProject(env.DB, id, input);
}

async function importRoute(request, env) {
  if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
  const { games } = await readJson(request, 200000) || {};
  if (!Array.isArray(games) || games.length === 0 || games.length > importBatchSize) {
    throw new RequestError(400, `Send between 1 and ${importBatchSize} games per import batch.`);
  }
  let parsed;
  try {
    parsed = importedGames(games);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  const insert = "INSERT INTO entries (id, data) VALUES (?, ?) ON CONFLICT(id)";
  const updateHours = `DO UPDATE SET data = json_set(json_remove(entries.data, '$.steamHoursTracked'),
    '$.hours', json_extract(excluded.data, '$.hours'))
    WHERE json_extract(entries.data, '$.hours') IS NOT json_extract(excluded.data, '$.hours')`;
  await env.DB.batch(parsed.map(({ entry, id, refreshHours }) => {
    const { steamHoursTracked, ...game } = entry;
    return env.DB.prepare(`${insert} ${refreshHours ? updateHours : "DO NOTHING"}`)
      .bind(id, JSON.stringify({ ...game, playSecondsByMonth: {} }));
  }));
  return json({ imported: parsed.length });
}

async function limitCatalog(binding, userId, service) {
  let result;
  try {
    result = await binding?.limit({ key: userId });
  } catch {
    throw new RequestError(503, `${service} is temporarily unavailable. Try again shortly.`);
  }
  if (!result) throw new RequestError(503, `${service} is temporarily unavailable. Try again shortly.`);
  if (result.success !== true) {
    throw new RequestError(429, `Too many ${service} requests. Try again in a minute.`, { "Retry-After": "60" });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { method } = request;
    if (method !== "GET" && request.headers.get("Origin") !== url.origin) {
      return json({ error: "Open Gamify to make changes." }, 403);
    }
    try {
      if (url.pathname === "/api/account/config" && method === "GET") return accountConfig(env);
      const session = await requireSession(request, env, malCallbackToken(request, url));
      if (url.pathname === "/api/account/delete" && method === "POST") return await deleteAccount(request, env, session);
      if (url.pathname === "/api/anime/search" && method === "GET") {
        await limitCatalog(env.JIKAN_LIMIT, session.userId, "anime catalog");
        return await animeSearch(url);
      }
      const catalogEpisode = /^\/api\/anime\/catalog\/([1-9]\d{0,9})\/episodes\/([1-9]\d{0,4})$/.exec(url.pathname);
      if (catalogEpisode && method === "GET") {
        if (Number(catalogEpisode[2]) > 10000) throw new RequestError(400, "The episode number is out of range.");
        await limitCatalog(env.JIKAN_LIMIT, session.userId, "anime catalog");
        return await animeEpisode(catalogEpisode[1], catalogEpisode[2]);
      }
      const owner = isLegacyOwner(env, session.userId);
      if (url.pathname === "/api/steam" && method === "POST") {
        const body = request.body || request.headers.has("Content-Type") ? await readJson(request, 1000) : {};
        if (!body || typeof body !== "object" || Array.isArray(body)
          || (body.account !== undefined && (typeof body.account !== "string" || body.account.length > 160))) {
          throw new RequestError(400, "Enter a 17-digit SteamID64 or a Steam Community profile URL.");
        }
        await limitCatalog(env.STEAM_LIMIT, session.userId, "Steam");
        return await steamLibrary(env, body.account, owner ? env.STEAM_ID : undefined);
      }
      if (env.DB && !owner) throw new RequestError(403, "This account does not have access to the original D1 workspace.");
      const entries = /^\/api\/entries(?:\/([a-z0-9-]{1,64}))?$/.exec(url.pathname);
      if (entries) return await entriesRoute(request, env, entries[1]);
      if (url.pathname === "/api/games/collections" && method === "POST") {
        if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
        const change = await readJson(request, 1000000);
        const workspace = await readWorkspace(env.DB);
        let lists;
        try { lists = changeCollection(workspace, change || {}); }
        catch (error) { throw new RequestError(400, error.message); }
        await writeWorkspace(env.DB, workspace.revision, [
          env.DB.prepare("UPDATE workspace SET saved_lists = ? WHERE id = 1").bind(JSON.stringify(lists)),
        ], "The workspace changed. Reopen the collection and try again.");
        return json(await readWorkspace(env.DB));
      }
      const project = /^\/api\/projects\/([a-z0-9-]{1,64})\/action$/.exec(url.pathname);
      if (project && method === "POST") {
        if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
        return await actOnProject(request, env.DB, project[1]);
      }
      const game = /^\/api\/games\/([a-z0-9-]{1,64})\/start$/.exec(url.pathname);
      if (game && method === "POST") {
        if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
        return await startGame(request, env.DB, game[1]);
      }
      const anime = /^\/api\/anime\/([a-z0-9-]{1,64})\/progress$/.exec(url.pathname);
      if (anime && method === "POST") {
        if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
        return await updateEpisodes(request, env.DB, anime[1]);
      }
      if (url.pathname === "/api/anime/import" && method === "POST") {
        if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
        return await importMal(request, env.DB);
      }
      if (url.pathname === "/api/steam/sync" && method === "POST") {
        if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
        return await syncSteam(request, env.DB);
      }
      if (url.pathname === "/api/import/games" && method === "POST") return await importRoute(request, env);
      if (method === "POST" && ["/api/workspace/import", "/api/workspace/restore"].includes(url.pathname)) {
        if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");
        return url.pathname.endsWith("/import") ? await importWorkspace(request, env.DB) : await restoreEntry(request, env.DB);
      }
      if (/^\/api\/mal(?:\/|$)/.test(url.pathname)) return await malRoute(request, url, env, session.token);
      return json({ error: "This endpoint does not exist." }, 404);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status, error.headers);
      console.error("Gamify Worker request failed.", error?.name);
      return json({ error: "Gamify could not complete this request. Try again in a moment." }, 500);
    }
  },
};
