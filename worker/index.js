import { externalEntryId, validateEntry } from "../public/entries.js";
import { importBatchSize, importedGames } from "../public/import-data.js";
import { animeSearch, steamLibrary } from "./catalogs.js";
import { json, readJson, RequestError } from "./http.js";
import { malRoute } from "./mal.js";

async function entriesRoute(request, env, id) {
  if (request.method === "GET" && !id) {
    if (!env.DB) return json({ mode: "browser" });
    const { results } = await env.DB.prepare("SELECT id, data FROM entries ORDER BY created_at DESC, rowid DESC").all();
    const entries = results.map((row) => ({ ...JSON.parse(row.data), id: row.id }));
    return json({ mode: "cloud", entries });
  }
  if (!env.DB) throw new RequestError(503, "Cloud storage is unavailable.");

  if (request.method === "DELETE" && id) {
    const { meta } = await env.DB.prepare("DELETE FROM entries WHERE id = ?").bind(id).run();
    return meta.changes ? new Response(null, { status: 204 }) : json({ error: "Entry not found." }, 404);
  }
  const creating = request.method === "POST" && !id;
  const updating = request.method === "PATCH" && id;
  if (!creating && !updating) throw new RequestError(405, "This method is unavailable.");
  const { entry, error } = validateEntry(await readJson(request));
  if (error) throw new RequestError(400, error);

  if (creating) {
    const entryId = externalEntryId(entry.external) || crypto.randomUUID();
    const { meta } = await env.DB.prepare("INSERT INTO entries (id, data) VALUES (?, ?) ON CONFLICT(id) DO NOTHING")
      .bind(entryId, JSON.stringify(entry)).run();
    if (!meta.changes) throw new RequestError(409, "This title is already in your library.");
    return json({ ...entry, id: entryId }, 201);
  }

  const row = await env.DB.prepare(
    "UPDATE entries SET data = json_set(?, '$.external', json_extract(data, '$.external')) WHERE id = ? AND json_extract(data, '$.category') = ? RETURNING data",
  ).bind(JSON.stringify(entry), id, entry.category).first();
  if (!row) throw new RequestError(404, "Entry not found in this category.");
  return json({ ...JSON.parse(row.data), id });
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
  const updateHours = "DO UPDATE SET data = json_set(entries.data, '$.hours', json_extract(excluded.data, '$.hours'))";
  await env.DB.batch(parsed.map(({ entry, id, refreshHours }) =>
    env.DB.prepare(`${insert} ${refreshHours ? updateHours : "DO NOTHING"}`).bind(id, JSON.stringify(entry))
  ));
  return json({ imported: parsed.length });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { method } = request;
    if (method !== "GET" && request.headers.get("Origin") !== url.origin) {
      return json({ error: "Open Gamify to make changes." }, 403);
    }
    try {
      const entries = /^\/api\/entries(?:\/([a-z0-9-]{1,64}))?$/.exec(url.pathname);
      if (entries) return await entriesRoute(request, env, entries[1]);
      if (url.pathname === "/api/anime/search" && method === "GET") return await animeSearch(url);
      if (url.pathname === "/api/steam" && method === "POST") return await steamLibrary(env);
      if (url.pathname === "/api/import/games" && method === "POST") return await importRoute(request, env);
      if (/^\/api\/mal(?:\/|$)/.test(url.pathname)) return await malRoute(request, url, env);
      return json({ error: "This endpoint does not exist." }, 404);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: "Gamify could not complete this request. Try again in a moment." }, 500);
    }
  },
};
