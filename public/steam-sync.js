import { recordSteamHours } from "./activity-history.js";
import { steamAppId } from "./entries.js";
import { importedGames } from "./import-data.js";

export function prepareSteamSync(records, entries, historyMonths) {
  if (!Array.isArray(records)) throw new Error("Steam returned an invalid game list.");
  const current = new Map(entries.flatMap((entry) => {
    const id = steamAppId(entry);
    return id ? [[id, entry]] : [];
  }));
  const ids = new Set(entries.map(({ id }) => id));
  const added = [];
  const updated = [];
  let unchanged = 0;
  const games = new Map();
  for (const { entry, refreshHours } of records.length ? importedGames(records) : []) {
    if (entry.external.source !== "steam") throw new Error("A Steam game is missing its Steam App ID.");
    games.set(entry.steamAppId, { entry, refreshHours });
  }
  for (const [appId, { entry, refreshHours }] of games) {
    const previous = current.get(appId);
    const confirmedPlaytime = Boolean(refreshHours && entry.lastPlayedAt);
    if (!previous) {
      const id = "steam-" + appId;
      if (ids.has(id)) throw new Error("A saved entry already uses this Steam game’s ID.");
      const { steamHoursTracked, ...record } = entry;
      const game = { ...record, id, external: { ...record.external, id: appId }, playSecondsByMonth: {} };
      added.push(historyMonths && confirmedPlaytime ? recordSteamHours(undefined, game, true, historyMonths) : game);
      continue;
    }
    const next = { ...previous, steamAppId: appId };
    if (refreshHours) next.hours = entry.hours;
    if (entry.lastPlayedAt) next.lastPlayedAt = entry.lastPlayedAt;
    if (entry.external.cover && entry.external.cover !== previous.external?.cover) {
      next.external = { source: "steam", id: appId, ...previous.external, cover: entry.external.cover };
    }
    if (next.hours === previous.hours && next.lastPlayedAt === previous.lastPlayedAt
      && next.external === previous.external && next.steamAppId === previous.steamAppId) {
      unchanged++;
    } else {
      updated.push(historyMonths ? recordSteamHours(previous, next, confirmedPlaytime, historyMonths) : next);
    }
  }
  return { added, updated, unchanged };
}

export function applySteamSync(entries, { added, updated }) {
  const updates = new Map(updated.map((entry) => [entry.id, entry]));
  return [...added, ...entries.map((entry) => updates.get(entry.id) ?? entry)];
}
