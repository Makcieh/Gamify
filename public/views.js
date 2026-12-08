import { icon } from "./icons.js";
import { dashboardData } from "./dashboard-data.js";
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

function projectRow(entry, now) {
  const percent = projectProgress(entry);
  return `
    <article class="project-row">
      <span class="project-icon">${icon("folder")}</span>
      <div class="project-text">
        ${openButton(entry, escapeHtml(entry.title), "entry-name")}
        ${projectDetails(entry, now)}
      </div>
      ${statusPill(entry)}
      <div class="project-progress">${percent === null ? "<span>Unknown</span>" : `${progress(percent)}<span>${percent}%</span>`}</div>
      <div class="project-date">${projectDate(entry, now)}</div>
      ${openButton(entry, icon("edit"), "icon-button row-edit", `Edit ${entry.title}`)}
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

function emptyState(title, iconName, action = "") {
  return `<div class="empty-state"><span class="empty-icon">${icon(iconName)}</span><h2>${title}</h2>${action}</div>`;
}

function emptyCategory(category) {
  const details = sections[category];
  return emptyState(category === "anime" ? "Your watchlist is empty" : `No ${details.singular}s yet`,
    details.icon, addButton(category, category === "anime" ? "Add a show" : `Add a ${details.singular}`));
}

const chartMonth = new Intl.DateTimeFormat(undefined, { month: "short" });
const fullChartMonth = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const dashboardCategories = { games: "Game", anime: "Anime", projects: "Project" };
const dashboardPreviewLength = 4;

function dashboardEntry(entry, reasons = []) {
  const { category } = entry;
  const section = sections[category];
  const amount = category === "games" ? gameHours(entry) : projectProgress(entry);
  const due = category === "projects" ? projectDueDate(entry) : null;
  const progressText = category === "anime" ? episodeCount(entry) : amount === null ? "Progress unknown"
    : category === "games" ? `${number.format(amount)} h played` : `${amount}%`;
  const art = reasons.length || category === "projects" ? icon(section.icon) : artwork(entry);
  const badges = reasons.map(({ label, tone, date }) => `<span class="dashboard-reason reason-${tone}">${label}
    ${date ? `<time datetime="${date}">${shortDate.format(new Date(date))}</time>` : ""}</span>`).join("");
  const indicator = {
    games: `<span class="dashboard-resume">Resume playing ${icon("arrow")}</span>`,
    anime: category === "anime" ? episodesProgress(entry) : "",
    projects: category === "projects" && amount !== null ? progress(amount) : "",
  }[category];
  return `<li>${openButton(entry, `
    <span class="dashboard-thumb dashboard-${category}" aria-hidden="true">${art}</span>
    <span class="dashboard-entry-text"><strong>${escapeHtml(entry.title)}</strong>
      <span class="dashboard-entry-meta">${dashboardCategories[category]}${badges ? "" : ` · ${progressText}${due ? ` · due <time datetime="${due}">${shortDate.format(new Date(due))}</time>` : ""}`}</span>
      ${badges ? `<span class="dashboard-reasons">${badges}</span>` : indicator}
    </span>`, `entry-name dashboard-entry${badges ? " dashboard-entry-alert" : ""}`)}</li>`;
}

function dashboardList(id, heading, items, empty) {
  const isActive = id === "dashboard-active";
  const rows = items.slice(0, dashboardPreviewLength);
  const remaining = items.slice(dashboardPreviewLength);
  return `<section class="dashboard-panel dashboard-queue" aria-labelledby="${id}">
    <h2 id="${id}">${heading}${isActive || items.length ? ` <span class="count">${items.length}${isActive ? " active" : ""}</span>` : ""}</h2>
    ${rows.length ? `<ul class="dashboard-entries">${rows.join("")}</ul>` : empty}
    ${remaining.length ? `<details class="dashboard-more"><summary>Show ${remaining.length} more</summary>
      <ul class="dashboard-entries">${remaining.join("")}</ul></details>` : ""}
  </section>`;
}

function playtimeChart(months) {
  const max = Math.max(...months.map(({ hours }) => hours));
  return `<section class="dashboard-panel dashboard-playtime" aria-labelledby="dashboard-playtime">
    <h3 id="dashboard-playtime">Game hours by month</h3>
    <p class="dashboard-caption">Last six months</p>
    ${max ? `<ul class="dashboard-monthly">${months.map(({ key, date, hours }) => {
      const amount = hours > 0 && hours < 0.05 ? "&lt;0.1" : number.format(hours);
      const height = hours > 0 ? Math.max(2, hours / max * 100) : 0;
      return `<li data-month="${key}">
        <span class="dashboard-month-value">${hours ? `${amount} h` : "0 h"}</span>
        <span class="dashboard-month-bar" aria-hidden="true"><i style="--bar-size:${height}%"></i></span>
        <time datetime="${key}" aria-label="${escapeHtml(fullChartMonth.format(date))}">${escapeHtml(chartMonth.format(date))}</time>
      </li>`;
    }).join("")}</ul>` : `
      <div class="dashboard-ghost-chart" aria-hidden="true">${months.map(() => "<span></span>").join("")}</div>
      <div class="dashboard-chart-empty"><p>No playtime logged yet.</p><button class="button secondary" type="button" data-action="import-games">Import games</button></div>`}
  </section>`;
}

function genreChart({ tagged, total, genres }) {
  const max = genres[0]?.count;
  const genreRow = ({ label, count }) => `<li>
    <span>${escapeHtml(label)}</span><strong>${count}</strong>
    <span class="dashboard-genre-bar" aria-hidden="true"><i style="--bar-size:${count / max * 100}%"></i></span></li>`;
  return `<section class="dashboard-panel" aria-labelledby="dashboard-genres">
    <h3 id="dashboard-genres">Anime genres</h3>
    <p class="dashboard-caption">${tagged} of ${total} ${total === 1 ? "show" : "shows"} ${tagged === 1 ? "has" : "have"} recorded genres</p>
    ${max ? `<ul class="dashboard-genres">${genres.slice(0, 4).map(genreRow).join("")}</ul>`
      : '<p class="dashboard-empty">Add genres to a show to see the breakdown.</p>'}
    ${genres.length > 4 ? `<details class="dashboard-more"><summary>Show ${genres.length - 4} more genres</summary>
      <ul class="dashboard-genres">${genres.slice(4).map(genreRow).join("")}</ul></details>` : ""}
  </section>`;
}

export function dashboard(entries, now = new Date(), displayName = "") {
  const data = dashboardData(entries, now);
  const { active, attention, backlog, tracked, completed, episodesThisWeek, completedProjectsThisMonth } = data;
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const completion = tracked ? Math.round(completed * 100 / tracked) : 0;
  const backlogSize = Object.values(backlog).reduce((sum, count) => sum + count, 0);
  const backlogTrack = `<div class="dashboard-backlog-track" aria-hidden="true">
    ${Object.entries(backlog).filter(([, count]) => count > 0).map(([category, count]) =>
      `<i class="backlog-${category}" style="flex-grow:${count}"></i>`).join("")}
  </div>`;
  const stats = [
    ["completion", "Completion rate", tracked ? `${completion}%` : "—", `${completed} of ${tracked} tracked ${tracked === 1 ? "entry" : "entries"}`, progress(completion)],
    ["backlog", "Backlog size", backlogSize,
      `${backlog.games} ${backlog.games === 1 ? "game" : "games"} · ${backlog.anime} anime · ${backlog.projects} ${backlog.projects === 1 ? "project" : "projects"}`, backlogTrack],
    ["episodes", "Episodes watched", episodesThisWeek, "Logged since Monday"],
    ["projects", "Projects completed", completedProjectsThisMonth, "Recorded this month"],
  ];
  return `
    <div class="page-heading dashboard-heading"><div>
      <h1>${greeting}<span data-dashboard-name>${displayName ? `, ${escapeHtml(displayName)}` : ""}</span></h1>
      <p>${active.length ? `${active.length} ${active.length === 1 ? "thing" : "things"} in progress. Pick up where you left off.` : "Track what you’re playing, watching, and working on."}</p>
    </div>
      <button class="button secondary" type="button" data-action="backup">Backup &amp; restore</button>
    </div>
    <div class="dashboard-grid dashboard-overview">
      ${dashboardList("dashboard-active", "Continue", active.map((entry) => dashboardEntry(entry)),
        '<p class="dashboard-empty">Nothing is in progress right now.</p>')}
      ${dashboardList("dashboard-attention", "Needs attention", attention.map(({ entry, reasons }) => dashboardEntry(entry, reasons)),
        `<div class="dashboard-empty dashboard-clear"><span aria-hidden="true">${icon("check")}</span><p>All clear. Nothing is overdue.</p></div>`)}
    </div>
    <section class="dashboard-stats" aria-labelledby="dashboard-stats">
      <h2 id="dashboard-stats">Workspace stats</h2>
      <dl class="dashboard-metrics">${stats.map(([key, label, value, detail, track = ""]) => `<div class="dashboard-metric" data-stat="${key}">
        <dt>${label}</dt><dd><strong>${value}</strong><div class="dashboard-metric-detail">${track}<small>${detail}</small></div></dd>
      </div>`).join("")}</dl>
      <div class="dashboard-grid dashboard-charts">${playtimeChart(data.monthlyPlaytime)}${genreChart(data.animeGenres)}</div>
    </section>`;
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
      : `<div class="project-list">${visible.map((entry) => projectRow(entry, now)).join("")}</div>`)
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
