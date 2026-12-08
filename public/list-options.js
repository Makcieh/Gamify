import { animeSeasons, sections, tagKey, validDate } from "./entries.js";
import { projectPriorities, projectProgress } from "./project-tracking.js";

export { projectProgress } from "./project-tracking.js";

const alphabetical = new Intl.Collator(undefined, { sensitivity: "base" });
const hoursRanges = [
  { value: "unplayed", label: "Unplayed", matches: (hours) => hours === 0 },
  { value: "under-10", label: "Under 10 h", matches: (hours) => hours > 0 && hours < 10 },
  { value: "10-to-50", label: "10 to under 50 h", matches: (hours) => hours >= 10 && hours < 50 },
  { value: "50-plus", label: "50+ h", matches: (hours) => hours >= 50 },
];
const animeProgressChoices = [
  { value: "not-started", label: "Not started" },
  { value: "in-progress", label: "In progress" },
  { value: "finished", label: "Finished" },
];
const episodeRanges = [
  { value: "short", label: "Short (12 or fewer)", matches: (total) => total <= 12 },
  { value: "medium", label: "Medium (13–26)", matches: (total) => total >= 13 && total <= 26 },
  { value: "long", label: "Long (27+)", matches: (total) => total >= 27 },
];
const dueDateChoices = [
  { value: "overdue", label: "Overdue" },
  { value: "week", label: "Due this week" },
  { value: "month", label: "Due this month" },
  { value: "none", label: "No date" },
];
const projectProgressRanges = [
  { value: "low", label: "0–25%", matches: (progress) => progress <= 25 },
  { value: "medium", label: "26–75%", matches: (progress) => progress >= 26 && progress <= 75 },
  { value: "high", label: "76–100%", matches: (progress) => progress >= 76 },
];

function nonemptyText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function gameHours(entry) {
  return Number.isFinite(entry.hours) && entry.hours >= 0 ? entry.hours : null;
}

export function episodesWatched(entry) {
  return Number.isInteger(entry.watched) && entry.watched >= 0 && entry.watched <= 10000 ? entry.watched : null;
}

export function episodeTotal(entry) {
  return Number.isInteger(entry.total) && entry.total > 0 && entry.total <= 10000 ? entry.total : null;
}

function episodesRemaining(entry) {
  const watched = episodesWatched(entry);
  const total = episodeTotal(entry);
  return watched !== null && total !== null && watched <= total ? total - watched : null;
}

export function animeProgress(entry) {
  const remaining = episodesRemaining(entry);
  return remaining === null ? null : episodesWatched(entry) / episodeTotal(entry) * 100;
}

function animeProgressStatus(entry) {
  if (entry.status === "completed" || episodesRemaining(entry) === 0) return "finished";
  const watched = episodesWatched(entry);
  const total = episodeTotal(entry);
  if (watched === null || (total !== null && watched > total)) return null;
  return watched === 0 ? "not-started" : "in-progress";
}

export function projectDueDate(entry) {
  return typeof entry.dueDate === "string" && validDate(entry.dueDate) ? entry.dueDate : null;
}

function matchesRange(value, selected, ranges) {
  return value !== null && ranges.find((range) => range.value === selected)?.matches(value);
}

function matchesDueDate(entry, selected, now) {
  const date = projectDueDate(entry);
  if (selected === "none") return date === null;
  if (!date) return false;
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  // Compare local calendar days on a UTC timeline to avoid daylight saving shifts.
  const today = Date.UTC(year, month, day);
  const due = Date.parse(date);
  if (selected === "overdue") return due < today;
  if (due < today) return false;
  if (selected === "week") {
    const daysUntilSunday = (7 - now.getDay()) % 7;
    return due <= Date.UTC(year, month, day + daysUntilSunday);
  }
  return due < Date.UTC(year, month + 1, 1);
}

export function projectDueState(entry, now) {
  if (!projectDueDate(entry)) return "none";
  if (entry.status === "completed") return "";
  if (matchesDueDate(entry, "overdue", now)) return "overdue";
  return matchesDueDate(entry, "week", now) ? "week" : "";
}

function platformKey(entry) {
  return nonemptyText(entry.platform)?.toLowerCase() ?? null;
}

function platforms(entries) {
  const choices = new Map();
  for (const entry of entries) {
    const key = platformKey(entry);
    if (key !== null && !choices.has(key)) choices.set(key, entry.platform.trim());
  }
  return [...choices].map(([value, label]) => ({ value, label }))
    .sort((a, b) => alphabetical.compare(a.label, b.label));
}

function textChoices(entries, values) {
  const choices = new Map();
  for (const entry of entries) {
    for (const label of values(entry)) {
      if (nonemptyText(label) && !choices.has(tagKey(label))) choices.set(tagKey(label), label);
    }
  }
  return [...choices].map(([value, label]) => ({ value, label }))
    .sort((a, b) => alphabetical.compare(a.label, b.label));
}

function textFilter(label, values) {
  return {
    label, multiple: true, choices: (entries) => textChoices(entries, values),
    matches: (entry, selected) => values(entry).some((value) => nonemptyText(value) && selected.includes(tagKey(value))),
  };
}

const priorityChoices = Object.entries(projectPriorities).map(([value, label]) => ({ value, label }));
const projectUpdateFilters = [
  { value: "week", label: "Last 7 days" }, { value: "month", label: "Last 30 days" },
  { value: "older", label: "Over 30 days ago" }, { value: "unknown", label: "Unknown" },
];

function projectUpdated(entry) {
  const updated = Date.parse(entry.updatedAt);
  return Number.isFinite(updated) ? updated : null;
}

function matchesProjectUpdate(entry, selected, now) {
  const updated = projectUpdated(entry);
  if (selected === "unknown" || updated === null) return updated === null && selected === "unknown";
  const days = (now.getTime() - updated) / 86400000;
  return selected === "older" ? days > 30 : days <= (selected === "week" ? 7 : 30);
}

export const listOptions = {
  games: {
    defaultSort: "added",
    sorts: {
      name: { label: "Name", direction: "asc", value: (entry) => nonemptyText(entry.title) },
      hours: { label: "Hours played", direction: "desc", value: gameHours },
      added: { label: "Recently added", direction: "desc", value: (_, index) => -index },
      status: { label: "Status", direction: "asc", value: (entry) => statusLabel("games", entry.status) },
      platform: { label: "Platform", direction: "asc", value: (entry) => nonemptyText(entry.platform) },
    },
    filters: {
      platforms: {
        label: "Platform", multiple: true, choices: platforms,
        matches: (entry, selected) => selected.includes(platformKey(entry)),
      },
      hours: {
        label: "Hours played", choices: () => hoursRanges,
        matches: (entry, selected) => matchesRange(gameHours(entry), selected, hoursRanges),
      },
    },
  },
  anime: {
    defaultSort: "title",
    sorts: {
      title: { label: "Title", direction: "asc", value: (entry) => nonemptyText(entry.title) },
      progress: { label: "Progress %", direction: "desc", value: animeProgress },
      remaining: { label: "Episodes remaining", direction: "asc", value: episodesRemaining },
      total: { label: "Total episodes", direction: "asc", value: episodeTotal },
      status: { label: "Status", direction: "asc", value: (entry) => statusLabel("anime", entry.status) },
      rating: { label: "Rating", direction: "desc", value: (entry) => Number.isInteger(entry.rating) ? entry.rating : null },
      updated: { label: "Last updated", direction: "desc", value: (entry) => {
        const time = Date.parse(entry.updatedAt);
        return Number.isFinite(time) ? time : null;
      } },
      genre: { label: "Genre", direction: "asc", value: (entry) => nonemptyText(entry.genres?.slice().sort(alphabetical.compare)[0]) },
      season: { label: "Season", direction: "desc", value: (entry) => {
        const order = animeSeasons.indexOf(entry.season);
        return Number.isInteger(entry.year) && order >= 0 ? entry.year * 4 + order : null;
      } },
    },
    filters: {
      progress: {
        label: "Progress", choices: () => animeProgressChoices,
        matches: (entry, selected) => animeProgressStatus(entry) === selected,
      },
      episodes: {
        label: "Total episodes", choices: () => episodeRanges,
        matches: (entry, selected) => matchesRange(episodeTotal(entry), selected, episodeRanges),
      },
      tags: textFilter("Tags", (entry) => entry.tags ?? []),
      genres: textFilter("Genres", (entry) => entry.genres ?? []),
      seasons: textFilter("Season", (entry) => [entry.season]),
      favorite: {
        label: "Favorites", choices: () => [{ value: "only", label: "Favorites only" }],
        matches: (entry) => entry.favorite === true,
      },
    },
  },
  projects: {
    defaultSort: "due",
    sorts: {
      due: { label: "Due date", direction: "asc", value: projectDueDate },
      progress: { label: "Progress %", direction: "desc", value: projectProgress },
      title: { label: "Title", direction: "asc", value: (entry) => nonemptyText(entry.title) },
      status: { label: "Status", direction: "asc", value: (entry) => statusLabel("projects", entry.status) },
      priority: { label: "Priority", direction: "desc", value: (entry) => {
        const index = priorityChoices.findIndex(({ value }) => entry.priority === value);
        return index === -1 ? null : index;
      } },
      updated: { label: "Last updated", direction: "desc", value: projectUpdated },
      tag: { label: "Tag", direction: "asc", value: (entry) => nonemptyText(entry.tags?.slice().sort(alphabetical.compare)[0]) },
    },
    filters: {
      due: { label: "Due date", choices: () => dueDateChoices, matches: matchesDueDate },
      progress: {
        label: "Progress", choices: () => projectProgressRanges,
        matches: (entry, selected) => matchesRange(projectProgress(entry), selected, projectProgressRanges),
      },
      priority: { label: "Priority", choices: () => priorityChoices, matches: (entry, selected) => entry.priority === selected },
      updated: { label: "Last updated", choices: () => projectUpdateFilters, matches: matchesProjectUpdate },
      tags: textFilter("Tags", (entry) => entry.tags ?? []),
    },
  },
};

function statusLabel(category, status) {
  return typeof status === "string" && Object.hasOwn(sections[category].statuses, status) ? sections[category].statuses[status] : null;
}

export function normalizeListOptions(category, entries, saved) {
  const config = listOptions[category];
  const validSort = typeof saved?.sort === "string" && Object.hasOwn(config.sorts, saved.sort);
  const sort = validSort ? saved.sort : config.defaultSort;
  const direction = validSort && ["asc", "desc"].includes(saved.direction) ? saved.direction : config.sorts[sort].direction;
  const status = statusLabel(category, saved?.status) ? saved.status : "all";
  const filters = Object.fromEntries(Object.entries(config.filters).map(([name, definition]) => {
    const values = new Set(definition.choices(entries).map(({ value }) => value));
    const selected = saved?.filters?.[name];
    if (definition.multiple) {
      return [name, Array.isArray(selected) ? [...new Set(selected.filter((value) => values.has(value)))] : []];
    }
    return [name, values.has(selected) ? selected : ""];
  }));
  const options = { sort, direction, status, filters };
  if (category === "projects") {
    options.view = saved?.view === "board" ? "board" : "list";
    options.archived = saved?.archived === true;
  }
  return options;
}

export function sortAndFilterEntries(category, entries, options, now) {
  const config = listOptions[category];
  const { value } = config.sorts[options.sort];
  const active = Object.entries(config.filters).filter(([name]) => options.filters[name].length);
  const direction = options.direction === "desc" ? -1 : 1;
  return entries.map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => (category !== "projects" || Boolean(entry.archived) === Boolean(options.archived))
      && (options.status === "all" || entry.status === options.status)
      && active.every(([name, definition]) => definition.matches(entry, options.filters[name], now)))
    .map(({ entry, index }) => ({ entry, key: value(entry, index) }))
    .sort((a, b) => {
      if (a.key === null && b.key !== null) return 1;
      if (b.key === null && a.key !== null) return -1;
      if (a.key !== null && b.key !== null) {
        const compared = typeof a.key === "number" ? a.key - b.key : alphabetical.compare(a.key, b.key);
        if (compared) return compared * direction;
      }
      const left = nonemptyText(a.entry.title);
      const right = nonemptyText(b.entry.title);
      if (left === null) return right === null ? 0 : 1;
      return right === null ? -1 : alphabetical.compare(left, right);
    })
    .map(({ entry }) => entry);
}
