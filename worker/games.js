import { validDate } from "../public/entries.js";
import { activeGameStatus } from "../public/game-tracking.js";
import { json, readJson, RequestError } from "./http.js";

export async function updateGame(db, id, input, entry) {
  const { title, status, notes, tags, platform, hours, rating } = entry;
  const changes = { title, status, notes, tags, platform, hours };
  for (const field of ["startDate", "finishDate", "replayCount"]) {
    if (Object.hasOwn(input, field)) changes[field] = entry[field];
  }
  const row = await db.prepare(`
    UPDATE entries SET data = json_set(
      json_patch(
        CASE WHEN json_extract(data, '$.hours') IS NOT ?
          OR (? AND json_extract(data, '$.status') IS NOT ?)
          THEN json_set(data, '$.activityAt', ?) ELSE data END,
        ?
      ),
      '$.rating', CASE WHEN ? THEN ? ELSE json_extract(data, '$.rating') END
    ) WHERE id = ? AND json_extract(data, '$.category') = 'games'
    RETURNING data
  `).bind(hours, Number(activeGameStatus(status)), status, new Date().toISOString(), JSON.stringify(changes),
    Number(Object.hasOwn(input, "rating")), rating, id).first();
  if (!row) throw new RequestError(404, "Entry not found in this category.");
  return json({ ...JSON.parse(row.data), id });
}

export async function startGame(request, db, id) {
  const { startDate } = await readJson(request) || {};
  if (typeof startDate !== "string" || !validDate(startDate)) throw new RequestError(400, "Enter a valid start date.");
  const row = await db.prepare(`
    UPDATE entries SET data = json_set(data, '$.status', 'playing', '$.startDate', ?, '$.activityAt', ?)
    WHERE id = ? AND json_extract(data, '$.category') = 'games' AND json_extract(data, '$.status') = 'backlog'
    RETURNING data
  `).bind(startDate, new Date().toISOString(), id).first();
  if (!row) throw new RequestError(409, "This game is no longer in your backlog. Pick another game.");
  return json({ ...JSON.parse(row.data), id });
}
