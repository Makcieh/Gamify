import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { gameTrackingDefaults, steamCoverUrl } from "../public/entries.js";
import { applySteamSync, prepareSteamSync } from "../public/steam-sync.js";
import { migrateWorkspace, validateBackup } from "../public/workspace-data.js";
import worker from "../worker/index.js";
import { authEnv, mockWorkerAuth, signedHeaders } from "./worker-auth-fixture.js";

const account = "76561198000000001";
const lastPlayedAt = "2026-12-07T03:00:00.000Z";
const cover = steamCoverUrl("550", "library_600x900.jpg");
const imported = {
  category: "games", title: "Steam title", status: "backlog", platform: "Steam", hours: 32,
  lastPlayedAt, external: { source: "steam", id: "550", cover }, refreshHours: true,
};
const personal = {
  id: "steam-550", category: "games", title: "My renamed game", status: "playing", platform: "PC",
  hours: 12, notes: "Personal notes", tags: ["Co-op"], rating: 9, startDate: "2026-11-01",
  external: { source: "steam", id: "550" },
};

test("re-sync changes Steam fields, preserves personal edits, and repeats as unchanged", () => {
  const fresh = { ...imported, title: "New game", external: { source: "steam", id: "570" } };
  const plan = prepareSteamSync([imported, fresh, { ...fresh, external: { source: "steam", id: "000570" } }], [personal]);
  assert.equal(plan.added.length, 1);
  assert.equal(plan.updated.length, 1);
  const entries = applySteamSync([personal], plan);
  assert.equal(entries[0].id, "steam-570");
  assert.equal(entries[0].steamAppId, "570");
  assert.deepEqual(entries[1], { ...personal, steamAppId: "550", hours: 32, lastPlayedAt, external: { ...personal.external, cover } });
  const repeated = prepareSteamSync([imported, fresh], entries);
  assert.deepEqual(repeated, { added: [], updated: [], unchanged: 2 });
  assert.deepEqual(prepareSteamSync([{ ...imported, refreshHours: false, lastPlayedAt: undefined, external: personal.external }], entries),
    { added: [], updated: [], unchanged: 1 });
  const padded = { ...personal, id: "steam-000550", external: { source: "steam", id: "000550" } };
  const legacy = prepareSteamSync([imported], [padded]);
  assert.equal(legacy.added.length, 0);
  assert.equal(legacy.updated[0].id, padded.id);
  assert.equal(legacy.updated[0].external.id, "000550");
});

test("version 2 and 3 backups migrate game data and preserve Steam play and artwork metadata", () => {
  const workspace = { schemaVersion: 2, entries: [personal], savedLists: [] };
  assert.deepEqual(migrateWorkspace(workspace).entries, [{ ...gameTrackingDefaults, ...personal, steamAppId: "550" }]);
  const [saved] = prepareSteamSync([imported], [personal]).updated;
  const backup = validateBackup({ schemaVersion: 3, entries: [saved], savedLists: [] });
  assert.equal(backup.entries[0].steamAppId, "550");
  assert.equal(backup.entries[0].lastPlayedAt, lastPlayedAt);
  assert.equal(backup.entries[0].external.cover, cover);
  assert.equal(steamCoverUrl("550", "../header.jpg"), undefined);
});

function request(path, data, method = "POST", env = {}) {
  const origin = "http://localhost";
  return worker.fetch(new Request(origin + path, {
    method, headers: { ...signedHeaders, Origin: origin, "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  }), { ...authEnv, ...env });
}

test("Steam requests resolve profile URLs through the proxy without returning the key", async (t) => {
  const upstream = [];
  const privateLibrary = { response: {} };
  let owned = { response: { games: [{ appid: 550, name: "Game", playtime_forever: 120, rtime_last_played: Date.parse(lastPlayedAt) / 1000, capsule_filename: "library_600x900.jpg" }] } };
  mockWorkerAuth(t, async (url) => {
    upstream.push(url);
    if (url.pathname.includes("ResolveVanityURL")) return Response.json({ response: { success: 1, steamid: account } });
    return Response.json(owned);
  });
  const env = { STEAM_API_KEY: "test-key", STEAM_ID: account };
  const response = await request("/api/steam", { account: "https://steamcommunity.com/id/my-profile/" }, "POST", env);
  assert.equal(response.status, 200);
  assert.equal(upstream.length, 2);
  assert.equal(upstream[0].hostname, "api.steampowered.com");
  assert.equal(upstream[0].searchParams.get("vanityurl"), "my-profile");
  assert.match(upstream[1].searchParams.get("input_json"), new RegExp(account));
  const body = await response.json();
  assert.doesNotMatch(JSON.stringify(body), /test-key/);
  assert.equal(body.games[0].lastPlayedAt, lastPlayedAt);
  assert.equal(body.games[0].external.cover, cover);
  assert.equal(body.games[0].hours, 2);
  assert.equal((await request("/api/steam", { account: "https://steamcommunity.com.evil.example/id/foo" }, "POST", env)).status, 400);
  assert.equal(upstream.length, 2);
  assert.equal((await request("/api/steam", { account }, "POST", env)).status, 200);
  assert.equal((await request("/api/steam", { account: "https://steamcommunity.com/profiles/" + account }, "POST", env)).status, 200);
  owned = privateLibrary;
  const denied = await request("/api/steam", { account: "" }, "POST", env);
  assert.equal(denied.status, 422);
  assert.match((await denied.json()).error, /Privacy Settings.*Game details to Public/);
});

test("D1 upgrades Steam IDs and confirms one atomic re-sync for each preview revision", async (context) => {
  mockWorkerAuth(context);
  const runtime = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: "steam-sync-test", compatibilityDate: "2026-12-07", modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: "steam-sync-test" },
  }] }));
  try {
    const DB = await runtime.getD1Database("DB");
    async function applyMigration(file) {
      const sql = await readFile(new URL("../migrations/" + file, import.meta.url), "utf8");
      const statements = sql.match(/\s*(?:CREATE TRIGGER[\s\S]*?\bEND;|[^;]+;)/gi);
      await DB.batch(statements.map((statement) => DB.prepare(statement.trim())));
    }
    await applyMigration("0001_create_entries.sql");
    await applyMigration("0003_workspace.sql");
    const { id, ...data } = personal;
    await DB.prepare("INSERT INTO entries (id, data) VALUES (?, ?)").bind(id, JSON.stringify(data)).run();
    await applyMigration("0004_steam_metadata.sql");
    await applyMigration("0005_game_tracking.sql");
    await applyMigration("0006_anime_tracking.sql");
    await applyMigration("0007_project_tracking.sql");
    await applyMigration("0008_dashboard_activity.sql");
    assert.equal((await DB.prepare("SELECT json_extract(data, '$.steamAppId') AS appId FROM entries WHERE id = ?").bind(id).first()).appId, "550");
    const readWorkspace = async () => (await request("/api/entries", undefined, "GET", { DB })).json();
    const original = await readWorkspace();
    const save = () => request("/api/steam/sync", {
      revision: original.revision, games: [imported, { ...imported, external: { source: "steam", id: "570" } }],
    }, "POST", { DB });
    const responses = await Promise.all([save(), save()]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409]);
    const after = await readWorkspace();
    assert.equal(after.entries.length, 2);
    const refreshed = after.entries.find((entry) => entry.id === id);
    assert.deepEqual(refreshed, {
      ...gameTrackingDefaults, ...personal, steamAppId: "550", steamHoursTracked: true, hours: 32, lastPlayedAt,
      external: { ...personal.external, cover },
    });
    const edited = await request("/api/entries/" + id, {
      category: "games", title: personal.title, platform: personal.platform, status: personal.status, hours: 32, notes: "Edited",
    }, "PATCH", { DB });
    assert.equal(edited.status, 200);
    const editedGame = await edited.json();
    assert.equal(editedGame.steamAppId, "550");
    assert.equal(editedGame.lastPlayedAt, lastPlayedAt);
    assert.equal(editedGame.external.cover, cover);
    assert.equal(editedGame.rating, personal.rating);
    assert.equal(editedGame.startDate, personal.startDate);
    assert.equal(editedGame.activityAt, undefined);

    const tracked = await request("/api/entries/" + id, {
      ...editedGame, status: "replaying", rating: null, finishDate: "2026-12-01", replayCount: 2,
    }, "PATCH", { DB });
    const replaying = await tracked.json();
    assert.equal(tracked.status, 200);
    assert.equal(replaying.rating, null);
    assert.equal(replaying.finishDate, "2026-12-01");
    assert.equal(replaying.replayCount, 2);
    assert.ok(Number.isFinite(Date.parse(replaying.activityAt)));

    const start = () => request("/api/games/steam-570/start", { startDate: "2026-12-08" }, "POST", { DB });
    const attempts = await Promise.all([start(), start()]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
    const playing = await attempts.find(({ status }) => status === 200).json();
    assert.equal(playing.status, "playing");
    assert.equal(playing.startDate, "2026-12-08");
    assert.equal(playing.steamAppId, "570");
    assert.equal(playing.lastPlayedAt, lastPlayedAt);

    const synced = await request("/api/steam/sync", {
      revision: (await readWorkspace()).revision, timeZone: "Asia/Manila",
      games: [{ ...imported, hours: 34, lastPlayedAt: "2026-12-08T03:00:00.000Z" }],
    }, "POST", { DB });
    assert.equal(synced.status, 200);
    assert.deepEqual((await synced.json()).entries.find((game) => game.id === id).playSecondsByMonth, { "2026-12": 7200 });
    const saveHours = (hours, expectedHours) => request("/api/entries/" + id, {
      ...replaying, hours, expectedHours, playDate: "2026-12-08",
    }, "PATCH", { DB });
    assert.equal((await saveHours(35, 32)).status, 409);
    const manual = await saveHours(35, 34);
    assert.equal(manual.status, 200);
    const changed = await manual.json();
    assert.deepEqual(changed.playSecondsByMonth, { "2026-12": 10800 });
    assert.equal(changed.lastPlayedAt, "2026-12-08T03:00:00.000Z");
    assert.equal(changed.steamHoursTracked, undefined);
  } finally {
    await runtime.dispose();
  }
});
