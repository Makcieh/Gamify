import {
  backupMaxSize, migrateWorkspace, prepareBackupImport, validateBackup, validateWorkspaceEntry,
} from "../public/workspace-data.js";
import { json, readJson, RequestError } from "./http.js";

export async function readWorkspace(db) {
  const [metadata, records] = await db.batch([
    db.prepare("SELECT schema_version, revision, saved_lists FROM workspace WHERE id = 1"),
    db.prepare("SELECT id, data FROM entries ORDER BY created_at DESC, rowid DESC"),
  ]);
  const [{ schema_version, revision, saved_lists }] = metadata.results;
  return migrateWorkspace({
    schemaVersion: schema_version,
    revision,
    savedLists: JSON.parse(saved_lists),
    entries: records.results.map(({ id, data }) => ({ ...JSON.parse(data), id })),
  });
}

export async function restoreEntry(request, db) {
  const { entry: raw, createdAt } = await readJson(request, 65000) || {};
  let entry;
  try {
    entry = validateWorkspaceEntry(raw);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  if (typeof createdAt !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(createdAt)) {
    throw new RequestError(400, "Invalid original entry date.");
  }
  const { id, ...data } = entry;
  const { meta } = await db.prepare("INSERT INTO entries (id, data, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING")
    .bind(id, JSON.stringify(data), createdAt).run();
  if (!meta.changes) throw new RequestError(409, "An entry with that ID is already saved.");
  return json(entry, 201);
}

export function entryBatches(db, entries, sql) {
  const batches = [];
  for (let start = 0; start < entries.length; start += 100) {
    batches.push(db.prepare(sql).bind(JSON.stringify(entries.slice(start, start + 100))));
  }
  return batches;
}

export const insertEntryBatch = "INSERT INTO entries (id, data) SELECT json_extract(value, '$.id'), json_remove(value, '$.id') FROM json_each(?)";

export async function writeWorkspace(db, revision, statements, conflictMessage) {
  // The NOT NULL constraint makes a stale revision roll back the entire batch.
  const guard = db.prepare("UPDATE workspace SET revision = CASE WHEN revision = ? THEN revision + 1 END WHERE id = 1").bind(revision);
  try {
    await db.batch([guard, ...statements]);
  } catch (error) {
    if (String(error.message).includes("NOT NULL constraint failed: workspace.revision")) {
      throw new RequestError(409, conflictMessage);
    }
    throw error;
  }
}

export async function importWorkspace(request, db) {
  const { backup: raw, revision, mode } = await readJson(request, backupMaxSize) || {};
  if (!Number.isSafeInteger(revision) || revision < 0 || !["merge", "replace"].includes(mode)) {
    throw new RequestError(400, "Choose Merge or Replace and review the backup again.");
  }
  let backup;
  try {
    backup = validateBackup(raw);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  const current = await readWorkspace(db);
  const conflict = "The workspace changed. Review the backup again.";
  if (current.revision !== revision) throw new RequestError(409, conflict);
  const next = prepareBackupImport(current, backup, mode);
  const entries = (mode === "replace" ? next.entries : next.entries.slice(0, next.entries.length - current.entries.length)).toReversed();
  const statements = [db.prepare(
    "UPDATE workspace SET saved_lists = ? WHERE id = 1",
  ).bind(JSON.stringify(next.savedLists))];
  if (mode === "replace") statements.push(db.prepare("DELETE FROM entries"));
  statements.push(...entryBatches(db, entries, insertEntryBatch));
  await writeWorkspace(db, revision, statements, conflict);
  return json({ mode: "cloud", ...await readWorkspace(db) });
}
