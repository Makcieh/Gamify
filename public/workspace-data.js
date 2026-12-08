import { animeTrackingDefaults, externalEntryId, gameTrackingDefaults, steamAppId, validateEntry } from "./entries.js";
import { projectDefaults } from "./project-tracking.js";

export const schemaVersion = 7;
export const backupMaxSize = 10_000_000;
const recordId = /^[a-z0-9-]{1,64}$/;

export function migrateWorkspace(source) {
  const data = Array.isArray(source) ? { schemaVersion: 1, entries: source } : source;
  if (![1, 2, 3, 4, 5, 6, schemaVersion].includes(data?.schemaVersion)) {
    throw new Error("This workspace uses an unsupported schema version.");
  }
  if (!Array.isArray(data.entries) || ((data.schemaVersion >= 2 || data.savedLists !== undefined) && !Array.isArray(data.savedLists))) {
    throw new Error("The workspace must contain entries and saved lists.");
  }
  if (data.revision !== undefined && (!Number.isSafeInteger(data.revision) || data.revision < 0)) {
    throw new Error("The workspace has an invalid revision.");
  }
  let entries = data.entries;
  if (data.schemaVersion === 1) entries = entries.map((entry) => ({ ...entry, tags: entry?.tags ?? [] }));
  if (data.schemaVersion < 3) {
    entries = entries.map((entry) => {
      const appId = steamAppId(entry);
      return appId ? { ...entry, steamAppId: appId } : entry;
    });
  }
  if (data.schemaVersion < 4) {
    entries = entries.map((entry) => entry?.category === "games" ? { ...gameTrackingDefaults, ...entry } : entry);
  }
  if (data.schemaVersion < 5) {
    entries = entries.map((entry) => entry?.category === "anime" ? { ...animeTrackingDefaults, ...entry } : entry);
  }
  if (data.schemaVersion < 6) {
    entries = entries.map((entry) => entry?.category === "projects" ? { ...projectDefaults, ...entry } : entry);
  }
  if (data.schemaVersion < 7) {
    entries = entries.map((entry) => {
      if (entry?.category === "games") return { playSecondsByMonth: {}, ...entry };
      if (entry?.category === "anime") return { episodesByDate: {}, ...entry };
      return entry;
    });
  }
  return { schemaVersion, entries, savedLists: data.savedLists ?? [], revision: data.revision ?? 0 };
}

export function validateWorkspaceEntry(record) {
  if (typeof record?.id !== "string" || !recordId.test(record.id)) throw new Error("Invalid entry ID.");
  const { entry, error } = validateEntry(record);
  if (error) throw new Error(error);
  if (entry.external && externalEntryId(entry.external) !== record.id) throw new Error("The entry ID does not match its catalog ID.");
  return { ...entry, id: record.id };
}

export function validateBackup(source) {
  const workspace = migrateWorkspace(source);
  const entryIds = new Set();
  const entries = workspace.entries.map((record, index) => {
    try {
      const entry = validateWorkspaceEntry(record);
      if (entryIds.has(entry.id)) throw new Error("Duplicate entry ID.");
      entryIds.add(entry.id);
      return entry;
    } catch (error) {
      throw new Error(`Entry ${index + 1}: ${error.message}`);
    }
  });
  const listIds = new Set();
  const savedLists = workspace.savedLists.map((list, index) => {
    if (typeof list?.id !== "string" || !recordId.test(list.id) || listIds.has(list.id)
      || typeof list.name !== "string" || !list.name.trim() || list.name.length > 80
      || (list.sort !== undefined && typeof list.sort !== "string")
      || (list.filters !== undefined && (!list.filters || typeof list.filters !== "object" || Array.isArray(list.filters)))) {
      throw new Error(`Saved list ${index + 1} has an invalid or duplicate ID, name, sort, or filters.`);
    }
    listIds.add(list.id);
    return list;
  });
  return { schemaVersion, entries, savedLists };
}

function catalogKey(entry) {
  const appId = steamAppId(entry);
  if (appId) return `steam-${appId}`;
  if (entry.external?.source === "mal") return `mal-${Number(entry.external.id)}`;
  return externalEntryId(entry.external);
}

export function prepareBackupImport(current, backup, mode, matchCatalog = false) {
  if (mode === "replace") {
    return matchCatalog ? prepareBackupImport({ entries: [], savedLists: [] }, backup, "merge", true) : backup;
  }
  const entryIds = new Set(current.entries.map(({ id }) => id));
  const catalog = new Set(matchCatalog ? current.entries.map(catalogKey).filter(Boolean) : []);
  const listIds = new Set(current.savedLists.map(({ id }) => id));
  const added = backup.entries.filter((entry) => {
    const key = matchCatalog ? catalogKey(entry) : undefined;
    if (entryIds.has(entry.id) || (key && catalog.has(key))) return false;
    entryIds.add(entry.id);
    if (key) catalog.add(key);
    return true;
  });
  return {
    schemaVersion,
    entries: [...added, ...current.entries],
    savedLists: [...current.savedLists, ...backup.savedLists.filter(({ id }) => !listIds.has(id))],
  };
}
