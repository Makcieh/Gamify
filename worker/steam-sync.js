import { prepareSteamSync } from "../public/steam-sync.js";
import { backupMaxSize } from "../public/workspace-data.js";
import { json, readJson, RequestError } from "./http.js";
import { entryBatches, insertEntryBatch, readWorkspace, writeWorkspace } from "./workspace.js";

export async function syncSteam(request, db) {
  const { games, revision } = await readJson(request, backupMaxSize) || {};
  if (!Number.isSafeInteger(revision) || revision < 0) throw new RequestError(400, "Preview the Steam sync first.");
  const conflict = "The library changed. Review the updated Steam preview.";
  const current = await readWorkspace(db);
  if (revision !== current.revision) throw new RequestError(409, conflict);
  let plan;
  try {
    plan = prepareSteamSync(games, current.entries);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  const { added, updated } = plan;
  if (!added.length && !updated.length) return json(current);
  const changes = [
    ...entryBatches(db, added.toReversed(), insertEntryBatch),
    ...entryBatches(db, updated, "UPDATE entries SET data = json_remove(incoming.value, '$.id') FROM json_each(?) AS incoming WHERE entries.id = json_extract(incoming.value, '$.id')"),
  ];
  await writeWorkspace(db, revision, changes, conflict);
  return json(await readWorkspace(db));
}
