import { logAnimeEpisodes, saveAnime } from "../public/anime-tracking.js";
import { validDate } from "../public/entries.js";
import { prepareMalImport } from "../public/mal-import.js";
import { backupMaxSize } from "../public/workspace-data.js";
import { json, readJson, RequestError } from "./http.js";
import { entryBatches, insertEntryBatch, readWorkspace, writeWorkspace } from "./workspace.js";

async function changeAnime(db, id, change) {
  const row = await db.prepare(
    "SELECT data FROM entries WHERE id = ? AND json_extract(data, '$.category') = 'anime'",
  ).bind(id).first();
  if (!row) throw new RequestError(404, "Anime not found.");
  const previous = JSON.parse(row.data);
  let next;
  try {
    next = change(previous);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  if (next === previous) return json({ ...next, id });
  const saved = await db.prepare("UPDATE entries SET data = ? WHERE id = ? AND data = ? RETURNING data")
    .bind(JSON.stringify(next), id, row.data).first();
  if (!saved) throw new RequestError(409, "This anime changed. Reload its progress and try again.");
  return json({ ...next, id });
}

export function editAnime(db, id, input) {
  return changeAnime(db, id, (previous) => saveAnime(previous, input, new Date(), validDate(input.watchDate) ? input.watchDate : undefined));
}

export async function updateEpisodes(request, db, id) {
  const { watched, step, today } = await readJson(request) || {};
  const exact = Number.isInteger(watched) && step === undefined;
  const relative = watched === undefined && (step === -1 || step === 1);
  if ((!exact && !relative) || !validDate(today)) throw new RequestError(400, "Enter a valid episode change and date.");
  return changeAnime(db, id, (previous) => logAnimeEpisodes(previous, { watched, step }, new Date(), today));
}

export async function importMal(request, db) {
  const { records, revision } = await readJson(request, backupMaxSize) || {};
  if (!Number.isSafeInteger(revision) || revision < 0) throw new RequestError(400, "Preview your MyAnimeList import first.");
  const conflict = "The watchlist changed. Review the updated MyAnimeList preview.";
  const current = await readWorkspace(db);
  if (revision !== current.revision) throw new RequestError(409, conflict);
  let plan;
  try {
    plan = prepareMalImport(records, current.entries);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  const { added, updated } = plan;
  if (!added.length && !updated.length) return json(current);
  const changes = [
    ...entryBatches(db, added.toReversed(), insertEntryBatch),
    ...entryBatches(db, updated, `UPDATE entries
      SET data = json_set(entries.data, '$.watched', json_extract(incoming.value, '$.watched'),
        '$.rating', json_extract(incoming.value, '$.rating'))
      FROM json_each(?) AS incoming WHERE entries.id = json_extract(incoming.value, '$.id')`),
  ];
  await writeWorkspace(db, revision, changes, conflict);
  return json(await readWorkspace(db));
}
