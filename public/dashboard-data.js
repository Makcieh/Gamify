import { isStaleAnime, staleAnimeDays } from "./anime-tracking.js";
import { sections, tagKey } from "./entries.js";
import { isStaleGame, localDate, staleGameDays } from "./game-tracking.js";
import { projectDueDate } from "./list-options.js";

const activeStatuses = { games: "playing", anime: "watching", projects: "in_progress" };
const backlogStatuses = { games: "backlog", anime: "planned", projects: "planned" };
const dayMilliseconds = 86400000;
const alphabetical = new Intl.Collator(undefined, { sensitivity: "base" });

function compareTitle(left, right) {
  return alphabetical.compare(left.title, right.title);
}

function attentionFor(entry, now, today) {
  if (entry.category === "projects") {
    if (entry.archived || entry.status === "completed") return [];
    const due = projectDueDate(entry);
    return [
      ...(due && due < today ? [{ label: "Overdue", tone: "overdue", date: due }] : []),
      ...(entry.status === "blocked" ? [{ label: "Blocked", tone: "blocked" }] : []),
    ];
  }
  if (entry.category === "games" && isStaleGame(entry, now)) return [{ label: `Inactive ${staleGameDays}+ days`, tone: "inactive" }];
  if (entry.category === "anime" && isStaleAnime(entry, now)) return [{ label: `Inactive ${staleAnimeDays}+ days`, tone: "inactive" }];
  return [];
}

function monthlyPlaytime(games, now) {
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1, 12);
    const key = localDate(date).slice(0, 7);
    const seconds = games.reduce((total, game) => total + (game.playSecondsByMonth?.[key] ?? 0), 0);
    return { key, date, hours: seconds / 3600 };
  });
}

function weeklyEpisodes(anime, today) {
  const end = Date.parse(today);
  const weekDay = new Date(end).getUTCDay();
  const start = end - (weekDay + 6) % 7 * dayMilliseconds;
  let count = 0;
  for (let day = start; day <= end; day += dayMilliseconds) {
    const key = new Date(day).toISOString().slice(0, 10);
    for (const show of anime) count += show.episodesByDate?.[key] ?? 0;
  }
  return count;
}

function animeGenres(anime) {
  const genres = new Map();
  let tagged = 0;
  for (const { genres: labels = [] } of anime) {
    const seen = new Set();
    for (const label of labels) {
      const key = tagKey(label);
      if (seen.has(key)) continue;
      seen.add(key);
      const genre = genres.get(key) ?? { label, count: 0 };
      genre.count++;
      genres.set(key, genre);
    }
    if (seen.size) tagged++;
  }
  return {
    tagged, total: anime.length,
    genres: [...genres.values()].sort((left, right) => right.count - left.count || alphabetical.compare(left.label, right.label)),
  };
}

export function dashboardData(entries, now = new Date()) {
  const today = localDate(now);
  const categories = Object.keys(sections);
  const activeGroups = categories.map((category) => entries.filter((entry) =>
    entry.category === category && entry.status === activeStatuses[category] && !entry.archived).sort(compareTitle));
  const active = [...activeGroups.flatMap((group) => group.slice(0, 1)), ...activeGroups.flatMap((group) => group.slice(1))];
  const attention = entries.flatMap((entry) => {
    const reasons = attentionFor(entry, now, today);
    return reasons.length ? [{ entry, reasons }] : [];
  }).sort((left, right) => {
    const severity = ["overdue", "blocked", "inactive"];
    return severity.indexOf(left.reasons[0].tone) - severity.indexOf(right.reasons[0].tone)
      || (left.reasons[0].date ?? "").localeCompare(right.reasons[0].date ?? "")
      || compareTitle(left.entry, right.entry);
  });
  const backlog = Object.fromEntries(categories.map((category) => [category, entries.filter((entry) =>
    entry.category === category && entry.status === backlogStatuses[category] && !entry.archived).length]));
  const tracked = entries.filter((entry) => !(entry.category === "games" && entry.status === "wishlist"));
  const completed = tracked.filter((entry) => entry.status === "completed");
  const completedProjectsThisMonth = completed.filter((entry) => {
    if (entry.category !== "projects") return false;
    const timestamp = Date.parse(entry.completedAt);
    if (!Number.isFinite(timestamp)) return false;
    const completedOn = localDate(new Date(timestamp));
    return completedOn <= today && completedOn.slice(0, 7) === today.slice(0, 7);
  }).length;
  const anime = entries.filter((entry) => entry.category === "anime");
  const games = entries.filter((entry) => entry.category === "games");
  return {
    active, attention, backlog, tracked: tracked.length, completed: completed.length, completedProjectsThisMonth,
    episodesThisWeek: weeklyEpisodes(anime, today), animeGenres: animeGenres(anime), monthlyPlaytime: monthlyPlaytime(games, now),
  };
}
