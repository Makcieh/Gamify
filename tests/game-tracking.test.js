import assert from "node:assert/strict";
import test from "node:test";
import { gameTrackingDefaults, validateEntry } from "../public/entries.js";
import { backlogGames, isStaleGame, localDate, recordsGameActivity, rollGame, staleGameDays } from "../public/game-tracking.js";
import { migrateWorkspace, validateBackup } from "../public/workspace-data.js";

const game = { category: "games", title: "A game", status: "backlog", platform: "PC", hours: 5 };

test("game tracking validates new statuses and fields and survives backup", () => {
  const tracking = { rating: 8, startDate: "2026-12-08", finishDate: "2026-12-01", replayCount: 2, activityAt: "2026-12-08T03:00:00.000Z" };
  const input = { ...game, ...tracking, status: "replaying" };
  const { entry } = validateEntry(input);
  assert.equal(entry.status, "replaying");
  for (const [field, value] of Object.entries(tracking)) assert.equal(entry[field], value);
  assert.equal(validateEntry({ ...game, status: "wishlist" }).entry.status, "wishlist");
  assert.match(validateEntry({ ...input, rating: 11 }).error, /rating/);
  assert.match(validateEntry({ ...input, finishDate: "2026-02-30" }).error, /dates/);
  assert.match(validateEntry({ ...input, replayCount: -1 }).error, /replays/);
  const backup = validateBackup({ schemaVersion: 4, entries: [{ ...entry, id: "a-game" }], savedLists: [] });
  assert.deepEqual(backup.entries, [{ ...entry, id: "a-game" }]);
  const migrated = migrateWorkspace({ schemaVersion: 3, entries: [{ ...game, id: "a-game" }], savedLists: [] });
  assert.deepEqual(migrated.entries, [{ ...gameTrackingDefaults, ...game, id: "a-game" }]);
});

test("backlog picks combine platform and tag and avoid a repeat when there is a choice", () => {
  const first = { ...game, id: "first", tags: ["Co-op"] };
  const second = { ...game, id: "second", tags: ["co-op"] };
  const consoleGame = { ...first, id: "console", platform: "Console" };
  const wishlist = { ...first, id: "wishlist", status: "wishlist" };
  const candidates = backlogGames([first, second, consoleGame, wishlist], { platform: "pc", tag: "co-op" });
  assert.deepEqual(candidates, [first, second]);
  assert.equal(rollGame(candidates, "first", () => 0), second);
  assert.equal(rollGame([first], "first", () => 0), first);
  assert.equal(rollGame([], undefined, () => 0), undefined);
});

test("inactivity uses the latest dated activity and applies above the threshold", () => {
  const now = new Date(2026, 11, 8, 14);
  const cutoff = new Date(2026, 11, 8 - staleGameDays);
  const earlier = new Date(2026, 11, 7 - staleGameDays);
  const inactive = { ...game, status: "playing", startDate: localDate(earlier) };
  assert.equal(isStaleGame(inactive, now), true);
  assert.equal(isStaleGame({ ...inactive, status: "paused" }, now), true);
  assert.equal(isStaleGame({ ...inactive, status: "replaying" }, now), false);
  assert.equal(isStaleGame({ ...inactive, startDate: localDate(cutoff) }, now), false);
  assert.equal(isStaleGame({ ...inactive, lastPlayedAt: cutoff.toISOString() }, now), false);
  assert.equal(isStaleGame({ ...inactive, activityAt: now.toISOString() }, now), false);
  assert.equal(isStaleGame({ ...inactive, startDate: "" }, now), false);
  assert.equal(recordsGameActivity(inactive, { ...inactive, notes: "Edited" }), false);
  assert.equal(recordsGameActivity(inactive, { ...inactive, hours: 7 }), true);
  assert.equal(recordsGameActivity(game, inactive), true);
});
