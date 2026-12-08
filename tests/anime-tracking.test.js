import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { isStaleAnime, logAnimeEpisodes, plannedAnime, saveAnime } from "../public/anime-tracking.js";
import { animeTrackingDefaults } from "../public/entries.js";
import { normalizeListOptions, sortAndFilterEntries } from "../public/list-options.js";
import { applyMalImport, prepareMalImport } from "../public/mal-import.js";
import { schemaVersion, validateBackup } from "../public/workspace-data.js";
import worker from "../worker/index.js";
import { authEnv, mockWorkerAuth, signedHeaders } from "./worker-auth-fixture.js";

const show = {
  ...animeTrackingDefaults, id: "mal-5", category: "anime", title: "Personal title", notes: "Keep my review",
  tags: ["Weekend"], status: "planned", watched: 0, total: 2, external: { source: "mal", id: "5" },
};
const now = new Date(2026, 11, 8, 12);
const today = "2026-12-08";

test("logging and correcting episodes respects automatic status, dates, and bounds", () => {
  const first = logAnimeEpisodes(show, { step: 1 }, now, today);
  assert.equal(first.status, "watching");
  assert.equal(first.startDate, today);
  assert.equal(first.lastWatchedDate, today);
  const last = logAnimeEpisodes(first, { watched: 2 }, now, today);
  assert.equal(last.status, "completed");
  assert.equal(last.finishDate, today);
  const corrected = logAnimeEpisodes(last, { step: -1 }, now, today);
  assert.equal(corrected.status, "watching");
  assert.equal(corrected.finishDate, "");
  assert.equal(corrected.lastWatchedDate, today);
  assert.throws(() => logAnimeEpisodes(show, { watched: 3 }, now, today), /0 to 2/);
  assert.throws(() => logAnimeEpisodes(show, { step: -1 }, now, today), /0 to 2/);
  assert.equal(logAnimeEpisodes({ ...first, status: "rewatching", total: null }, { step: 1 }, now, today).status, "rewatching");
  const manual = saveAnime(null, { ...show, watched: 1, startDate: "2025-12-31", lastWatchedDate: "2026-01-01" }, now);
  assert.equal(manual.startDate, "2025-12-31");
  assert.equal(manual.lastWatchedDate, "2026-01-01");
  assert.equal(manual.status, "watching");
});

test("anime defaults, filters, picker and stale state handle incomplete records", () => {
  const legacy = { ...show, total: null };
  delete legacy.airing;
  const { entries } = validateBackup({ schemaVersion: 4, entries: [legacy], savedLists: [] });
  assert.equal(entries[0].total, null);
  assert.equal(entries[0].airing, false);
  const screened = [
    { ...show, rating: 7, updatedAt: now.toISOString(), genres: ["Fantasy", "Drama"], season: "Winter", year: 2025 },
    { ...show, id: "other", rating: 8, season: "Fall", year: 2024, total: null },
    { ...show, id: "third", status: "watching", tags: ["Weeknight"], genres: ["Fantasy"], season: "Spring", year: 2026 },
  ];
  const query = (saved) => sortAndFilterEntries("anime", screened, normalizeListOptions("anime", screened, saved), now).map(({ id }) => id);
  assert.deepEqual(query({ sort: "rating" }), ["other", "mal-5", "third"]);
  assert.deepEqual(query({ sort: "updated" }), ["mal-5", "other", "third"]);
  assert.deepEqual(query({ sort: "season" }), ["third", "mal-5", "other"]);
  assert.deepEqual(query({ sort: "genre", filters: { tags: ["weekend"], genres: ["fantasy"] } }), ["mal-5"]);
  assert.deepEqual(plannedAnime(screened, "short").map(({ id }) => id), ["mal-5"]);
  assert.equal(isStaleAnime({ ...show, status: "paused", lastWatchedDate: "2026-11-08" }, now), true);
  assert.equal(isStaleAnime({ ...show, status: "watching" }, now), false);
  assert.equal(isStaleAnime({ ...show, status: "watching", startDate: "2026-11-08", updatedAt: now.toISOString() }, now), false);
});

const imported = { id: "5", title: "Original title", status: "completed", watched: 1, total: 2, rating: 8 };

test("MAL import previews only progress and score changes for a matching ID", () => {
  const personal = { ...show, favorite: true, rating: 7, startDate: "2026-10-01" };
  const incoming = [imported, { ...imported, id: "9", rating: null }];
  const plan = prepareMalImport(incoming, [personal]);
  assert.deepEqual(applyMalImport([personal], plan)[1], { ...personal, watched: 1, rating: 8 });
  assert.equal(plan.added[0].id, "mal-9");
  assert.equal(prepareMalImport(incoming, applyMalImport([personal], plan)).unchanged, 2);
  const overflow = prepareMalImport([{ ...imported, watched: 5, total: 5, rating: null }], [personal]);
  assert.equal(overflow.conflicts, 1);
  assert.equal(overflow.unchanged, 1);
  assert.throws(() => prepareMalImport([imported, { ...imported, id: "0005" }], []), /duplicate/);
});

test("Jikan proxy maps metadata and handles rate limits and release dates", async (context) => {
  const calls = [];
  let code = 200;
  let fallback = false;
  mockWorkerAuth(context, async (target) => {
    const url = new URL(target);
    calls.push(url);
    if (code === 429) return new Response(null, { status: code });
    if (fallback && url.hostname === "api.jikan.moe") return new Response(null, { status: 503 });
    if (url.pathname.endsWith("/episodes/1")) return Response.json({ data: { aired: "2026-01-01T00:00:00+00:00" } });
    if (url.pathname.endsWith("/episodes/2")) return new Response(null, { status: 404 });
    return Response.json({ data: [{
      mal_id: 5, title: "Catalog title", episodes: 2, season: "winter", year: 2026, airing: true,
      broadcast: { day: "Mondays" }, genres: [null, { name: "Fantasy" }], studios: [{ name: "Example Studio" }],
      images: { jpg: { image_url: "https://cdn.myanimelist.net/images/anime/1/2.jpg" } },
    }] });
  });
  const request = (path) => worker.fetch(new Request("http://localhost/api/anime/" + path, { headers: signedHeaders }), authEnv);
  const { anime: [item] } = await (await request("search?q=example")).json();
  assert.equal(calls[0].hostname, "api.jikan.moe");
  assert.equal(item.season, "Winter");
  assert.equal(item.studio, "Example Studio");
  assert.deepEqual(item.genres, ["Fantasy"]);
  assert.equal(item.releaseWeekday, "Monday");
  assert.match(item.external.cover, /2.jpg$/);
  assert.deepEqual(await (await request("catalog/5/episodes/1")).json(), { available: true });
  assert.deepEqual(await (await request("catalog/5/episodes/2")).json(), { available: false });
  fallback = true;
  assert.equal((await request("search?q=example")).status, 200);
  assert.equal(calls.at(-1).hostname, "api.tenrai.org");
  code = 429;
  assert.equal((await request("search?q=example")).status, 429);
  assert.equal(calls.at(-1).hostname, "api.jikan.moe");
});

test("D1 migration and targeted episode and MAL writes preserve personal fields", async (context) => {
  mockWorkerAuth(context);
  const runtime = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: "anime-tracking-test", compatibilityDate: "2026-12-07", modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: "anime-tracking-test" },
  }] }));
  try {
    const DB = await runtime.getD1Database("DB");
    async function migrate(file) {
      const sql = await readFile(new URL("../migrations/" + file, import.meta.url), "utf8");
      await DB.batch(sql.match(/\s*(?:CREATE TRIGGER[\s\S]*?\bEND;|[^;]+;)/gi).map((statement) => DB.prepare(statement.trim())));
    }
    for (const file of ["0001_create_entries.sql", "0003_workspace.sql", "0004_steam_metadata.sql", "0005_game_tracking.sql"]) {
      await migrate(file);
    }
    await DB.prepare("INSERT INTO entries (id, data) VALUES (?, ?)")
      .bind("mal-5", JSON.stringify({ ...show, id: undefined, total: null, airing: undefined })).run();
    await migrate("0006_anime_tracking.sql");
    await migrate("0007_project_tracking.sql");
    await migrate("0008_dashboard_activity.sql");
    const row = await DB.prepare("SELECT data FROM entries WHERE id = 'mal-5'").first();
    assert.equal(JSON.parse(row.data).total, null);
    assert.equal(JSON.parse(row.data).airing, false);
    assert.deepEqual(JSON.parse(row.data).episodesByDate, {});
    const origin = "http://localhost";
    function request(path, body, method = body ? "POST" : "GET") {
      return worker.fetch(new Request(origin + path, {
        method, headers: { ...signedHeaders, Origin: origin, "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
      }), { ...authEnv, DB });
    }
    const progress = await request("/api/anime/mal-5/progress", { step: 1, today });
    assert.equal(progress.status, 200);
    const { id, ...started } = await progress.json();
    assert.equal(started.status, "watching");
    assert.equal(started.startDate, today);
    assert.equal(started.notes, show.notes);
    assert.deepEqual(started.episodesByDate, { [today]: 1 });
    const edited = await request("/api/entries/mal-5", { ...started, favorite: true, total: 2 }, "PATCH");
    assert.equal(edited.status, 200);
    const personal = await edited.json();
    assert.deepEqual(personal.episodesByDate, { [today]: 1 });
    const { revision, schemaVersion: version } = await (await request("/api/entries")).json();
    assert.equal(version, schemaVersion);
    const sync = () => request("/api/anime/import", { records: [{ ...imported, watched: 2 }, { ...imported, id: "9" }], revision });
    const responses = await Promise.all([sync(), sync()]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409]);
    const { entries } = await responses.find(({ ok }) => ok).json();
    assert.deepEqual(entries.find((entry) => entry.id === id), { ...personal, watched: 2, rating: 8 });
    assert.ok(entries.some((entry) => entry.id === "mal-9"));
  } finally {
    await runtime.dispose();
  }
});
