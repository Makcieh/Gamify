import assert from "node:assert/strict";
import test from "node:test";
import { createCloudWorkspace, removeCloudWorkspace } from "../public/cloud-repository.js";
import { decodeCloudWorkspace, encodeChanges, workspaceChanges } from "../public/cloud-workspace.js";
import { createBrowserWorkspace } from "../public/workspace-repository.js";
import { prepareBackupImport, validateBackup } from "../public/workspace-data.js";

const storageRow = {
  id: "row-a", legacy_id: "steam-570", steam_app_id: 570, title: "Example", status: "backlog", notes: "",
  tags: ["Co-op"], art: null, cover_url: null, platform: "Steam", hours: 1, rating: null, start_date: null, finish_date: null,
  replay_count: 0, activity_at: null, last_played_at: null, steam_hours_tracked: false, play_seconds_by_month: {},
  created_at: "2026-12-06T00:00:00+00:00", updated_at: "2026-12-06T00:00:01+00:00",
};
const response = () => ({ version: 9, revision: 0, games: [{ ...storageRow }], anime: [], projects: [], saved_lists: [] });

function deviceStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function fixture() {
  const storage = deviceStorage();
  const rpcCalls = [];
  const receipts = new Set();
  const issues = [];
  const server = response();
  let online = true;
  let loseReply = false;
  let nextId = 0;
  const uuid = () => `test-${++nextId}`;
  const client = {
    rpc(name, args) {
      return { abortSignal: async () => {
        rpcCalls.push({ name, args: structuredClone(args) });
        if (name === "gamify_read_workspace") return { data: structuredClone(server), status: 200 };
        if (!receipts.has(args.operation_id)) {
          for (const change of args.changes) {
            const existing = server[change.table].find((row) => row.id === change.id);
            if ((existing?.updated_at ?? null) !== change.expected_at) return { error: { code: "40001" }, status: 409 };
          }
          for (const change of args.changes) {
            const table = server[change.table];
            const index = table.findIndex((row) => row.id === change.id);
            if (!change.row) table.splice(index, 1);
            else {
              const row = { ...table[index], ...change.row, id: change.id, updated_at: uuid() };
              if (index >= 0) table[index] = row;
              else table.unshift(row);
            }
          }
          server.revision++;
          receipts.add(args.operation_id);
        }
        if (loseReply) {
          loseReply = false;
          return { error: { message: "Network unavailable" }, status: 0 };
        }
        return { data: structuredClone(server), status: 200 };
      } };
    },
  };
  return {
    storage, server, rpcCalls, receipts, issues, loseReply: () => { loseReply = true; },
    setOnline: (value) => { online = value; },
    open: (account = "user-a") => createCloudWorkspace({ client, account, project: "https://sample.example", uuid,
      storage, locks: null, online: () => online, onIssue: (issue) => issues.push(issue) }),
  };
}

async function updateTitle(repo, title) {
  return repo.transact((current) => ({ ...current, entries: [{ ...current.entries[0], title }] }));
}

test("device workspaces keep the demo separate from importable saved data", async () => {
  const repo = createBrowserWorkspace(deviceStorage(), null);
  assert.equal(repo.read(false), null);
  assert.ok(repo.read().entries.length);
  const saved = await repo.transact((workspace) => ({ ...workspace, entries: [] }));
  assert.equal(saved.revision, 1);
  assert.deepEqual(repo.read(false).entries, []);
});

test("cloud snapshot mapping preserves catalog IDs, project tasks, historical dates and list settings", () => {
  const data = response();
  data.games[0].legacy_id = "steam-000570";
  data.projects.push({
    id: "project-row", legacy_id: "my-project", title: "Working", notes: "", tags: [], status: "in_progress", art: null,
    due_date: "2026-12-10", progress: 40, manual_progress: false, next_action: "", priority: "high", blocker: "",
    links: { repo: "https://example.com" }, archived: false, tracked_created_at: "2026-12-01T12:00:00+00:00",
    tracked_activity_at: "2026-12-02T12:00:00+00:00", completed_at: null,
    tasks: [{ legacy_id: "child-1", title: "Task", done: true }],
    activity: [{ occurred_at: "2026-12-02T12:00:00+00:00", message: "Updated" }],
    created_at: "2026-12-07T01:00:00+00:00", updated_at: "2026-12-07T02:00:00+00:00",
  });
  data.saved_lists.push({ id: "list-row", legacy_id: "list-1", name: "Backlog", category: "games", sort_key: "title",
    filters: { platforms: ["Steam"] }, settings: { direction: "asc" }, updated_at: "2026-12-07T03:00:00+00:00" });
  const decoded = decodeCloudWorkspace(data);
  assert.equal(decoded.workspace.schemaVersion, 7);
  const [project, game] = decoded.workspace.entries;
  assert.equal(game.id, "steam-000570");
  assert.equal(game.steamAppId, "570");
  assert.deepEqual(project.tasks, [{ id: "child-1", title: "Task", done: true }]);
  assert.equal(project.activity[0].at, "2026-12-02T12:00:00.000Z");
  const changes = workspaceChanges(decoded.workspace, { ...decoded.workspace, entries: [{ ...project, title: "Working update" }, game] });
  const [wire] = encodeChanges(decoded, changes, () => "unused");
  assert.equal(wire.id, "project-row");
  assert.equal(wire.expected_at, "2026-12-07T02:00:00+00:00");
  assert.deepEqual(wire.tasks, [{ legacy_id: "child-1", title: "Task", done: true, position: 0 }]);
  assert.equal(decoded.workspace.savedLists[0].direction, "asc");
});

test("first-login merge matches provider identities even with padded legacy IDs", () => {
  const current = decodeCloudWorkspace(response()).workspace;
  const [game] = current.entries;
  const backup = { entries: [
    { ...game, id: "steam-000570", external: { source: "steam", id: "000570" } },
    { ...game, id: "steam-571", external: { source: "steam", id: "571" } },
    { ...game, id: "steam-000571", external: { source: "steam", id: "000571" } },
  ], savedLists: [] };
  const merged = prepareBackupImport(current, backup, "merge", true);
  assert.deepEqual(merged.entries.map(({ id }) => id), ["steam-571", "steam-570"]);
  assert.deepEqual(current.entries.map(({ id }) => id), ["steam-570"]);
});

test("offline edits persist across reloads, stay scoped by account and replay only once after a lost response", async () => {
  const f = fixture();
  const first = f.open();
  await first.sync(true);
  f.setOnline(false);
  await updateTitle(first, "Offline edit");
  assert.equal(first.read().entries[0].title, "Offline edit");
  assert.equal(f.server.games[0].title, "Example");
  first.stop();
  const other = f.open("user-b");
  other.begin();
  assert.equal(other.read(), null);
  other.stop();

  const second = f.open();
  second.begin();
  assert.equal(second.read().entries[0].title, "Offline edit");
  f.loseReply();
  f.setOnline(true);
  await second.sync();
  assert.equal(second.read().entries[0].title, "Offline edit");
  assert.ok(second.read().pendingSync);
  second.stop();

  const resumed = f.open();
  await resumed.sync(true);
  assert.equal(resumed.read().pendingSync, "");
  assert.equal(f.server.games[0].title, "Offline edit");
  assert.equal(f.server.revision, 1);
  const writes = f.rpcCalls.filter(({ name }) => name === "gamify_apply_workspace");
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0].args, writes[1].args);
  resumed.stop();
});

test("cross-device conflicts roll back the optimistic entry and retain the draft for explicit reapplication", async () => {
  const f = fixture();
  const repo = f.open();
  await repo.sync(true);
  f.setOnline(false);
  await updateTitle(repo, "This device");
  f.server.games[0].title = "Other device";
  f.server.games[0].updated_at = "other-version";
  f.setOnline(true);
  await repo.sync();
  assert.equal(repo.read().entries[0].title, "Other device");
  assert.match(f.issues[0], /rolled back/);
  const [retained] = JSON.parse(f.storage.getItem(repo.key)).retained;
  assert.equal(retained.changes[0].after.title, "This device");
  await repo.reapply(retained.id);
  await repo.sync();
  assert.equal(repo.read().entries[0].title, "This device");
  assert.deepEqual(JSON.parse(f.storage.getItem(repo.key)).retained, []);
  repo.stop();
});

test("account export reads the current cloud copy and includes drafts without uploading them", async () => {
  const f = fixture();
  const repo = f.open();
  await repo.sync(true);
  f.setOnline(false);
  await updateTitle(repo, "Pending edit");
  f.server.games[0].title = "Cloud edit";
  const cache = JSON.parse(f.storage.getItem(repo.key));
  cache.retained = [{ ...cache.pending[0], message: "Review conflict", request: { operation_id: "internal" } }];
  f.storage.setItem(repo.key, JSON.stringify(cache));

  const data = await repo.exportData();
  assert.equal(validateBackup(data.workspace).entries[0].title, "Cloud edit");
  assert.equal(data.pendingEdits[0].changes[0].after.title, "Pending edit");
  assert.equal(data.retainedEdits[0].message, "Review conflict");
  assert.equal(data.retainedEdits[0].request, undefined);
  assert.deepEqual(JSON.parse(f.storage.getItem(repo.key)), cache);
  assert.ok(f.rpcCalls.every(({ name, args }) => name === "gamify_read_workspace" && args.account_id === "user-a"));
  repo.stop();
});

test("account deletion clears only the selected cloud cache and its preferences", async () => {
  const f = fixture();
  const repo = f.open();
  const other = f.open("user-b");
  const guest = createBrowserWorkspace(f.storage, null);
  for (const key of [repo.key, repo.key + ":list-options", other.key, other.key + ":list-options", guest.key]) {
    f.storage.setItem(key, key);
  }
  await removeCloudWorkspace("https://sample.example", "user-a", f.storage, null);
  assert.equal(f.storage.getItem(repo.key), null);
  assert.equal(f.storage.getItem(repo.key + ":list-options"), null);
  for (const key of [other.key, other.key + ":list-options", guest.key]) {
    assert.equal(f.storage.getItem(key), key);
  }
});
