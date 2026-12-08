const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const dayPattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

function dayKey(key) {
  if (!dayPattern.test(key)) return false;
  const time = Date.parse(key);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === key;
}

const histories = {
  games: { field: "playSecondsByMonth", keep: 120, acceptsKey: (key) => monthPattern.test(key) },
  anime: { field: "episodesByDate", keep: 366, acceptsKey: dayKey },
};

export function validActivityHistory(history, category) {
  const { keep, acceptsKey } = histories[category];
  if (!history || typeof history !== "object" || Array.isArray(history)) return false;
  const buckets = Object.entries(history);
  return buckets.length <= keep && buckets.every(([key, count]) => acceptsKey(key) && Number.isSafeInteger(count) && count > 0);
}

function addToHistory(previous, next, key, change) {
  const { field, keep } = histories[next.category];
  const history = previous?.[field] ?? {};
  if (!change) return next;
  const count = Math.min(Number.MAX_SAFE_INTEGER, (history[key] ?? 0) + change);
  if (!history[key] && count <= 0) return next;
  const updated = { ...history };
  if (count > 0) updated[key] = count;
  else delete updated[key];
  const keys = Object.keys(updated).sort().slice(-keep);
  return { ...next, [field]: Object.fromEntries(keys.map((key) => [key, updated[key]])) };
}

function playSeconds(hours) {
  return Math.round(hours * 3600);
}

export function recordGameHours(previous, next, today) {
  if (!Number.isFinite(previous?.hours) || previous.hours === next.hours) return next;
  const game = { ...next };
  delete game.steamHoursTracked;
  return addToHistory(previous, game, today.slice(0, 7), playSeconds(next.hours) - playSeconds(previous.hours));
}

export function recordAnimeEpisodes(previous, next, today) {
  if (!previous || !Number.isInteger(previous.watched)) return next;
  const change = next.watched - previous.watched;
  if (change < 0 && next.status === "rewatching" && previous.status !== "rewatching") return next;
  return addToHistory(previous, next, today, change);
}

export function steamMonthFormatter(timeZone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone });
  } catch {
    throw new Error("Choose a valid time zone before syncing Steam.");
  }
}

export function recordSteamHours(previous, next, confirmed, formatter) {
  if (!confirmed) {
    if (!next.steamHoursTracked || (previous.hours === next.hours && previous.lastPlayedAt === next.lastPlayedAt)) return next;
    const game = { ...next };
    delete game.steamHoursTracked;
    return game;
  }
  const game = { ...next, steamHoursTracked: true };
  if (!previous?.steamHoursTracked || next.hours <= previous.hours) return game;
  const last = Date.parse(next.lastPlayedAt);
  const earlier = Date.parse(previous.lastPlayedAt);
  if (!Number.isFinite(earlier) || !Number.isFinite(last) || last <= earlier) return game;
  const month = (timestamp) => {
    const parts = formatter.formatToParts(timestamp);
    return `${parts.find(({ type }) => type === "year").value}-${parts.find(({ type }) => type === "month").value}`;
  };
  const key = month(last);
  return key === month(earlier) ? addToHistory(previous, game, key, playSeconds(next.hours) - playSeconds(previous.hours)) : game;
}
