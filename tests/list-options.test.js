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
  const empty = categoryPage("games", []);
  assert.match(empty, /0 of 0 entries/);
  assert.match(empty, /No games yet/);
  const filtered = categoryPage("games", [game], { status: "backlog" });
  assert.match(filtered, /0 of 1 entry/);
  assert.match(filtered, /No entries match these filters/);
  assert.match(filtered, />Clear filters</);
  const unknown = categoryPage("games", [{ ...game, hours: "invalid" }]);
  assert.match(unknown, /Playtime unknown/);
});

const shows = [
  { id: "ongoing", title: "Ongoing", status: "watching", watched: 5, total: null },
  { id: "done", title: "Done", status: "completed", watched: 27, total: 27 },
  { id: "short", title: "Short", status: "planned", watched: 0, total: 12 },
  { id: "medium", title: "Medium", status: "watching", watched: 6, total: 13 },
  { id: "marked", title: "Marked complete", status: "completed", watched: 8, total: null },
  { id: "invalid", title: "Invalid", status: "paused", watched: 9, total: 4 },
];

const projects = [
  { id: "sunday", title: "Sunday", status: "in_progress", dueDate: "2027-01-03", progress: 26 },
  { id: "today", title: "Today", status: "in_progress", dueDate: "2026-12-30", progress: 25 },
  { id: "tomorrow", title: "Tomorrow", status: "planned", dueDate: "2026-12-31", progress: 75 },
  { id: "past", title: "Past", status: "blocked", dueDate: "2026-12-29", progress: 76 },
  { id: "next", title: "Next", status: "completed", dueDate: "2027-01-04", progress: 100 },
  { id: "missing", title: "No date", status: "planned", dueDate: null, progress: 0 },
  { id: "invalid", title: "Invalid", status: "planned", dueDate: "2026-02-30", progress: "50" },
];

function sortedIds(category, rows, saved, now) {
  const options = normalizeListOptions(category, rows, saved);
  return sortAndFilterEntries(category, rows, options, now).map(({ id }) => id);
}

test("anime sorts by title, progress, episodes remaining, total and status", () => {
  const anime = (saved) => sortedIds("anime", shows, saved);
  assert.deepEqual(anime(), ["done", "invalid", "marked", "medium", "ongoing", "short"]);
  assert.deepEqual(anime({ sort: "progress" }), ["done", "medium", "short", "invalid", "marked", "ongoing"]);
  assert.deepEqual(anime({ sort: "progress", direction: "asc" }), ["short", "medium", "done", "invalid", "marked", "ongoing"]);
  assert.deepEqual(anime({ sort: "remaining" }), ["done", "medium", "short", "invalid", "marked", "ongoing"]);
  assert.deepEqual(anime({ sort: "total", direction: "desc" }), ["done", "medium", "short", "invalid", "marked", "ongoing"]);
  assert.deepEqual(anime({ sort: "status" }), ["done", "marked", "invalid", "short", "medium", "ongoing"]);
});

test("anime combines progress and length with status and supports unknown episode totals", () => {
  const anime = (filters, status) => sortedIds("anime", shows, { filters, status });
  assert.deepEqual(anime({ progress: "not-started", episodes: "short" }), ["short"]);
  assert.deepEqual(anime({ progress: "in-progress" }), ["medium", "ongoing"]);
  assert.deepEqual(anime({ progress: "in-progress", episodes: "medium" }, "watching"), ["medium"]);
  assert.deepEqual(anime({ progress: "finished" }, "completed"), ["done", "marked"]);
  assert.deepEqual(anime({ progress: "finished", episodes: "long" }, "completed"), ["done"]);
});

test("project due dates sort soonest by default and unknowns stay last", () => {
  const sorted = (saved) => sortedIds("projects", projects, saved);
  assert.deepEqual(sorted(), ["past", "today", "tomorrow", "sunday", "next", "invalid", "missing"]);
  assert.deepEqual(sorted({ sort: "due", direction: "desc" }), ["next", "sunday", "tomorrow", "today", "past", "invalid", "missing"]);
  assert.deepEqual(sorted({ sort: "progress" }), ["next", "past", "tomorrow", "sunday", "today", "missing", "invalid"]);
  assert.deepEqual(sorted({ sort: "title" }), ["invalid", "next", "missing", "past", "sunday", "today", "tomorrow"]);
  assert.deepEqual(sorted({ sort: "status" }), ["past", "next", "sunday", "today", "invalid", "missing", "tomorrow"]);
});

test("project date and progress filters respect calendar and range boundaries", () => {
  const now = new Date(2026, 11, 30, 23, 58);
  const filtered = (filters, status) => sortedIds("projects", projects, { filters, status }, now);
  assert.deepEqual(filtered({ due: "overdue" }), ["past"]);
  assert.deepEqual(filtered({ due: "week" }), ["today", "tomorrow", "sunday"]);
  assert.deepEqual(filtered({ due: "month" }), ["today", "tomorrow"]);
  assert.deepEqual(filtered({ due: "none" }), ["invalid", "missing"]);
  assert.deepEqual(filtered({ progress: "low" }), ["today", "missing"]);
  assert.deepEqual(filtered({ progress: "medium" }), ["tomorrow", "sunday"]);
  assert.deepEqual(filtered({ progress: "high" }), ["past", "next"]);
  assert.deepEqual(filtered({ due: "week", progress: "medium" }, "in_progress"), ["sunday"]);
  assert.deepEqual(sortedIds("projects", projects, { filters: { due: "week" } }, new Date(2027, 0, 3)), ["sunday"]);
});

test("invalid episode counts and dates render without invalid progress or date markup", () => {
  const anime = categoryPage("anime", [{ ...shows.at(-1), category: "anime" }]);
  assert.match(anime, /Progress unknown/);
  assert.doesNotMatch(anime, /<progress|data-action="advance"/);
  const project = categoryPage("projects", [{ ...projects.at(-1), category: "projects" }]);
  assert.match(project, /No due date/);
  assert.doesNotMatch(project, /<progress|<time/);
});
