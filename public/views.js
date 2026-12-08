import { icon } from "./icons.js";
import { isStaleAnime, staleAnimeDays } from "./anime-tracking.js";
import { artNames, sections, steamAppId, steamArtBase, steamCoverUrl, validDate } from "./entries.js";
import { isStaleGame, staleGameDays } from "./game-tracking.js";
import {
  animeProgress, episodesWatched, episodeTotal, gameHours, listOptions,
  normalizeListOptions, projectDueDate, projectDueState, projectProgress, sortAndFilterEntries,
} from "./list-options.js";
import { isStaleProject, projectLink, projectLinkTypes, projectPriorities, projectStatuses, staleProjectDays } from "./project-tracking.js";

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function statusPill(entry) {
  const label = sections[entry.category].statuses[entry.status];
  return `<span class="status-pill status-${entry.status}"><i></i>${label}</span>`;
}

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const playedDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const trackingDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const pageCopy = {
  games: "Keep track of what you’re playing and what’s next.",
  anime: "Track your episodes and pick up where you left off.",
  projects: "See what’s in progress, what’s due, and what comes next.",
};

function addButton(category, label = `Add ${sections[category].singular}`) {
  const action = category === "anime" ? "find-anime" : "add";
  return `<button class="button primary" type="button" data-action="${action}" data-category="${category}">${icon("plus")}${label}</button>`;
}

function openButton(entry, content, className, label = "") {
  return `<button type="button" class="${className}" data-action="edit" data-id="${escapeHtml(entry.id)}"${label ? ` aria-label="${escapeHtml(label)}"` : ""}>${content}</button>`;
}

function sectionLink(category, label = "View all") {
  return `<a class="section-link" href="#${category}" aria-label="${label} · ${sections[category].label}">${label}${icon("arrow")}</a>`;
}

function artwork(entry) {
  if (artNames.has(entry.art)) return `<img src="/art/${entry.art}.jpg" alt="" draggable="false">`;
  const placeholder = `<span class="art-placeholder" aria-hidden="true">${icon(sections[entry.category].icon)}</span>`;
  const appId = steamAppId(entry);
  if (appId) {
    const cover = steamCoverUrl(appId, "header.jpg");
    const capsule = entry.external?.cover;
    const prefix = `${steamArtBase}${appId}/`;
    const fallback = typeof capsule === "string" && capsule !== cover && capsule.startsWith(prefix)
      && steamCoverUrl(appId, capsule.slice(prefix.length));
    return `${placeholder}<img class="steam-cover" src="${cover}"${fallback ? ` data-steam-fallback="${escapeHtml(fallback)}"` : ""} alt="" loading="lazy" decoding="async" draggable="false" referrerpolicy="no-referrer">`;
  }
  if (entry.external?.cover) return `${placeholder}<img class="catalog-cover" src="${escapeHtml(entry.external.cover)}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer">`;
  return placeholder;
}

function progress(value) {
  return `<progress max="100" value="${value}" aria-label="Progress">${value}%</progress>`;
}

function episodeCount(entry) {
  const watched = episodesWatched(entry);
  const total = episodeTotal(entry);
  if (watched === null || (total !== null && watched > total)) return "Progress unknown";
  return total === null ? `${watched} episodes watched` : `${watched} / ${total} episodes`;
}

function episodesProgress(entry) {
  const percent = animeProgress(entry);
  return percent === null ? "" : progress(Math.round(percent));
}

function entryTags(entry) {
  if (!entry.tags?.length) return "";
  return `<div class="entry-tags">${entry.tags.map((tag) => `<span class="entry-tag">${escapeHtml(tag)}</span>`).join("")}</div>`;
}

function gameCard(entry) {
  const hours = gameHours(entry);
  const lastPlayed = Date.parse(entry.lastPlayedAt);
  const tracking = [
    Number.isInteger(entry.rating) ? `<span>Rating ${entry.rating}/10</span>` : "",
    entry.replayCount > 0 ? `<span>${number.format(entry.replayCount)} ${entry.replayCount === 1 ? "replay" : "replays"}</span>` : "",
    ...[["Started", entry.startDate], ["Finished", entry.finishDate]].map(([label, date]) =>
      validDate(date) ? `<span>${label} <time datetime="${date}">${trackingDate.format(new Date(date))}</time></span>` : ""),
  ].join("");
  const stale = isStaleGame(entry, new Date());
  return `
    <article class="media-card game-card">
      ${openButton(entry, `${artwork(entry)}<span class="cover-edit">${icon("edit")}</span>`, "media-cover", `Edit ${entry.title}`)}
      <div class="media-body">
        <div class="media-top">
          ${openButton(entry, escapeHtml(entry.title), "entry-name")}
          ${statusPill(entry)}
        </div>
        <div class="media-meta"><span>${escapeHtml(entry.platform || "Platform unspecified")}</span><span>${icon("clock")}${hours === null ? "Playtime unknown" : `${number.format(hours)} h played`}</span></div>
        ${Number.isFinite(lastPlayed) ? `<div class="media-meta">Last played <time datetime="${escapeHtml(entry.lastPlayedAt)}">${playedDate.format(lastPlayed)}</time></div>` : ""}
        ${tracking ? `<div class="game-tracking">${tracking}</div>` : ""}
        ${entry.notes ? `<p class="game-notes">${escapeHtml(entry.notes)}</p>` : ""}
        ${entryTags(entry)}
        ${stale ? `<span class="game-stale" title="No recorded play activity for more than ${staleGameDays} days">Inactive ${staleGameDays}+ days</span>` : ""}
      </div>
    </article>`;
}

function airingInfo(entry, canAdvance, state) {
  if (!entry.airing) return "";
  const watched = episodesWatched(entry);
  const episode = watched + 1;
  const entryId = escapeHtml(entry.id);
  const checkable = entry.external?.source === "mal" && Number(entry.external.id) > 0 && canAdvance;
  const result = state?.episode === episode ? state : undefined;
  return `<div id="airing-${entryId}" class="anime-airing${result?.available ? " episode-available" : ""}" data-episode="${episode}">
    <div class="anime-airing-label"><span>Airing${entry.releaseWeekday ? ` · ${escapeHtml(entry.releaseWeekday)}` : ""}</span>
      ${checkable ? `<button type="button" class="button secondary episode-button" data-action="check-airing" data-id="${entryId}"
        aria-label="Check for new episodes of ${escapeHtml(entry.title)}" aria-describedby="airing-result-${entryId}"${result?.pending ? ' aria-disabled="true"' : ""}>Check episodes</button>` : ""}</div>
    ${checkable ? `<p id="airing-result-${entryId}" role="status">${escapeHtml(result?.message)}</p>` : ""}
  </div>`;
}

function animeCard(entry, airingState, now) {
  const watched = episodesWatched(entry);
  const limit = entry.total === null ? 10000 : episodeTotal(entry);
  const validProgress = watched !== null && limit !== null && watched <= limit;
  const canAdvance = validProgress && watched < limit;
  const fields = [
    entry.favorite ? "Favorite" : "", Number.isInteger(entry.rating) ? `Rating ${entry.rating}/10` : "",
    [entry.season, entry.year].filter(Boolean).map(escapeHtml).join(" "), escapeHtml(entry.studio),
    entry.rewatchCount > 0 ? `${number.format(entry.rewatchCount)} ${entry.rewatchCount === 1 ? "rewatch" : "rewatches"}` : "",
    ...(entry.genres ?? []).map(escapeHtml),
  ].filter(Boolean);
  const dates = [["Started", entry.startDate], ["Finished", entry.finishDate], ["Last watched", entry.lastWatchedDate]]
    .filter(([, date]) => validDate(date)).map(([label, date]) =>
      `<span>${label} <time datetime="${date}">${trackingDate.format(new Date(date))}</time></span>`);
  const id = escapeHtml(entry.id);
  const title = escapeHtml(entry.title);
  return `
    <article class="media-card anime-card">
      ${openButton(entry, `${artwork(entry)}<span class="cover-edit">${icon("edit")}</span>`, "media-cover", `Edit ${entry.title}`)}
      <div class="media-body">
        <div class="media-top">${openButton(entry, escapeHtml(entry.title), "entry-name")}${statusPill(entry)}</div>
        ${episodesProgress(entry)}
        <div class="episode-controls">
          ${validProgress ? `<button class="button secondary episode-button" type="button" data-action="rewind" data-id="${id}" aria-label="Remove one episode for ${title}"${watched > 0 ? "" : " disabled"}>−</button>` : ""}
          <button class="button secondary episode-button" type="button" data-action="set-episodes" data-id="${id}" aria-label="Set episode progress for ${title}. ${episodeCount(entry)}">${episodeCount(entry)}</button>
          ${validProgress ? `<button class="button secondary episode-button" type="button" data-action="advance" data-id="${id}" aria-label="Log one episode for ${title}"${canAdvance ? "" : " disabled"}>${icon("plus")} Episode</button>` : ""}
        </div>
        ${fields.length ? `<div class="game-tracking">${fields.map((field) => `<span>${field}</span>`).join("")}</div>` : ""}
        ${dates.length ? `<div class="game-tracking">${dates.join("")}</div>` : ""}
        ${entry.notes ? `<p class="game-notes">${escapeHtml(entry.notes)}</p>` : ""}
        ${entryTags(entry)}
        ${airingInfo(entry, canAdvance, airingState)}
        ${isStaleAnime(entry, now) ? `<span class="game-stale">Inactive ${staleAnimeDays}+ days</span>` : ""}
      </div>
    </article>`;
}

function projectDate(entry, now) {
  const due = projectDueDate(entry);
  const state = projectDueState(entry, now);
  if (!due) return '<span class="project-due due-none">No due date</span>';
  const label = { overdue: "Overdue", week: "Due this week" }[state];
  return `<span class="project-due${state ? ` due-${state}` : ""}">
    ${icon("calendar")}${label ? escapeHtml(label) : ""}
    <time datetime="${due}" title="${due}">${shortDate.format(new Date(`${due}T00:00:00Z`))}</time></span>`;
}

function projectDetails(entry, now) {
  const priority = Object.hasOwn(projectPriorities, entry.priority) ? entry.priority : "medium";
  const links = Object.entries(projectLinkTypes).map(([key, label]) => {
    const url = projectLink(entry.links?.[key]);
    const type = { repo: "code", live: "external", design: "layers", docs: "file" }[key];
    return url ? `<a href="${escapeHtml(url)}" class="icon-button" target="_blank" rel="noopener noreferrer"
      aria-label="${label} for ${escapeHtml(entry.title)}" title="${label}">${icon(type)}</a>` : "";
  }).join("");
  return `
    ${entry.nextAction ? `<p>${escapeHtml(entry.nextAction)}</p>` : ""}
    ${entry.status === "blocked" && entry.blocker ? `<p class="project-blocker">${escapeHtml(entry.blocker)}</p>` : ""}
    <div class="project-badges">
      <span class="project-priority priority-${priority}">${projectPriorities[priority]} priority</span>
      ${isStaleProject(entry, now) ? `<span class="game-stale">Inactive ${staleProjectDays}+ days</span>` : ""}
    </div>
    ${entryTags(entry)}
    ${links ? `<div class="project-links">${links}</div>` : ""}`;
}

function projectRow(entry, compact = false, now = new Date()) {
  const percent = projectProgress(entry);
  return `
    <article class="project-row ${compact ? "project-compact" : ""}">
      <span class="project-icon">${icon("folder")}</span>
      <div class="project-text">
        ${openButton(entry, escapeHtml(entry.title), "entry-name")}
        ${compact ? "" : projectDetails(entry, now)}
      </div>
      ${statusPill(entry)}
      <div class="project-progress">${percent === null ? "<span>Unknown</span>" : `${progress(percent)}<span>${percent}%</span>`}</div>
      ${compact ? "" : `<div class="project-date">${projectDate(entry, now)}</div>`}
      ${openButton(entry, icon(compact ? "chevron" : "edit"), "icon-button row-edit", `Edit ${entry.title}`)}
    </article>`;
}

function projectBoard(entries, now) {
  const statuses = ["planned", "in_progress", "blocked", "completed"];
  return `<div class="project-board" aria-label="Projects Kanban board">${statuses.map((status) => {
    const cards = entries.filter((entry) => entry.status === status);
    return `<section class="project-column" data-project-column="${status}" aria-labelledby="project-column-${status}">
      <h2 id="project-column-${status}">${projectStatuses[status]} <span>${cards.length}</span></h2>
      ${cards.map((entry) => {
        const percent = projectProgress(entry);
        return `<article class="project-board-card project-text"${entry.archived ? "" : ' draggable="true"'} data-project-card="${escapeHtml(entry.id)}">
          ${openButton(entry, escapeHtml(entry.title), "entry-name")}
          ${projectDetails(entry, now)}
          <div class="project-date">${projectDate(entry, now)}</div>
          <div class="project-progress">${percent === null ? "<span>Unknown</span>" : `${progress(percent)}<span>${percent}%</span>`}</div>
          ${entry.archived ? "" : `<form class="project-move-form" data-move-form="${escapeHtml(entry.id)}">
            <label>Move to<select data-move-project="${escapeHtml(entry.id)}" aria-label="Move ${escapeHtml(entry.title)} to">
            ${statuses.map((option) => `<option value="${option}"${option === entry.status ? " selected" : ""}>${projectStatuses[option]}</option>`).join("")}
            </select></label>
            <button class="button secondary" type="submit" aria-label="Move ${escapeHtml(entry.title)}" disabled>Move</button>
          </form>`}
        </article>`;
      }).join("") || "<p>No projects</p>"}
    </section>`;
  }).join("")}</div>`;
}

function animeRow(entry) {
  return `
    <article class="watch-row">
      <div class="watch-cover">${artwork(entry)}</div>
      <div class="watch-text">
        ${openButton(entry, escapeHtml(entry.title), "entry-name")}
        <p>${episodeCount(entry)}</p>
        ${episodesProgress(entry)}
      </div>
      ${openButton(entry, icon("chevron"), "icon-button row-edit", `Edit ${entry.title}`)}
    </article>`;
}

function emptyState(title, iconName, action = "", compact = false) {
  const heading = compact ? `<p>${title}</p>` : `<h2>${title}</h2>`;
  return `<div class="empty-state${compact ? " empty-compact" : ""}"><span class="empty-icon">${icon(iconName)}</span>${heading}${action}</div>`;
}

function emptyCategory(category) {
  const details = sections[category];
  return emptyState(category === "anime" ? "Your watchlist is empty" : `No ${details.singular}s yet`,
    details.icon, addButton(category, category === "anime" ? "Add a show" : `Add a ${details.singular}`));
}

function hero(game, gameCount) {
  if (!game) {
    if (gameCount) {
      return `<section class="hero"><div class="hero-content"><h2>Nothing in progress</h2>
        <p>Choose a game and set its status to Playing.</p><a class="button primary" href="#games">Open Game Library${icon("arrow")}</a></div></section>`;
    }
    return `<section class="hero"><div class="hero-content"><h2>Build your game library</h2>
      <p>Add a game to track what you’re playing.</p>${addButton("games", "Add a game")}</div></section>`;
  }
  return `
    <section class="hero">
      <div class="hero-content">
        <span class="hero-label"><i></i> ${game.status === "replaying" ? "Replaying" : "Now playing"}</span>
        <h2>${escapeHtml(game.title)}</h2>
        <p>${escapeHtml(game.notes && game.notes.length <= 75 ? game.notes : game.platform || "Game Library")}</p>
        ${openButton(game, `Track progress${icon("arrow")}`, "button primary hero-button")}
      </div>
      <div class="hero-metadata">${icon("clock")}<span>${number.format(game.hours)} hours played</span></div>
    </section>`;
}

function subPanel(category, items) {
  const details = sections[category];
  const rows = category === "anime" ? items.map(animeRow) : items.map((entry) => projectRow(entry, true));
  return `
    <section class="summary-panel">
      <div class="summary-heading"><h2><span class="panel-icon ${category}-icon">${icon(details.icon)}</span>${details.label}</h2>${sectionLink(category)}</div>
      <div class="summary-body">${rows.join("") || emptyState(category === "anime" ? "No active shows" : "No active projects", details.icon, "", true)}</div>
    </section>`;
}

export function dashboard(entries) {
  const games = entries.filter((entry) => entry.category === "games");
  const anime = entries.filter((entry) => entry.category === "anime" && entry.status !== "completed");
  const projects = entries.filter((entry) => entry.category === "projects" && entry.status !== "completed");
  const playing = games.find((entry) => entry.status === "playing" || entry.status === "replaying");
  return `
    <div class="page-heading category-heading"><div><h1>Dashboard</h1><p>Pick up where you left off.</p></div>
      <button class="button secondary" type="button" data-action="backup">Backup &amp; restore</button>
    </div>
    ${hero(playing, games.length)}
    <section class="library-section">
      <div class="section-heading"><h2>Game Library <span class="count">${games.length}</span></h2>${sectionLink("games")}</div>
      ${games.length ? `<div class="media-grid">${games.slice(0, 3).map(gameCard).join("")}</div>` : emptyCategory("games")}
    </section>
    <div class="summary-grid">
      ${subPanel("anime", anime.slice(0, 2))}
      ${subPanel("projects", projects.slice(0, 2))}
    </div>`;
}

function listToolbar(category, entries, options, resultCount, expanded, total = entries.length) {
  const config = listOptions[category];
  const panelId = `list-filters-${category}`;
  const chips = [];
  if (options.status !== "all") chips.push({ key: "status", group: "Status", label: sections[category].statuses[options.status] });
  const fields = Object.entries(config.filters).map(([key, definition]) => {
    const choices = definition.choices(entries);
    const selected = options.filters[key];
    for (const { value, label } of choices) {
      if (definition.multiple ? selected.includes(value) : selected === value) {
        chips.push({ key, value, group: definition.label, label });
      }
    }
    if (definition.multiple) {
      const checkboxes = choices.map(({ value, label }) =>
        `<label class="list-filter-choice"><input type="checkbox" data-list-filter="${key}" value="${escapeHtml(value)}"${selected.includes(value) ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`);
      return `<fieldset><legend>${definition.label}</legend><div class="list-filter-choices">${checkboxes.join("") || "<p>No options yet</p>"}</div></fieldset>`;
    }
    return `<label class="list-filter-select">${definition.label}
      <span class="select-wrap"><select data-list-filter="${key}"><option value="">Any</option>
        ${choices.map(({ value, label }) => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}
      </select>${icon("chevrondown")}</span>
    </label>`;
  });
  const ascending = options.direction === "asc";
  return `
    <div class="list-tools" data-list-tools="${category}">
      <div class="list-toolbar">
        <label class="list-sort">Sort
          <span class="select-wrap"><select data-list-sort>
            ${Object.entries(config.sorts).map(([key, sort]) => `<option value="${key}"${options.sort === key ? " selected" : ""}>${sort.label}</option>`).join("")}
          </select>${icon("chevrondown")}</span>
        </label>
        <button class="button secondary" type="button" data-list-direction aria-label="${ascending ? "Ascending" : "Descending"} order. Switch to ${ascending ? "descending" : "ascending"}">
          <span aria-hidden="true">${ascending ? "↑" : "↓"}</span> ${ascending ? "Ascending" : "Descending"}
        </button>
        <button class="button secondary" type="button" data-toggle-list-filters aria-expanded="${expanded}" aria-controls="${panelId}">Filters${icon("chevrondown")}</button>
        <p class="list-count" role="status">${resultCount} of ${total} ${total === 1 ? "entry" : "entries"}</p>
      </div>
      <div class="list-filter-panel" id="${panelId}"${expanded ? "" : " hidden"}>${fields.join("")}</div>
      ${chips.length ? `<div class="active-list-filters" role="group" aria-label="Active filters">
        <span>Active filters</span>
        ${chips.map(({ key, value, label, group }) =>
          `<button class="entry-tag" type="button" data-remove-list-filter="${key}" data-list-value="${escapeHtml(value)}" aria-label="Remove ${group} filter ${escapeHtml(label)}">${escapeHtml(label)}${icon("x")}</button>`).join("")}
        <button class="button secondary" type="button" data-clear-list-filters>Clear all</button>
      </div>` : ""}
    </div>`;
}

export function categoryPage(category, allEntries, savedOptions, filtersExpanded = false, airingResults) {
  const details = sections[category];
  const entries = allEntries.filter((entry) => entry.category === category);
  const options = [["all", "All entries"], ...Object.entries(details.statuses)];
  const preferences = normalizeListOptions(category, entries, savedOptions);
  const { status, view, archived } = preferences;
  const count = category === "projects" ? entries.filter((entry) => Boolean(entry.archived) === archived).length : entries.length;
  const now = new Date();
  const visible = sortAndFilterEntries(category, entries, preferences, now);
  let content = count
    ? emptyState("No entries match these filters", details.icon, '<button class="button secondary" type="button" data-clear-list-filters>Clear filters</button>')
    : archived ? emptyState("No archived projects", details.icon, "") : emptyCategory(category);
  if (visible.length) {
    content = category === "projects" ? (view === "board" ? projectBoard(visible, now)
      : `<div class="project-list">${visible.map((entry) => projectRow(entry, false, now)).join("")}</div>`)
      : `<div class="media-grid">${visible.map((entry) => category === "anime" ? animeCard(entry, airingResults?.get(entry.id), now) : gameCard(entry)).join("")}</div>`;
  }
  const integration = {
    games: ["import-games", "Import games"],
    anime: ["mal-account", "MyAnimeList"],
  }[category];
  const integrationButton = integration ? `<button type="button" class="button secondary" data-action="${integration[0]}">${integration[1]}</button>` : "";
  const picker = {
    games: '<button type="button" class="button secondary" data-action="pick-game">Pick my next game</button>',
    anime: '<button type="button" class="button secondary" data-action="pick-anime">Pick something to watch</button>',
  }[category] || "";
  const projectViews = category === "projects" ? `<div class="project-view-toggle" role="group" aria-label="Project view">
    ${[["list", "List"], ["board", "Kanban board"]].map(([id, label]) =>
      `<button class="button secondary" type="button" aria-pressed="${view === id}" data-project-view="${id}">${label}</button>`).join("")}
  </div>` : "";
  return `
    <div class="page-heading category-heading"><div><h1>${details.label}</h1><p>${pageCopy[category]}</p></div><div class="category-actions">
      ${projectViews}${picker}${integrationButton}${addButton(category, category === "anime" ? "Add a show" : undefined)}
    </div></div>
    <div class="filters" aria-label="Filter by status">${options.map(([id, label]) =>
      `<button class="filter${!archived && status === id ? " selected" : ""}" type="button" aria-pressed="${!archived && status === id}" data-filter="${id}">${label}</button>`
    ).join("")}${category === "projects" ? `<button class="filter${archived ? " selected" : ""}" type="button"
      aria-pressed="${archived}" data-project-archive>Archived</button>` : ""}</div>
    ${listToolbar(category, entries, preferences, visible.length, filtersExpanded, count)}
    ${content}`;
}

export function searchPage(entries, query) {
  const needle = query.trim().toLowerCase();
  const matched = entries.filter((entry) =>
    [entry.title, entry.platform, entry.notes, entry.nextAction, sections[entry.category].label, sections[entry.category].statuses[entry.status], ...(entry.tags ?? [])]
      .some((item) => item?.toLowerCase().includes(needle))
  );
  return `
    <div class="page-heading"><div><h1>Search results</h1><p>${matched.length} ${matched.length === 1 ? "entry" : "entries"} matching “${escapeHtml(query.trim())}”</p></div></div>
    ${matched.length ? `<div class="project-list">${matched.map((entry) =>
      `<article class="search-row"><span class="project-icon">${icon(sections[entry.category].icon)}</span><div>
        ${openButton(entry, escapeHtml(entry.title), "entry-name")}<p>${sections[entry.category].label}</p>${entryTags(entry)}
      </div>${statusPill(entry)}${openButton(entry, icon("chevron"), "icon-button row-edit", `Edit ${entry.title}`)}</article>`
    ).join("")}</div>` : emptyState("No matching entries", "search", '<button class="button secondary" type="button" data-action="clear-search">Clear search</button>')}`;
}
