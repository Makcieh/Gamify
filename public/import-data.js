import { externalEntryId, validateEntry } from "./entries.js";

export const importBatchSize = 200;

export function importedGames(records) {
  if (!Array.isArray(records) || records.length === 0) throw new Error("No games were found to import.");
  const games = new Map();
  for (const record of records) {
    const { entry, error } = validateEntry(record);
    if (error || entry.category !== "games" || !entry.external) throw new Error(error || "A game is missing its catalog ID.");
    const id = externalEntryId(entry.external);
    games.set(id, { entry, id, refreshHours: record.refreshHours === true });
  }
  return [...games.values()];
}

function csvRows(input, separator) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let closed = false;
  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (quoted) {
      if (character !== '"') field += character;
      else if (input[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (character === separator || character === "\r" || character === "\n") {
      row.push(field);
      field = "";
      closed = false;
      if (character !== separator) {
        if (character === "\r" && input[index + 1] === "\n") index++;
        if (row.some((value) => value.trim())) rows.push(row);
        row = [];
      }
    } else if (character === '"' && !field && !closed) {
      quoted = true;
    } else if (!closed) {
      field += character;
    } else if (!/\s/.test(character)) {
      throw new Error("The CSV contains an invalid quoted field.");
    }
  }
  if (quoted) throw new Error("The CSV contains an unclosed quote.");
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

const playniteStatuses = {
  completed: "completed", beaten: "completed", playing: "playing",
  paused: "paused", "on hold": "paused",
};

function normalized(value) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function fallbackId(title, source) {
  const key = `${title.normalize("NFKC").trim().toLowerCase()}\n${source.normalize("NFKC").trim().toLowerCase()}`;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(hash).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function parsePlaynite(input) {
  const content = input.replace(/^\uFEFF/, "");
  const header = content.split(/\r?\n/, 1)[0];
  const separator = header.includes(";") && !header.includes(",") ? ";" : ",";
  const [head = [], ...rows] = csvRows(content, separator);
  const columns = head.map(normalized);
  function column(...names) {
    return names.map((name) => columns.indexOf(name)).find((index) => index >= 0) ?? -1;
  }
  const positions = {
    title: column("name", "title"), source: column("sources", "source", "provider", "library", "platforms"),
    gameId: column("gameid", "appid"), id: column("id"),
    seconds: column("timeplayed", "playtime", "playtimeseconds"),
    hours: column("hoursplayed", "playtimehours"), status: column("completionstatus", "status"),
  };
  if (positions.title < 0) throw new Error("The Playnite CSV needs a Name column. Export it with English column headers.");
  const games = [];
  for (const row of rows) {
    const title = row[positions.title]?.trim();
    if (!title) continue;
    const source = row[positions.source]?.trim() || "Playnite";
    const gameId = row[positions.gameId]?.trim().toLowerCase();
    const id = row[positions.id]?.trim().toLowerCase();
    const steamId = /(?:^|[,\s])steam(?:$|[,\s])/i.test(source) && /^\d{1,10}$/.test(gameId || "");
    const playniteId = [id, gameId].find((candidate) => /^[a-f0-9-]{32,36}$/.test(candidate || ""));
    const external = steamId ? { source: "steam", id: gameId }
      : { source: "playnite", id: playniteId || await fallbackId(title, source) };
    const hoursColumn = positions.hours >= 0;
    const raw = row[hoursColumn ? positions.hours : positions.seconds]?.trim();
    const amount = Number(raw);
    const refreshHours = Boolean(raw) && Number.isFinite(amount) && amount >= 0;
    const status = row[positions.status]?.trim().toLowerCase();
    games.push({
      category: "games", title: title.slice(0, 100), platform: source.slice(0, 50), external,
      status: Object.hasOwn(playniteStatuses, status) ? playniteStatuses[status] : "backlog",
      hours: refreshHours ? Math.min(amount / (hoursColumn ? 1 : 3600), 100000) : 0,
      refreshHours,
    });
  }
  return games;
}
