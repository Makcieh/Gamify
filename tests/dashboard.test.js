import assert from "node:assert/strict";
import test from "node:test";
import { recordGameHours, steamMonthFormatter } from "../public/activity-history.js";
import { logAnimeEpisodes, saveAnime } from "../public/anime-tracking.js";
import { dashboardData } from "../public/dashboard-data.js";
import { prepareSteamSync } from "../public/steam-sync.js";
import { dashboard } from "../public/views.js";
import { schemaVersion, validateBackup } from "../public/workspace-data.js";

const now = new Date(2027, 0, 6, 12);
const today = "2027-01-06";
const game = {
  id: "game", category: "games", title: "Game", status: "playing", platform: "PC", hours: 70,
  startDate: "2026-10-01", playSecondsByMonth: { "2026-07": 4000, "2026-12": 5400, "2027-01": 1800 },
};
const anime = {
  id: "anime", category: "anime", title: "Anime", status: "watching", watched: 6, total: 12, genres: ["Mystery", "Drama"],
  lastWatchedDate: "2026-11-20", episodesByDate: { "2027-01-03": 6, "2027-01-04": 2, "2027-01-07": 8 },
};
const project = { id: "project", category: "projects", title: "Project", status: "in_progress", dueDate: "2027-01-01", progress: 40 };

test("dashboard applies category statuses and merges attention reasons", () => {
  const entries = [
    game, anime, project,
    { ...game, id: "paused-game", status: "paused" },
    { ...anime, id: "planned-anime", status: "planned" },
    { ...project, id: "blocked", title: "Blocked", status: "blocked", dueDate: "2026-12-24" },
    { ...project, id: "archived", status: "completed", archived: true },
  ];
  const data = dashboardData(entries, now);
  assert.deepEqual(data.active.map(({ id }) => id), ["game", "anime", "project"]);
  assert.deepEqual(data.attention.map(({ entry }) => entry.id), ["blocked", "project", "anime", "game", "paused-game"]);
  assert.deepEqual(data.attention[0].reasons.map(({ tone }) => tone), ["overdue", "blocked"]);
  const html = dashboard(entries, now);
  assert.match(html, /Continue/);
  assert.match(html, /Needs attention/);
  assert.doesNotMatch(html, /data-id="archived"/);
});

test("dashboard stats use local weeks, month boundaries and recorded history only", () => {
  const entries = [
    game, anime,
    { ...game, id: "backlog", status: "backlog", playSecondsByMonth: {}, hours: 800 },
    { ...game, id: "wishlist", status: "wishlist", playSecondsByMonth: {} },
    { ...anime, id: "planned", status: "planned", genres: ["mystery"], episodesByDate: {} },
    { ...anime, id: "finished", status: "completed", genres: [], episodesByDate: {} },
    { ...project, id: "planned-project", status: "planned" },
    { ...project, id: "done", status: "completed", archived: true, completedAt: new Date(2027, 0, 1, 12).toISOString() },
    { ...project, id: "old", status: "completed", completedAt: new Date(2026, 11, 31, 12).toISOString() },
    { ...project, id: "legacy", status: "completed" },
  ];
  const data = dashboardData(entries, now);
  assert.deepEqual(data.backlog, { games: 1, anime: 1, projects: 1 });
  assert.equal(data.completed, 4);
  assert.equal(data.tracked, 9);
  assert.equal(data.episodesThisWeek, 2);
  assert.equal(dashboardData(entries, new Date(2027, 0, 3, 12)).episodesThisWeek, 6);
  assert.equal(data.completedProjectsThisMonth, 1);
  assert.deepEqual(data.monthlyPlaytime.map(({ key, hours }) => [key, hours]), [
    ["2026-08", 0], ["2026-09", 0], ["2026-10", 0], ["2026-11", 0], ["2026-12", 1.5], ["2027-01", 0.5],
  ]);
  assert.deepEqual(data.animeGenres, { tagged: 2, total: 3, genres: [{ label: "Mystery", count: 2 }, { label: "Drama", count: 1 }] });
  const empty = dashboard([], now);
  assert.match(empty, /All clear/);
  assert.match(empty, /No playtime logged/);
  assert.match(empty, /data-action="import-games"/);
});

test("editor activity counts positive changes, corrects the current bucket and keeps old totals separate", () => {
  const initial = recordGameHours(undefined, { ...game, playSecondsByMonth: {} }, today);
  assert.deepEqual(initial.playSecondsByMonth, {});
  const logged = recordGameHours(initial, { ...initial, hours: 71.25 }, today);
  assert.deepEqual(logged.playSecondsByMonth, { "2027-01": 4500 });
  const corrected = recordGameHours(logged, { ...logged, hours: 70.25 }, today);
  assert.deepEqual(corrected.playSecondsByMonth, { "2027-01": 900 });
  assert.deepEqual(recordGameHours(corrected, { ...corrected, hours: 1 }, "2027-02-01").playSecondsByMonth, { "2027-01": 900 });
  const watched = logAnimeEpisodes(anime, { step: 1 }, now, today);
  assert.equal(watched.episodesByDate[today], 1);
  assert.equal(logAnimeEpisodes(watched, { step: -1 }, now, today).episodesByDate[today], undefined);
  const edited = saveAnime(watched, { ...watched, watched: 8 }, now, today);
  assert.equal(edited.episodesByDate[today], 2);
  const rewatch = saveAnime(edited, { ...edited, status: "rewatching", watched: 0 }, now, today);
  assert.equal(rewatch.episodesByDate[today], 2);

  const legacy = validateBackup({ schemaVersion: 6, entries: [
    { ...game, playSecondsByMonth: undefined }, { ...anime, episodesByDate: undefined },
  ], savedLists: [] });
  assert.equal(legacy.schemaVersion, schemaVersion);
  assert.equal(legacy.entries[0].hours, 70);
  assert.deepEqual(legacy.entries[0].playSecondsByMonth, {});
  assert.deepEqual(legacy.entries[1].episodesByDate, {});
  const backup = (entry) => validateBackup({ schemaVersion, entries: [entry], savedLists: [] }).entries[0];
  assert.deepEqual(backup({ ...edited, id: anime.id }).episodesByDate, edited.episodesByDate);
  assert.throws(() => backup({ ...anime, episodesByDate: { "2027-02-30": 4 } }), /invalid episode history/);
  assert.throws(() => backup({ ...game, playSecondsByMonth: { "2027-01": -5 } }), /invalid monthly playtime history/);
});

test("Steam only credits confirmed increases between last-played dates in the same local month", () => {
  const months = steamMonthFormatter("Asia/Manila");
  const steam = {
    ...game, id: "steam-10", external: { id: "10", source: "steam" }, hours: 50, playSecondsByMonth: {},
    lastPlayedAt: "2026-12-31T17:00:00.000Z", refreshHours: true,
  };
  const baseline = prepareSteamSync([steam], [], months).added[0];
  assert.deepEqual(baseline.playSecondsByMonth, {});
  const newer = { ...steam, hours: 51, lastPlayedAt: "2027-01-01T02:00:00.000Z" };
  const synced = prepareSteamSync([newer], [baseline], months).updated[0];
  assert.deepEqual(synced.playSecondsByMonth, { "2027-01": 3600 });
  assert.equal(prepareSteamSync([newer], [synced], months).unchanged, 1);
  const later = { ...newer, hours: 59, lastPlayedAt: "2027-02-08T02:00:00.000Z" };
  assert.deepEqual(prepareSteamSync([later], [synced], months).updated[0].playSecondsByMonth, { "2027-01": 3600 });
  const manual = recordGameHours(synced, { ...synced, hours: 54 }, today);
  const untrustedDelta = prepareSteamSync([{ ...newer, hours: 56, lastPlayedAt: "2027-01-06T12:00:00.000Z" }], [manual], months).updated[0];
  assert.deepEqual(untrustedDelta.playSecondsByMonth, { "2027-01": 14400 });
});
