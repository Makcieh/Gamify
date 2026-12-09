import { validActivityHistory } from "./activity-history.js";
import {
  projectActivityLimit, projectBlocker, projectDefaults, projectLink, projectLinkTypes, projectPriorities,
  projectStatuses, projectTaskLimit, recordProjectChange,
} from "./project-tracking.js";

export const sections = {
  games: {
    label: "Game Library", singular: "game", icon: "gamepad",
    statuses: { playing: "Playing", replaying: "Replaying", backlog: "Backlog", completed: "Completed", paused: "Paused", wishlist: "Wishlist" },
    defaultStatus: "backlog",
  },
  anime: {
    label: "Anime Watchlist", singular: "anime", icon: "play",
    statuses: { watching: "Watching", rewatching: "Rewatching", planned: "Plan to watch", completed: "Completed", paused: "On hold" },
    defaultStatus: "planned",
  },
  projects: {
    label: "Projects", singular: "project", icon: "folder",
    statuses: projectStatuses,
    defaultStatus: "planned",
  },
};

export const artNames = new Set(["astral", "ember", "neon", "skybound", "midnight"]);
export const gameTrackingDefaults = { rating: null, startDate: "", finishDate: "", replayCount: 0, playSecondsByMonth: {} };
export const animeSeasons = ["Winter", "Spring", "Summer", "Fall"];
export const releaseWeekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const animeTrackingDefaults = {
  rating: null, favorite: false, season: "", year: null, studio: "", genres: [], rewatchCount: 0,
  startDate: "", finishDate: "", lastWatchedDate: "", airing: false, releaseWeekday: "", episodesByDate: {},
};
export const steamArtBase = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/";
const steamAppIdPattern = /^\d{1,10}$/;

export function tagKey(tag) {
  return tag.normalize("NFKC").toLowerCase();
}

export function normalizeTags(tags = []) {
  if (!Array.isArray(tags)) throw new Error("Tags must be a list.");
  const unique = new Map();
  for (const value of tags) {
    if (typeof value !== "string") throw new Error("Tags must be text.");
    const tag = value.trim().replace(/\s+/g, " ");
    if (tag.length > 40) throw new Error("Keep each tag to 40 characters.");
    const key = tagKey(tag);
    if (tag && !unique.has(key)) unique.set(key, tag);
    if (unique.size > 20) throw new Error("Use up to 20 tags per entry.");
  }
  return [...unique.values()];
}

export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validTimestamp(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function externalEntryId(external) {
  return external ? `${external.source}-${external.id}` : undefined;
}

export function steamAppId(entry) {
  if (entry?.category !== "games") return;
  const id = entry.external?.source === "steam" ? entry.external.id : entry.steamAppId;
  if (typeof id === "string" && steamAppIdPattern.test(id)) return String(Number(id));
}

export function steamCoverUrl(id, filename) {
  if (typeof filename === "string" && /^(?:[a-f0-9]{40}\/)?[a-z0-9_-]+\.(?:jpg|jpeg|webp|png)$/i.test(filename)) {
    return `${steamArtBase}${id}/${filename}`;
  }
}

function externalDetails(value, category) {
  if (!value || typeof value.id !== "string") return;
  if (category === "games" && value.source === "wikidata" && /^[1-9]\d{0,15}$/.test(value.id)) {
    return { source: "wikidata", id: value.id };
  }
  if (category === "games" && value.source === "steam" && steamAppIdPattern.test(value.id)) {
    const details = { source: "steam", id: value.id };
    const canonicalId = String(Number(value.id));
    const prefix = `${steamArtBase}${canonicalId}/`;
    if (typeof value.cover === "string" && value.cover.startsWith(prefix) && steamCoverUrl(canonicalId, value.cover.slice(prefix.length))) {
      details.cover = value.cover;
    }
    return details;
  }
  if (category === "games" && value.source === "playnite" && /^[a-z0-9-]{1,48}$/.test(value.id)) {
    return { source: "playnite", id: value.id };
  }
  if (category === "anime" && value.source === "mal" && /^\d{1,10}$/.test(value.id)) {
    const details = { source: "mal", id: value.id };
    if (typeof value.cover === "string" && /^https:\/\/cdn\.myanimelist\.net\/images\/anime\/[a-z0-9_/.-]+\.(?:jpg|jpeg|webp|png)$/i.test(value.cover)) {
      details.cover = value.cover;
    }
    return details;
  }
}

export function validateEntry(input) {
  if (!input || !Object.hasOwn(sections, input.category)) return { error: "Choose a category." };
  const { category, status } = input;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (!title || title.length > 100) return { error: "Enter a title up to 100 characters." };
  if (!Object.hasOwn(sections[category].statuses, status)) return { error: "Choose a valid status." };
  if (notes.length > 2000) return { error: "Keep notes under 2,001 characters." };

  const entry = { category, status, title, notes };
  try {
    entry.tags = normalizeTags(input.tags);
  } catch (error) {
    return { error: error.message };
  }
  if (artNames.has(input.art)) entry.art = input.art;
  const external = externalDetails(input.external, category);
  if (input.external && !external) return { error: "This entry has an invalid catalog ID." };
  if (external) entry.external = external;
  if (category === "games") {
    const { hours } = input;
    const platform = typeof input.platform === "string" ? input.platform.trim() : "";
    if (platform.length > 50) return { error: "Keep the platform under 51 characters." };
    if (!Number.isFinite(hours) || hours < 0 || hours > 100000) return { error: "Enter valid hours played." };
    const { rating = null, startDate = "", finishDate = "", replayCount = 0, activityAt, lastPlayedAt, playSecondsByMonth = {} } = input;
    if (!validActivityHistory(playSecondsByMonth, category)) return { error: "This game has invalid monthly playtime history." };
    if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) {
      return { error: "Enter a rating from 1 to 10 or leave it blank." };
    }
    if ([startDate, finishDate].some((date) => date !== "" && (typeof date !== "string" || !validDate(date)))) {
      return { error: "Enter valid start and finish dates." };
    }
    if (!Number.isSafeInteger(replayCount) || replayCount < 0) return { error: "Enter a non-negative whole number of replays." };
    if (validTimestamp(activityAt)) entry.activityAt = activityAt;
    const appId = steamAppId({ category, external });
    if (appId) {
      entry.steamAppId = appId;
      if (validTimestamp(lastPlayedAt)) entry.lastPlayedAt = lastPlayedAt;
      if (entry.lastPlayedAt && input.steamHoursTracked === true) entry.steamHoursTracked = true;
    }
    return { entry: { ...entry, platform, hours, rating, startDate, finishDate, replayCount, playSecondsByMonth } };
  }
  if (category === "anime") {
    const { watched, total } = input;
    if (!Number.isInteger(watched) || watched < 0 || watched > 10000) return { error: "Enter a valid episode count." };
    if (total !== null && (!Number.isInteger(total) || total < 1 || total > 10000 || total < watched)) {
      return { error: "Total episodes must be at least the number watched." };
    }
    const {
      rating = null, favorite = false, season = "", year = null, rewatchCount = 0,
      startDate = "", finishDate = "", lastWatchedDate = "", airing = false, releaseWeekday = "", updatedAt, episodesByDate = {},
    } = input;
    const studio = typeof input.studio === "string" ? input.studio.trim() : "";
    if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) {
      return { error: "Enter a rating from 1 to 10 or leave it blank." };
    }
    if (typeof favorite !== "boolean" || typeof airing !== "boolean") return { error: "Choose valid anime flags." };
    if ((season !== "" && !animeSeasons.includes(season))
      || (year !== null && (!Number.isInteger(year) || year < 1900 || year > 9999))) {
      return { error: "Choose a valid season and year." };
    }
    if (studio.length > 100) return { error: "Keep studio names under 101 characters." };
    if (!Number.isSafeInteger(rewatchCount) || rewatchCount < 0) return { error: "Enter a non-negative whole number of rewatches." };
    if ([startDate, finishDate, lastWatchedDate].some((date) => date !== "" && (typeof date !== "string" || !validDate(date)))) {
      return { error: "Enter valid start, finish, and last watched dates." };
    }
    if (releaseWeekday !== "" && !releaseWeekdays.includes(releaseWeekday)) return { error: "Choose a valid release weekday." };
    if (!validActivityHistory(episodesByDate, category)) return { error: "This show has invalid episode history." };
    if (validTimestamp(updatedAt)) entry.updatedAt = updatedAt;
    let genres;
    try {
      genres = normalizeTags(input.genres);
    } catch (failure) {
      return { error: failure.message.replaceAll("tag", "genre").replaceAll("Tag", "Genre") };
    }
    return { entry: {
      ...entry, watched, total, rating, favorite, season, year, studio, genres, rewatchCount,
      startDate, finishDate, lastWatchedDate, airing, releaseWeekday, episodesByDate,
    } };
  }

  const { dueDate, progress } = input;
  const nextAction = typeof input.nextAction === "string" ? input.nextAction.trim() : "";
  if (dueDate !== "" && (typeof dueDate !== "string" || !validDate(dueDate))) return { error: "Enter a valid due date." };
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) return { error: "Enter a whole percentage from 0 to 100." };
  if (nextAction.length > 160) return { error: "Keep the next action under 161 characters." };
  const { tasks, manualProgress, priority, links, blocker, archived, activity } = { ...projectDefaults, ...input };
  if (typeof manualProgress !== "boolean" || typeof archived !== "boolean" || !Object.hasOwn(projectPriorities, priority)) {
    return { error: "Choose a valid progress mode, priority, and archive state." };
  }
  if (archived && status !== "completed") return { error: "Only completed projects can be archived." };
  if (typeof blocker !== "string" || blocker.trim().length > 300) return { error: "Keep the blocker note to 300 characters." };
  if (!Array.isArray(tasks) || tasks.length > projectTaskLimit) return { error: `Use up to ${projectTaskLimit} subtasks.` };
  const taskIds = new Set();
  const checklist = [];
  for (const task of tasks) {
    const title = typeof task?.title === "string" ? task.title.trim() : "";
    if (!title || title.length > 120 || typeof task.done !== "boolean"
      || typeof task.id !== "string" || !/^[a-z0-9-]{1,64}$/.test(task.id) || taskIds.has(task.id)) {
      return { error: "Each subtask needs a unique ID, a title of up to 120 characters, and a completion state." };
    }
    taskIds.add(task.id);
    checklist.push({ id: task.id, title, done: task.done });
  }
  if (!links || typeof links !== "object" || Array.isArray(links)) return { error: "Enter valid project links." };
  const urls = {};
  for (const [key, value] of Object.entries(links)) {
    const url = typeof value === "string" ? value.trim() : null;
    if (!Object.hasOwn(projectLinkTypes, key) || url === null || (url && !projectLink(url))) {
      return { error: "Use an HTTP or HTTPS URL for each project link." };
    }
    if (url) urls[key] = url;
  }
  if (!Array.isArray(activity) || activity.length > projectActivityLimit || activity.some((item) =>
    !validTimestamp(item?.at) || typeof item.text !== "string" || !item.text.trim() || item.text.length > 150)) {
    return { error: "This project has an invalid activity log." };
  }
  const dates = {};
  for (const field of ["createdAt", "updatedAt", "completedAt"]) {
    if (input[field] === undefined) continue;
    if (!validTimestamp(input[field])) return { error: "This project has an invalid timestamp." };
    dates[field] = input[field];
  }
  return { entry: {
    ...entry, dueDate, progress: input.manualProgress === undefined && status === "completed" ? 100 : progress, nextAction,
    tasks: checklist, manualProgress, priority, links: urls, blocker: blocker.trim(), archived,
    activity: activity.map(({ at, text }) => ({ at, text })), ...dates,
  } };
}

export function saveProject(previous, input, now) {
  const { entry, error } = validateEntry({
    ...previous, ...input, art: previous?.art ?? input.art, archived: previous?.archived ?? false,
    activity: previous?.activity ?? [], createdAt: previous?.createdAt, updatedAt: previous?.updatedAt, completedAt: previous?.completedAt,
  });
  if (error) throw new Error(error);
  const blockerError = projectBlocker(entry);
  if (blockerError) throw new Error(blockerError);
  return recordProjectChange(previous, entry, now);
}
