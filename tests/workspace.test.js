import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { demoEntries } from "../public/demo.js";
import { animeTrackingDefaults, gameTrackingDefaults } from "../public/entries.js";
import { projectDefaults } from "../public/project-tracking.js";
import { migrateWorkspace, prepareBackupImport, schemaVersion, validateBackup } from "../public/workspace-data.js";
import worker from "../worker/index.js";
import { authEnv, mockWorkerAuth, signedHeaders } from "./worker-auth-fixture.js";

const [game, , , anime, , project] = demoEntries;
const migratedGame = { ...gameTrackingDefaults, ...game };
const migratedAnime = { ...animeTrackingDefaults, ...anime };
const migratedProject = { ...projectDefaults, ...project };
const savedList = { id: "short-backlog", name: "Short backlog", filters: { status: "backlog" }, sort: "title" };

test("legacy migration retains entries, artwork, progress and notes", () => {
  const legacy = [game, anime, project];
  const workspace = migrateWorkspace(legacy);
  assert.equal(workspace.schemaVersion, schemaVersion);
  assert.deepEqual(workspace.entries, [migratedGame, migratedAnime, migratedProject].map((entry) => ({ ...entry, tags: [] })));
  assert.deepEqual(workspace.savedLists, []);
  assert.deepEqual(migrateWorkspace(workspace), workspace);
  assert.throws(() => migrateWorkspace({ ...workspace, schemaVersion: schemaVersion + 1 }), /unsupported/);
});

test("validated backups retain artwork, tags and lists and reject duplicate IDs", () => {
  const backup = {
    schemaVersion,
    entries: [{ ...game, tags: ["  Co-op ", "co-op", "Weekend   picks"] }, anime],
    savedLists: [savedList],
  };
  const parsed = validateBackup(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(parsed.entries[0], { ...migratedGame, tags: ["Co-op", "Weekend picks"] });
  assert.deepEqual(parsed.savedLists, [savedList]);
  assert.throws(() => validateBackup({ ...backup, entries: [game, game] }), /Duplicate entry ID/);
  assert.throws(() => validateBackup({ ...backup, entries: [{ ...game, tags: [42] }] }), /Tags must be text/);
  assert.throws(() => validateBackup({ ...backup, savedLists: [savedList, savedList] }), /Saved list 2/);
  assert.throws(() => validateBackup([{ ...game, id: "steam-1", external: { source: "steam", id: "2" } }]), /catalog ID/);
});

test("merge keeps existing entries and lists when IDs match", () => {
  const current = { ...migrateWorkspace([game]), savedLists: [savedList] };
  const backup = validateBackup({
    schemaVersion, entries: [{ ...game, hours: 100 }, anime],
    savedLists: [{ ...savedList, name: "Other name" }, { ...savedList, id: "second-list" }],
  });
  const merged = prepareBackupImport(current, backup, "merge");
  assert.deepEqual(merged.entries, [{ ...migratedAnime, tags: [] }, { ...migratedGame, tags: [] }]);
  assert.deepEqual(merged.savedLists, [savedList, { ...savedList, id: "second-list" }]);
  assert.deepEqual(prepareBackupImport(current, backup, "replace"), backup);
});

test("D1 migrates existing data, restores deletions and guards backup replacement by revision", async (context) => {
  mockWorkerAuth(context);
  const runtime = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: "workspace-test", compatibilityDate: "2026-12-07", modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: "workspace-test" },
  }] }));
  try {
    const DB = await runtime.getD1Database("DB");
    async function applyMigration(file) {
      const sql = await readFile(new URL("../migrations/" + file, import.meta.url), "utf8");
      const statements = sql.match(/\s*(?:CREATE TRIGGER[\s\S]*?\bEND;|[^;]+;)/gi);
      await DB.batch(statements.map((statement) => DB.prepare(statement.trim())));
    }
    await applyMigration("0001_create_entries.sql");
    const { id, ...data } = game;
    await DB.prepare("INSERT INTO entries (id, data) VALUES (?, ?)").bind(id, JSON.stringify(data)).run();
    await applyMigration("0003_workspace.sql");

    const origin = "http://localhost";
    function request(path, method = "GET", data) {
      return worker.fetch(new Request(origin + path, {
        method, headers: { ...signedHeaders, Origin: origin, "Content-Type": "application/json" },
        body: data === undefined ? undefined : JSON.stringify(data),
      }), { ...authEnv, DB });
    }
    const workspace = async () => (await request("/api/entries")).json();
    const initial = await workspace();
    assert.equal(initial.schemaVersion, schemaVersion);
    assert.deepEqual(initial.entries, [{ ...migratedGame, tags: [] }]);

    const deleteResponse = await request("/api/entries/" + id, "DELETE");
    assert.equal(deleteResponse.status, 200);
    const deleted = await deleteResponse.json();
    assert.deepEqual((await workspace()).entries, []);
    const restore = await request("/api/workspace/restore", "POST", deleted);
    assert.equal(restore.status, 201);
    assert.deepEqual((await workspace()).entries, initial.entries);
    assert.equal((await request("/api/workspace/restore", "POST", deleted)).status, 409);

    const backup = { schemaVersion, entries: [anime, { ...project, tags: ["Active"] }], savedLists: [savedList] };
    const replace = (revision) => request("/api/workspace/import", "POST", { backup, revision, mode: "replace" });
    assert.equal((await replace(initial.revision)).status, 409);
    assert.deepEqual((await workspace()).entries, initial.entries);

    const current = await workspace();
    const concurrent = await Promise.all([replace(current.revision), replace(current.revision)]);
    assert.deepEqual(concurrent.map(({ status }) => status).sort(), [200, 409]);
    const imported = await workspace();
    assert.deepEqual(imported.entries, validateBackup(backup).entries);
    assert.deepEqual(imported.savedLists, [savedList]);

    const merge = await request("/api/workspace/import", "POST", {
      backup: { schemaVersion, entries: [{ ...project, tags: ["Old"] }, game], savedLists: [] },
      revision: imported.revision, mode: "merge",
    });
    assert.equal(merge.status, 200);
    const merged = await workspace();
    assert.deepEqual(merged.entries.find((entry) => entry.id === project.id).tags, ["Active"]);
    assert.equal(merged.entries.length, 3);
    assert.deepEqual(merged.savedLists, [savedList]);
  } finally {
    await runtime.dispose();
  }
});
