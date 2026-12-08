import { recordAnimeEpisodes } from "./activity-history.js";
import { animeTrackingDefaults, validDate, validateEntry } from "./entries.js";
import { localDate } from "./game-tracking.js";

export const staleAnimeDays = 30;

export function animeEpisodeLimit(entry) {
  return entry.total ?? 10000;
}

export function setAnimeEpisodes(entry, watched, today) {
  if (!Number.isInteger(watched) || watched < 0 || watched > animeEpisodeLimit(entry)) {
    throw new Error(`Enter an episode count from 0 to ${animeEpisodeLimit(entry)}.`);
  }
  if (entry.watched === watched) return entry;
  const next = { ...entry, watched };
  if (watched > entry.watched) {
    next.lastWatchedDate = today;
    if (next.status === "planned") {
      next.status = "watching";
      next.startDate ||= today;
    }
    if (watched === next.total) {
      next.status = "completed";
      next.finishDate = today;
    }
  } else if (entry.status === "completed" && entry.watched === entry.total) {
    next.status = "watching";
    next.finishDate = "";
  }
  return next;
}

export function saveAnime(previous, input, now, watchDate = localDate(now)) {
  const tracking = Object.fromEntries(Object.keys(animeTrackingDefaults)
    .filter((key) => key !== "episodesByDate" && Object.hasOwn(input, key)).map((key) => [key, input[key]]));
  const { entry, error } = validateEntry({
    ...animeTrackingDefaults, ...previous,
    category: input.category, title: input.title, status: input.status, notes: input.notes, tags: input.tags,
    watched: input.watched, total: input.total, ...tracking,
    external: previous ? previous.external : input.external,
    art: previous ? previous.art : input.art,
  });
  if (error) throw new Error(error);
  const watched = previous?.watched ?? 0;
  const next = setAnimeEpisodes({ ...entry, watched }, entry.watched, watchDate);
  for (const key of ["startDate", "finishDate", "lastWatchedDate"]) {
    if (entry[key] && entry[key] !== previous?.[key]) next[key] = entry[key];
  }
  if (!previous || Object.entries(next).some(([key, value]) => JSON.stringify(previous[key]) !== JSON.stringify(value))) {
    next.updatedAt = now.toISOString();
  }
  return recordAnimeEpisodes(previous, next, watchDate);
}

export function logAnimeEpisodes(entry, change, now, today) {
  const watched = change.watched ?? entry.watched + change.step;
  const next = setAnimeEpisodes(entry, watched, today);
  return next === entry ? entry : recordAnimeEpisodes(entry, { ...next, updatedAt: now.toISOString() }, today);
}

export function isStaleAnime(entry, now) {
  if (!["watching", "paused"].includes(entry.status)) return false;
  const updated = Date.parse(entry.updatedAt);
  const dates = [entry.startDate, entry.lastWatchedDate, Number.isFinite(updated) ? localDate(new Date(updated)) : ""];
  const known = dates.filter(validDate).map((date) => Date.parse(date));
  return known.length > 0 && Date.parse(localDate(now)) - Math.max(...known) >= staleAnimeDays * 86400000;
}

export function plannedAnime(entries, length) {
  return entries.filter((entry) => entry.category === "anime" && entry.status === "planned"
    && (!length || length === "short" && Number.isInteger(entry.total) && entry.total >= 1 && entry.total <= 12));
}
