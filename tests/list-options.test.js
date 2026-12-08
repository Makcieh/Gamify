import assert from "node:assert/strict";
import test from "node:test";
import { normalizeListOptions, sortAndFilterEntries } from "../public/list-options.js";
import { categoryPage } from "../public/views.js";

const games = Object.freeze([
  Object.freeze({ id: "z", title: "Zen", status: "playing", platform: "PS5", hours: 50 }),
  Object.freeze({ id: "b", title: "Bravo", status: "paused", platform: " PC ", hours: 5 }),
  Object.freeze({ id: "a", title: "Alpha", status: "backlog", platform: "pc", hours: 5 }),
  Object.freeze({ id: "c", title: "Clover", status: "completed", platform: "Switch", hours: 10 }),
  Object.freeze({ id: "u", title: "Uno", status: "backlog", platform: "PC", hours: 0 }),
  Object.freeze({ id: "x", title: "Unknown", status: "backlog", platform: "", hours: null }),
]);

function sort(saved, entries = games) {
  const options = normalizeListOptions("games", entries, saved);
  return sortAndFilterEntries("games", entries, options).map(({ id }) => id);
}

test("recently added preserves library order and reverses without changing entry data", () => {
  assert.deepEqual(sort(), ["z", "b", "a", "c", "u", "x"]);
  assert.deepEqual(sort({ sort: "added", direction: "asc" }), ["x", "u", "c", "a", "b", "z"]);
  assert.deepEqual(sort({ sort: "added", status: "backlog" }), ["a", "u", "x"]);
  assert.deepEqual(sort({}, []), []);
  assert.deepEqual(sort({}, [games[0]]), ["z"]);
});

test("name, status, platform and hours use stable title ties and keep missing values last", () => {
  assert.deepEqual(sort({ sort: "name" }), ["a", "b", "c", "x", "u", "z"]);
  assert.deepEqual(sort({ sort: "name", direction: "desc" }), ["z", "u", "x", "c", "b", "a"]);
  assert.deepEqual(sort({ sort: "status" }), ["a", "x", "u", "c", "b", "z"]);
  assert.deepEqual(sort({ sort: "platform", direction: "desc" }), ["c", "z", "a", "b", "u", "x"]);
  assert.deepEqual(sort({ sort: "platform", direction: "asc" }), ["a", "b", "u", "z", "c", "x"]);
  assert.deepEqual(sort({ sort: "hours" }), ["z", "c", "a", "b", "u", "x"]);
  assert.deepEqual(sort({ sort: "hours", direction: "asc" }), ["u", "a", "b", "c", "z", "x"]);
  const ties = [{ ...games[2], id: "first" }, { ...games[2], id: "second" }];
  assert.deepEqual(sort({ sort: "hours" }, ties), ["first", "second"]);
});

test("platform choices combine with OR, and hours and status combine with AND", () => {
  const filters = { platforms: ["pc", "ps5"], hours: "under-10" };
  assert.deepEqual(sort({ filters }), ["b", "a"]);
  assert.deepEqual(sort({ filters, status: "backlog" }), ["a"]);
  assert.deepEqual(sort({ filters, status: "completed" }), []);
  assert.deepEqual(sort({ filters: { hours: "unplayed" } }), ["u"]);
  assert.deepEqual(sort({ filters: { hours: "10-to-50" } }), ["c"]);
  assert.deepEqual(sort({ filters: { hours: "50-plus" } }), ["z"]);
});

test("invalid saved options fall back and obsolete platforms are discarded", () => {
  assert.deepEqual(normalizeListOptions("games", games, {
    sort: "old", direction: "asc", status: { toString: "invalid" },
    filters: { platforms: ["removed", "pc", "pc", false], hours: "invalid" },
  }), { sort: "added", direction: "desc", status: "all", filters: { platforms: ["pc"], hours: "" } });
  assert.deepEqual(normalizeListOptions("games", games, "corrupt"), normalizeListOptions("games", games));
});

test("the Game Library distinguishes an empty library from empty filter results", () => {
  const game = { ...games[0], category: "games" };
  const empty = categoryPage("games", [], "all");
  assert.match(empty, /0 of 0 entries/);
  assert.match(empty, /No games yet/);
  const filtered = categoryPage("games", [game], "all", { status: "backlog" });
  assert.match(filtered, /0 of 1 entry/);
  assert.match(filtered, /No entries match these filters/);
  assert.match(filtered, />Clear filters</);
  const unknown = categoryPage("games", [{ ...game, hours: "invalid" }], "all");
  assert.match(unknown, /Playtime unknown/);
});
