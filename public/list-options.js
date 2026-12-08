import { sections } from "./entries.js";

const alphabetical = new Intl.Collator(undefined, { sensitivity: "base" });
const hoursRanges = [
  { value: "unplayed", label: "Unplayed", matches: (hours) => hours === 0 },
  { value: "under-10", label: "Under 10 h", matches: (hours) => hours > 0 && hours < 10 },
  { value: "10-to-50", label: "10 to under 50 h", matches: (hours) => hours >= 10 && hours < 50 },
  { value: "50-plus", label: "50+ h", matches: (hours) => hours >= 50 },
];

function nonemptyText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function gameHours(entry) {
  return Number.isFinite(entry.hours) && entry.hours >= 0 ? entry.hours : null;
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
        matches: (entry, selected) => {
          const hours = gameHours(entry);
          return hours !== null && hoursRanges.find(({ value }) => value === selected)?.matches(hours);
        },
      },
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
  return { sort, direction, status, filters };
}

export function sortAndFilterEntries(category, entries, options) {
  const config = listOptions[category];
  const { value } = config.sorts[options.sort];
  const active = Object.entries(config.filters).filter(([name]) => options.filters[name].length);
  const direction = options.direction === "desc" ? -1 : 1;
  return entries.map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => (options.status === "all" || entry.status === options.status)
      && active.every(([name, definition]) => definition.matches(entry, options.filters[name])))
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
