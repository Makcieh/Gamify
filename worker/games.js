import { recordGameHours } from "../public/activity-history.js";
import { validDate } from "../public/entries.js";
import { localDate, recordsGameActivity } from "../public/game-tracking.js";
import { json, readJson, RequestError } from "./http.js";

export async function updateGame(db, id, input, entry) {
  const row = await db.prepare(
    "SELECT data FROM entries WHERE id = ? AND json_extract(data, '$.category') = 'games'",
  ).bind(id).first();
  if (!row) throw new RequestError(404, "Entry not found in this category.");
  const previous = JSON.parse(row.data);
  const conflict = "This game changed. Reopen it to see the latest playtime.";
  if (input.expectedHours !== undefined && previous.hours !== input.expectedHours) throw new RequestError(409, conflict);
  const { title, status, notes, tags, platform, hours } = entry;
  const changes = { ...previous, title, status, notes, tags, platform, hours };
  for (const field of ["startDate", "finishDate", "replayCount", "rating"]) {
    if (Object.hasOwn(input, field)) changes[field] = entry[field];
  }
  const now = new Date();
  const today = validDate(input.playDate) ? input.playDate : localDate(now);
  if (recordsGameActivity(previous, changes)) changes.activityAt = now.toISOString();
  const next = recordGameHours(previous, changes, today);
  const saved = await db.prepare("UPDATE entries SET data = ? WHERE id = ? AND data = ? RETURNING id")
    .bind(JSON.stringify(next), id, row.data).first();
  if (!saved) throw new RequestError(409, conflict);
  return json({ ...next, id });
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
