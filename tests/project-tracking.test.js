import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { saveProject, validateEntry } from "../public/entries.js";
import { normalizeListOptions, projectDueState, sortAndFilterEntries } from "../public/list-options.js";
import { isStaleProject, projectAction, projectProgress } from "../public/project-tracking.js";
import { schemaVersion, validateBackup } from "../public/workspace-data.js";
import worker from "../worker/index.js";
import { authEnv, mockWorkerAuth, signedHeaders } from "./worker-auth-fixture.js";

const now = new Date(2026, 11, 8, 12);
const legacy = {
  id: "portfolio", category: "projects", title: "Portfolio", status: "in_progress",
  progress: 65, dueDate: "", nextAction: "Review", notes: "Keep this", tags: ["Design"],
};
const tasks = [{ id: "a", title: "Design", done: false }, { id: "b", title: "Review", done: true }];

test("manual progress migrates and checklist edits record activity without inventing old dates", () => {
  const original = validateBackup({ schemaVersion: 5, entries: [legacy], savedLists: [] }).entries[0];
  assert.equal(projectProgress(original), 65);
  assert.equal(original.manualProgress, true);
  assert.equal(original.createdAt, undefined);
  const automatic = saveProject(original, { ...original, manualProgress: false, tasks }, now);
  assert.equal(projectProgress(automatic), 50);
  assert.equal(automatic.updatedAt, now.toISOString());
  assert.deepEqual(automatic.activity.map(({ text }) => text), ["Progress 65% → 50%", "Checklist updated"]);
  const reordered = saveProject(automatic, { ...automatic, tasks: tasks.toReversed() }, now);
  assert.deepEqual(reordered.tasks, tasks.toReversed());
  assert.ok(reordered.updatedAt > automatic.updatedAt);
  assert.equal(saveProject(reordered, reordered, now), reordered);
  assert.equal(projectProgress(saveProject(reordered, { ...reordered, progress: 80, manualProgress: true }, now)), 80);
  assert.match(validateEntry({ ...original, links: { repo: "javascript:alert(1)" } }).error, /HTTP or HTTPS/);
  assert.match(validateEntry({ ...original, tasks: [tasks[0], tasks[0]] }).error, /unique ID/);
});

test("moving, archiving, restoring and duplication keep project state consistent", () => {
  const project = saveProject(null, { ...legacy, manualProgress: false, tasks, priority: "high", links: { repo: "https://example.com/repo" } }, now);
  assert.equal(project.createdAt, now.toISOString());
  assert.throws(() => projectAction(project, { type: "move", from: "in_progress", status: "blocked", blocker: " " }, now), /blocking/);
  assert.throws(() => saveProject(project, { ...project, status: "blocked" }, now), /blocking/);
  const blocked = projectAction(project, { type: "move", from: "in_progress", status: "blocked", blocker: " Awaiting review " }, now);
  assert.equal(blocked.blocker, "Awaiting review");
  assert.match(blocked.activity[0].text, /Blocked/);
  assert.throws(() => projectAction(blocked, { type: "archive" }, now), /Complete/);
  const completed = projectAction(blocked, { type: "move", from: "blocked", status: "completed" }, now);
  assert.equal(completed.completedAt, completed.updatedAt);
  const archived = projectAction(completed, { type: "archive" }, now);
  assert.equal(archived.archived, true);
  assert.equal(archived.completedAt, completed.completedAt);
  const restored = projectAction(archived, { type: "restore" }, now);
  assert.equal(restored.archived, false);
  const copy = projectAction(archived, { type: "duplicate" }, now);
  assert.equal(copy.status, "planned");
  assert.equal(copy.title, "Portfolio (copy)");
  assert.equal(copy.archived, false);
  assert.equal(copy.completedAt, undefined);
  assert.equal(copy.blocker, "");
  assert.deepEqual(copy.links, archived.links);
  assert.deepEqual(copy.tags, archived.tags);
  assert.deepEqual(copy.tasks, tasks.map((task) => ({ ...task, done: false })));
  assert.equal(projectProgress(copy), 0);
});

test("project views combine archive, tag, priority, due date and last update filters", () => {
  const date = new Date(now.getTime() - 14 * 86400000).toISOString();
  const projects = [
    { ...legacy, priority: "high", dueDate: "2026-12-01", updatedAt: date },
    { ...legacy, id: "launch", title: "Launch", priority: "low", dueDate: "2026-12-12", tags: ["Release"], updatedAt: now.toISOString() },
    { ...legacy, id: "archived", title: "Archived project", priority: "medium", archived: true, status: "completed" },
  ];
  const query = (saved) => sortAndFilterEntries("projects", projects, normalizeListOptions("projects", projects, saved), now).map(({ id }) => id);
  assert.deepEqual(query({ sort: "priority" }), ["portfolio", "launch"]);
  assert.deepEqual(query({ sort: "updated" }), ["launch", "portfolio"]);
  assert.deepEqual(query({ filters: { tags: ["design"], priority: "high", due: "overdue", updated: "month" } }), ["portfolio"]);
  assert.deepEqual(query({ archived: true, sort: "tag" }), ["archived"]);
  assert.equal(normalizeListOptions("projects", projects, { view: "board" }).view, "board");
  assert.equal(normalizeListOptions("projects", projects, { view: "unknown" }).view, "list");
  assert.equal(projectDueState(projects[0], now), "overdue");
  assert.equal(projectDueState(projects[1], now), "week");
  assert.equal(projectDueState(projects[2], now), "none");
  assert.equal(isStaleProject(projects[0], now), true);
  assert.equal(isStaleProject(legacy, now), false);
});

test("D1 preserves legacy project progress and applies guarded project actions", async (context) => {
  mockWorkerAuth(context);
  const runtime = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: "project-tracking-test", compatibilityDate: "2026-12-07", modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: "project-tracking-test" },
  }] }));
  try {
    const DB = await runtime.getD1Database("DB");
    async function migrate(file) {
      const sql = await readFile(new URL("../migrations/" + file, import.meta.url), "utf8");
      await DB.batch(sql.match(/\s*(?:CREATE TRIGGER[\s\S]*?\bEND;|[^;]+;)/gi).map((statement) => DB.prepare(statement.trim())));
    }
    for (const file of [
      "0001_create_entries.sql", "0003_workspace.sql", "0004_steam_metadata.sql",
      "0005_game_tracking.sql", "0006_anime_tracking.sql",
    ]) await migrate(file);
    const { id, ...data } = legacy;
    await DB.prepare("INSERT INTO entries (id, data) VALUES (?, ?)").bind(id, JSON.stringify(data)).run();
    await migrate("0007_project_tracking.sql");
    const origin = "http://localhost";
    function request(path, body, method = body ? "POST" : "GET") {
      return worker.fetch(new Request(origin + path, {
        method, headers: { ...signedHeaders, Origin: origin, "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
      }), { ...authEnv, DB });
    }
    const entryPath = "/api/entries/" + id;
    const actionPath = "/api/projects/" + id + "/action";
    const start = await (await request("/api/entries")).json();
    assert.equal(start.schemaVersion, schemaVersion);
    assert.equal(projectProgress(start.entries[0]), 65);
    const edit = (body) => request(entryPath, body, "PATCH");
    const patched = await edit({ ...start.entries[0], manualProgress: false, tasks, expectedUpdatedAt: null });
    assert.equal(patched.status, 200);
    const edited = await patched.json();
    assert.equal(projectProgress(edited), 50);
    assert.equal((await edit({ ...edited, expectedUpdatedAt: null })).status, 409);
    assert.equal((await request(actionPath, { type: "move", from: "in_progress", status: "blocked" })).status, 400);
    const move = (status) => request(actionPath, { type: "move", from: "in_progress", status, blocker: "Review" });
    const moved = await Promise.all([move("blocked"), move("completed")]);
    assert.deepEqual(moved.map(({ status }) => status).sort(), [200, 409]);
    let latest = await moved.find(({ ok }) => ok).json();
    assert.deepEqual(latest.tasks, tasks);
    if (latest.status === "blocked") {
      latest = await (await request(actionPath, { type: "move", from: "blocked", status: "completed" })).json();
    }
    assert.ok(latest.completedAt);
    assert.equal((await (await request(actionPath, { type: "archive" })).json()).archived, true);
    const duplication = await request(actionPath, { type: "duplicate" });
    assert.equal(duplication.status, 201);
    assert.equal((await duplication.json()).status, "planned");
    assert.equal((await (await request(actionPath, { type: "restore" })).json()).archived, false);
  } finally {
    await runtime.dispose();
  }
});
