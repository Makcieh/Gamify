import { saveProject } from "../public/entries.js";
import { projectAction, sameProjectVersion } from "../public/project-tracking.js";
import { json, readJson, RequestError } from "./http.js";

const conflict = "This project changed. Reopen it to see the latest details.";

async function changeProject(db, id, change, duplicate = false) {
  const row = await db.prepare(
    "SELECT data FROM entries WHERE id = ? AND json_extract(data, '$.category') = 'projects'",
  ).bind(id).first();
  if (!row) throw new RequestError(404, "Project not found.");
  const previous = JSON.parse(row.data);
  let next;
  try {
    next = change(previous);
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, error.message);
  }
  if (next === previous) return json({ ...next, id });
  const newId = duplicate ? crypto.randomUUID() : id;
  const values = JSON.stringify(next);
  const saved = duplicate
    ? await db.prepare("INSERT INTO entries (id, data) SELECT ?, ? FROM entries WHERE id = ? AND data = ? RETURNING id")
      .bind(newId, values, id, row.data).first()
    : await db.prepare("UPDATE entries SET data = ? WHERE id = ? AND data = ? RETURNING id")
      .bind(values, id, row.data).first();
  if (!saved) throw new RequestError(409, conflict);
  return json({ ...next, id: newId }, duplicate ? 201 : 200);
}

export function editProject(db, id, input) {
  return changeProject(db, id, (previous) => {
    if (!sameProjectVersion(previous, input.expectedUpdatedAt)) throw new RequestError(409, conflict);
    return saveProject(previous, input, new Date());
  });
}

export async function actOnProject(request, db, id) {
  const action = await readJson(request) || {};
  return changeProject(db, id, (previous) => {
    if (action.type === "move" && previous.status !== action.from) throw new RequestError(409, conflict);
    return projectAction(previous, action, new Date());
  }, action.type === "duplicate");
}
