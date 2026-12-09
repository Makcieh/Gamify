import assert from "node:assert/strict";
import test from "node:test";
import { changeCollection } from "../public/game-collections.js";
import { searchGames } from "../public/game-catalog.js";
import { decodeCloudWorkspace, encodeChanges, workspaceChanges } from "../public/cloud-workspace.js";
import { categoryPage } from "../public/views.js";
import { validateBackup } from "../public/workspace-data.js";

test("manual collections overlap, preserve other lists, filter the library and reject stale edits", () => {
  const games = ["First", "Second"].map((title, i) => ({ id: "game-" + i, category: "games", status: "backlog", hours: i, title }));
  const workspace = { entries: games, savedLists: [{ id: "other", name: "Saved filters" }] };
  for (const name of ["Weekend", "Favorites"]) {
    workspace.savedLists = changeCollection(workspace, { id: name.toLowerCase(), previous: null, next: { name, gameIds: ["game-1"] } });
  }
  const weekend = workspace.savedLists[1];
  const html = categoryPage("games", games, {}, false, undefined, undefined, workspace.savedLists, weekend.id);
  assert.match(html, /data-id="game-1"/);
  assert.doesNotMatch(html, /data-id="game-0"/);
  workspace.savedLists = changeCollection(workspace, { id: weekend.id, previous: weekend, next: { name: "Co-op", gameIds: [] } });
  assert.throws(() => changeCollection(workspace, { id: weekend.id, previous: weekend, next: null }), /changed/);
  workspace.savedLists = changeCollection(workspace, { id: weekend.id, previous: workspace.savedLists[1], next: null });
  assert.deepEqual(workspace.savedLists.map(list => list.id), ["other", "favorites"]);
  assert.equal(workspace.entries.length, 2);
});

test("catalog identities and collection memberships round-trip through cloud storage and backup", async () => {
  const [game] = await searchGames("Zelda", async url => {
    assert.match(new URL(url).searchParams.get("gsrsearch"), /haswbstatement:P31=Q7889/);
    return Response.json({ query: { pages: [{ title: "Q17185964", index: 1, entityterms: { label: ["Breath of the Wild"] } }] } });
  });
  const snapshot = { version: 9, revision: 0, games: [], anime: [], projects: [], saved_lists: [] };
  const before = decodeCloudWorkspace(snapshot);
  const id = "wikidata-17185964";
  const workspace = { ...before.workspace, entries: [{ ...game, id }] };
  workspace.savedLists = changeCollection(workspace, { id: "favorites", previous: null, next: { name: "Favorites", gameIds: [id] } });
  for (const change of encodeChanges(before, workspaceChanges(before.workspace, workspace), () => crypto.randomUUID())) {
    snapshot[change.table].push({ ...change.row, id: change.id });
  }
  const stored = validateBackup(decodeCloudWorkspace(snapshot).workspace);
  assert.deepEqual(stored.entries[0].external, game.external);
  assert.deepEqual(stored.savedLists[0].gameIds, [id]);
  assert.deepEqual(await searchGames("unknown", async () => Response.json({ batchcomplete: true })), []);
  await assert.rejects(searchGames("Zelda", async () => Response.json({}, { status: 429 })), /unavailable/);
});
