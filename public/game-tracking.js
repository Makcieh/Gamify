import { tagKey, validDate } from "./entries.js";

export const staleGameDays = 60;
const dayMilliseconds = 86400000;

export function localDate(now) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function activeGameStatus(status) {
  return ["playing", "paused", "replaying"].includes(status);
}

export function recordsGameActivity(previous, next) {
  return next.category === "games" && (
    (previous && previous.hours !== next.hours)
    || (activeGameStatus(next.status) && previous?.status !== next.status)
  );
}

export function isStaleGame(entry, now) {
  if (entry.category !== "games" || (entry.status !== "playing" && entry.status !== "paused")) return false;
  const dates = [entry.lastPlayedAt, entry.activityAt].map((value) => {
    const time = typeof value === "string" ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? Date.parse(localDate(new Date(time))) : NaN;
  });
  if (validDate(entry.startDate)) dates.push(Date.parse(entry.startDate));
  const known = dates.filter(Number.isFinite);
  return known.length > 0 && Date.parse(localDate(now)) - Math.max(...known) > staleGameDays * dayMilliseconds;
}

export function backlogGames(entries, { platform = "", tag = "" } = {}) {
  return entries.filter((entry) => entry.category === "games" && entry.status === "backlog"
    && (!platform || tagKey(entry.platform?.trim() || "") === platform)
    && (!tag || (entry.tags ?? []).some((value) => tagKey(value) === tag)));
}

export function rollGame(candidates, previousId, random = Math.random) {
  const choices = candidates.length > 1 ? candidates.filter((game) => game.id !== previousId) : candidates;
  return choices[Math.floor(random() * choices.length)];
}
