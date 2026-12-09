import { sections, steamAppId } from "./entries.js";
import { schemaVersion, validateBackup } from "./workspace-data.js";

export const cloudWorkspaceVersion = 9;
const entryTables = { games: "games", anime: "anime", projects: "projects" };

function iso(value) {
  return value ? new Date(value).toISOString() : undefined;
}

function catalogId(row, source, id) {
  const suffix = row.legacy_id?.startsWith(source + "-") && row.legacy_id.slice(source.length + 1);
  return suffix && (source === "playnite" ? suffix === id : /^\d{1,10}$/.test(suffix) && Number(suffix) === Number(id))
    ? suffix : String(id);
}

function toEntry(table, row) {
  const entry = { id: row.legacy_id || row.id, category: table, title: row.title, status: row.status, notes: row.notes, tags: row.tags };
  if (row.art) entry.art = row.art;
  if (table === "games" && /^wikidata-[1-9]\d{0,15}$/.test(entry.id)) {
    entry.external = { source: "wikidata", id: entry.id.slice(9) };
  }
  const source = table === "games" ? (row.steam_app_id ? "steam" : row.playnite_id ? "playnite" : null)
    : table === "anime" && row.mal_id ? "mal" : null;
  if (source) {
    const id = catalogId(row, source, row.steam_app_id ?? row.playnite_id ?? row.mal_id);
    entry.id = source + "-" + id;
    entry.external = { source, id };
    if (row.cover_url) entry.external.cover = row.cover_url;
  }
  if (table === "games") return {
    ...entry, platform: row.platform, hours: row.hours, rating: row.rating,
    startDate: row.start_date ?? "", finishDate: row.finish_date ?? "", replayCount: Number(row.replay_count),
    activityAt: iso(row.activity_at), lastPlayedAt: iso(row.last_played_at), steamHoursTracked: row.steam_hours_tracked,
    playSecondsByMonth: row.play_seconds_by_month,
  };
  if (table === "anime") return {
    ...entry, watched: row.watched, total: row.total, rating: row.rating, favorite: row.favorite, season: row.season ?? "",
    year: row.year, studio: row.studio, genres: row.genres, rewatchCount: Number(row.rewatch_count),
    startDate: row.start_date ?? "", finishDate: row.finish_date ?? "", lastWatchedDate: row.last_watched_date ?? "",
    airing: row.airing, releaseWeekday: row.release_weekday ?? "", updatedAt: iso(row.tracked_activity_at),
    episodesByDate: row.episodes_by_date,
  };
  return {
    ...entry, dueDate: row.due_date ?? "", progress: row.progress, manualProgress: row.manual_progress, nextAction: row.next_action,
    priority: row.priority, blocker: row.blocker, links: row.links, archived: row.archived,
    createdAt: iso(row.tracked_created_at), updatedAt: iso(row.tracked_activity_at), completedAt: iso(row.completed_at),
    tasks: row.tasks.map((task) => ({ id: task.legacy_id || task.id, title: task.title, done: task.done })),
    activity: row.activity.map((event) => ({ at: iso(event.occurred_at), text: event.message })),
  };
}

export function decodeCloudWorkspace(data) {
  if (data?.version !== cloudWorkspaceVersion || !Number.isSafeInteger(data.revision) || data.revision < 0) {
    throw new Error("Apply the current Supabase workspace migration before syncing.");
  }
  const versions = { entries: Object.create(null), savedLists: Object.create(null) };
  const records = Object.keys(entryTables).flatMap((table) => data[table].map((row) => ({ table, row })));
  records.sort((a, b) => Date.parse(b.row.created_at) - Date.parse(a.row.created_at));
  const entries = records.map(({ table, row }) => {
    const entry = toEntry(table, row);
    versions.entries[entry.id] = { table, id: row.id, updatedAt: row.updated_at };
    return entry;
  });
  const savedLists = data.saved_lists.map((row) => {
    const id = row.legacy_id || row.id;
    versions.savedLists[id] = { table: "saved_lists", id: row.id, updatedAt: row.updated_at };
    return {
      ...row.settings, id, name: row.name, ...row.category && { category: row.category },
      ...row.sort_key !== null && { sort: row.sort_key }, filters: row.filters,
    };
  });
  return { workspace: { ...validateBackup({ schemaVersion, entries, savedLists }), revision: data.revision }, versions };
}

function encodeEntry(entry) {
  const row = { legacy_id: entry.id, title: entry.title, status: entry.status, notes: entry.notes ?? "", tags: entry.tags ?? [], art: entry.art ?? null };
  if (entry.category === "games") return { row: {
    ...row, steam_app_id: Number(steamAppId(entry)) || null, playnite_id: entry.external?.source === "playnite" ? entry.external.id : null,
    cover_url: entry.external?.cover ?? null, platform: entry.platform, hours: entry.hours, rating: entry.rating ?? null,
    start_date: entry.startDate || null, finish_date: entry.finishDate || null, replay_count: entry.replayCount ?? 0,
    activity_at: entry.activityAt ?? null, last_played_at: entry.lastPlayedAt ?? null, steam_hours_tracked: entry.steamHoursTracked === true,
    play_seconds_by_month: entry.playSecondsByMonth ?? {},
  } };
  if (entry.category === "anime") return { row: {
    ...row, mal_id: Number(entry.external?.id) || null, cover_url: entry.external?.cover ?? null,
    watched: entry.watched, total: entry.total, rating: entry.rating ?? null, favorite: entry.favorite ?? false,
    season: entry.season || null, year: entry.year ?? null, studio: entry.studio ?? "", genres: entry.genres ?? [], rewatch_count: entry.rewatchCount ?? 0,
    start_date: entry.startDate || null, finish_date: entry.finishDate || null, last_watched_date: entry.lastWatchedDate || null,
    airing: entry.airing ?? false, release_weekday: entry.releaseWeekday || null, tracked_activity_at: entry.updatedAt ?? null,
    episodes_by_date: entry.episodesByDate ?? {},
  } };
  return {
    row: {
      ...row, due_date: entry.dueDate || null, progress: entry.progress, manual_progress: entry.manualProgress ?? true,
      next_action: entry.nextAction ?? "", priority: entry.priority ?? "medium", blocker: entry.blocker ?? "",
      links: entry.links ?? {}, archived: entry.archived ?? false, tracked_created_at: entry.createdAt ?? null,
      tracked_activity_at: entry.updatedAt ?? null, completed_at: entry.completedAt ?? null,
    },
    tasks: (entry.tasks ?? []).map(({ id, title, done }, position) => ({ legacy_id: id, title, done, position })),
    activity: (entry.activity ?? []).map(({ at, text }, position) => ({ occurred_at: at, message: text, position })),
  };
}

function encodeValue(bucket, value) {
  if (!value) return null;
  if (bucket === "entries") return encodeEntry(value);
  const { id, name, category, sort, filters, ...settings } = value;
  const knownCategory = Object.hasOwn(sections, category);
  return { row: { legacy_id: id, name, category: knownCategory ? category : null, sort_key: sort ?? null,
    filters: filters ?? {}, settings: { ...settings, ...!knownCategory && category !== undefined && { category } } } };
}

export function sameValue(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

export function workspaceChanges(before, after) {
  return ["entries", "savedLists"].flatMap((bucket) => {
    const current = new Map(before[bucket].map((value) => [value.id, value]));
    const next = new Map(after[bucket].map((value) => [value.id, value]));
    const changed = before[bucket].flatMap((original) => {
      const value = next.get(original.id) ?? null;
      if (value && bucket === "entries" && original.category !== value.category) throw new Error("An entry cannot change categories.");
      return sameValue(encodeValue(bucket, original), encodeValue(bucket, value)) ? [] : [{ bucket, before: original, after: value }];
    });
    const added = after[bucket].flatMap((value, position) => current.has(value.id) ? []
      : [{ bucket, before: null, after: value, nextId: after[bucket][position + 1]?.id ?? null }]);
    return [...changed, ...added];
  });
}

export function overlayWorkspace(workspace, changes) {
  const result = { ...workspace, entries: [...workspace.entries], savedLists: [...workspace.savedLists] };
  // Additions use the next ID to preserve library order and Undo's insertion point.
  for (const change of [...changes.filter(({ before }) => before), ...changes.filter(({ before }) => !before).reverse()]) {
    const items = result[change.bucket];
    const id = (change.after ?? change.before).id;
    const index = items.findIndex((item) => item.id === id);
    if (index >= 0) items.splice(index, 1, ...(change.after ? [change.after] : []));
    else if (change.after) {
      const next = items.findIndex((item) => item.id === change.nextId);
      items.splice(next === -1 ? (change.nextId === undefined ? 0 : items.length) : next, 0, change.after);
    }
  }
  return result;
}

export function encodeChanges(server, changes, uuid) {
  const originals = Object.fromEntries(["entries", "savedLists"].map((bucket) => [bucket, new Map(server.workspace[bucket].map((record) => [record.id, record]))]));
  const records = [
    ...changes.filter(({ before }) => before),
    ...changes.filter(({ before, bucket }) => !before && bucket === "entries").reverse(),
    ...changes.filter(({ before, bucket }) => !before && bucket === "savedLists"),
  ];
  return records.map(({ bucket, before, after }) => {
    const id = (after ?? before).id;
    const original = originals[bucket].get(id) ?? null;
    if (!sameValue(encodeValue(bucket, original), encodeValue(bucket, before))) {
      const error = new Error("An entry changed in the cloud. Review the retained edit before trying again.");
      error.status = 409;
      throw error;
    }
    const meta = Object.hasOwn(server.versions[bucket], id) ? server.versions[bucket][id] : null;
    return {
      table: bucket === "savedLists" ? "saved_lists" : entryTables[(after ?? before).category],
      id: meta?.id ?? uuid(), expected_at: meta?.updatedAt ?? null,
      ...(after ? encodeValue(bucket, after) : { row: null }),
    };
  });
}
