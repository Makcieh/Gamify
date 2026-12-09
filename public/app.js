import { isPolicyPage, workspacePage } from "./account-flow.js";
import { setupAccounts } from "./accounts.js";
import { recordGameHours, steamMonthFormatter } from "./activity-history.js";
import { logAnimeEpisodes, saveAnime } from "./anime-tracking.js";
import { setupAnimeTools } from "./anime-tools.js";
import { setupBackupDialog } from "./backup-dialog.js";
import { createCloudWorkspace, removeCloudWorkspace } from "./cloud-repository.js";
import { setupCloudSyncUi } from "./cloud-sync-ui.js";
import { sameValue } from "./cloud-workspace.js";
import { animeSeasons, externalEntryId, normalizeTags, releaseWeekdays, saveProject, sections, tagKey, validateEntry } from "./entries.js";
import { setupGamePicker } from "./game-picker.js";
import { loadGameArtwork } from "./game-catalog.js";
import { changeCollection, isCollection } from "./game-collections.js";
import { setupCollectionEditor } from "./collection-editor.js";
import { localDate, recordsGameActivity } from "./game-tracking.js";
import { icon } from "./icons.js";
import { importBatchSize, importedGames } from "./import-data.js";
import { setupIntegrations } from "./integrations.js";
import { listOptions, normalizeListOptions } from "./list-options.js";
import { applyMalImport, prepareMalImport } from "./mal-import.js";
import { setupProjectBoard } from "./project-board.js";
import { projectFields, readProjectFields, setupProjectEditor } from "./project-editor.js";
import { buildDetailEditor } from "./detail-editor.js";
import { projectAction, projectStatuses, sameProjectVersion } from "./project-tracking.js";
import { applySteamSync, prepareSteamSync } from "./steam-sync.js";
import { categoryPage, dashboard, entryPreview, escapeHtml, searchPage } from "./views.js";
import { migrateWorkspace, prepareBackupImport } from "./workspace-data.js";
import { createBrowserWorkspace } from "./workspace-repository.js";

const listOptionsKey = "gamify.list-options.v1";
const main = document.querySelector("#main");
const search = document.querySelector("#search");
const preview = document.querySelector("#entry-preview");
const previewContent = preview.querySelector("#entry-preview-content");
const previewMessage = preview.querySelector("#entry-preview-message");
const previewEdit = preview.querySelector("[data-preview-edit]");
const editor = document.querySelector("#editor");
const form = document.querySelector("#entry-form");
const fields = document.querySelector("#editor-fields");
const formError = document.querySelector("#form-error");
const malEntryResult = document.querySelector("#mal-entry-result");
const toast = document.querySelector("#toast");
const toastMessage = document.querySelector("#toast-message");
const undoButton = document.querySelector("#toast-undo");
const storageLabel = document.querySelector("#storage-label");
const headerAdd = document.querySelector(".header-add");
const navCounts = document.querySelectorAll("[data-nav-count]");
const airingResults = new Map();
let entries = [];
let savedLists = [];
let collectionId = "";
function useWorkspace(workspace) {
  entries = workspace?.entries ?? [];
  savedLists = workspace?.savedLists ?? [];
  if (!savedLists.some(list => list.id === collectionId && isCollection(list))) collectionId = "";
}
let dashboardName = "";
let mode;
const deviceWorkspace = createBrowserWorkspace();
let cloudWorkspace;
let cloudReady = false;
let syncStatus;
let scope = 0;
let preferenceKey = listOptionsKey;
let savedListOptions = readListOptions();
let previewEntry;
let previewTrigger;
let editing = null;
let editingTags = [];
let busy = false;
let returnFocus;
let toastTimer;
let deletedEntry;

for (const element of document.querySelectorAll("[data-icon]")) {
  element.innerHTML = icon(element.dataset.icon);
}

function recoverCover({ target }) {
  if (target.matches("img.catalog-cover")) {
    const credit = target.parentElement?.querySelector("[data-art-credit]");
    if (credit) credit.hidden = true;
    target.remove();
    return;
  }
  if (!target.matches("img.steam-cover")) return;
  const { steamFallback } = target.dataset;
  if (steamFallback) {
    delete target.dataset.steamFallback;
    target.src = steamFallback;
  } else {
    target.remove();
  }
}

main.addEventListener("error", recoverCover, true);
preview.addEventListener("error", recoverCover, true);
editor.addEventListener("error", recoverCover, true);

document.querySelector(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  main.focus();
  main.scrollIntoView();
});

function currentPage() {
  const page = location.hash.slice(1);
  return page === "account" || page === "settings" || isPolicyPage(page) ? page : workspacePage(location.hash);
}

function isWorkspacePage(page = currentPage()) {
  return workspacePage(`#${page}`, null) !== null;
}

function readListOptions() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch {
    // Keep the default view when settings are unavailable.
  }
  return {};
}

function updateListOptions(change, focusSelector) {
  const page = currentPage();
  const categoryEntries = entries.filter(({ category }) => category === page);
  const current = normalizeListOptions(page, categoryEntries, savedListOptions[page]);
  savedListOptions[page] = change(current);
  try {
    localStorage.setItem(preferenceKey, JSON.stringify(savedListOptions));
  } catch {
    // Keep the selected options for this visit.
  }
  render();
  main.querySelector(focusSelector)?.focus();
}

async function updateWorkspace(change, options) {
  const generation = scope;
  const next = await (cloudWorkspace || deviceWorkspace).transact(change, options);
  if (generation !== scope) throw new Error("The active workspace changed.");
  if (next) useWorkspace(next);
  return next;
}

async function api(path, options) {
  const generation = scope;
  const authenticated = path !== "/account/config";
  const headers = new Headers(options?.headers);
  if (authenticated) {
    const token = await accounts.accessToken();
    if (generation !== scope) throw new Error("The active workspace changed.");
    if (!token) throw new Error("Sign in to Gamify to use this feature.");
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`/api${path}`, { ...options, headers, redirect: authenticated ? "manual" : "follow" });
  if (response.status === 204) return;
  if (authenticated && generation !== scope) throw new Error("The active workspace changed.");
  if (response.redirected || response.type === "opaqueredirect") {
    throw new Error("Your session may have expired. Reload Gamify to sign in again.");
  }
  if (!response.headers.get("Content-Type")?.includes("application/json")) {
    throw new Error("Could not connect to Gamify. Reload the page and try again.");
  }
  const data = await response.json();
  if (authenticated && generation !== scope) throw new Error("The active workspace changed.");
  if (!response.ok) {
    const error = new Error(data.error || "The request could not be completed.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function request(path = "", options) {
  return api(`/entries${path}`, options);
}

function jsonPost(body) {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function applyChange(items, id, value) {
  if (!id) return [value, ...items];
  return value ? items.map((entry) => entry.id === id ? value : entry) : items.filter((entry) => entry.id !== id);
}

function statusUpdateInput(original, status) {
  if (!original) throw new Error("This entry was removed.");
  const { entry, error } = validateEntry({ ...original, status });
  if (error) throw new Error(error);
  if (entry.category === "projects") entry.expectedUpdatedAt = original.updatedAt ?? null;
  if (entry.category === "games") entry.expectedHours = original.hours;
  return entry;
}

async function persist(id, value, { statusOnly = false } = {}) {
  if (mode === "cloud") {
    if (statusOnly) {
      const original = (await getWorkspace()).entries.find((entry) => entry.id === id);
      if (original?.status === value.status) return;
      value = statusUpdateInput(original, value.status);
    }
    const method = value ? (id ? "PATCH" : "POST") : "DELETE";
    const options = { method };
    if (value) {
      options.headers = { "Content-Type": "application/json" };
      const today = localDate(new Date());
      const fields = { anime: "watchDate", games: "playDate" };
      const field = fields[value.category];
      options.body = JSON.stringify(field ? { ...value, [field]: today } : value);
    }
    const stored = await request(id ? `/${encodeURIComponent(id)}` : "", options);
    const index = value ? -1 : entries.findIndex((entry) => entry.id === id);
    entries = applyChange(entries, id, value ? stored : null);
    if (!value) return { ...stored, index };
    return;
  }

  let deleted;
  await updateWorkspace((current) => {
    const index = current.entries.findIndex((entry) => entry.id === id);
    if (id && index === -1) throw new Error("This entry was removed in another tab.");
    const original = current.entries[index];
    if (statusOnly && original.status === value.status) return current;
    const input = statusOnly ? statusUpdateInput(original, value.status) : value;
    const newId = externalEntryId(input?.external);
    if (!id && newId && current.entries.some((entry) => entry.id === newId)) throw new Error("This title is already in your library.");
    let data = input;
    if (input?.category === "anime") data = saveAnime(original, input, new Date());
    if (input?.category === "projects") {
      if (original && !sameProjectVersion(original, input.expectedUpdatedAt)) {
        throw new Error("This project changed. Reopen it to see the latest details.");
      }
      data = saveProject(original, input, new Date());
    }
    let stored = data && { ...(data.category === "projects" ? {} : original), ...data, id: id || newId || crypto.randomUUID() };
    if (stored?.category === "games") {
      if (original && input.expectedHours !== undefined && original.hours !== input.expectedHours) {
        throw new Error("This game changed. Reopen it to see the latest playtime.");
      }
      // Form validation supplies empty history for new records; edits keep the saved history.
      const { expectedHours, ...game } = stored;
      game.playSecondsByMonth = original?.playSecondsByMonth ?? {};
      stored = recordGameHours(original, game, localDate(new Date()));
    }
    if (stored && recordsGameActivity(original, stored)) stored.activityAt = new Date().toISOString();
    if (!input) deleted = { entry: original, index };
    return { ...current, entries: applyChange(current.entries, id, stored) };
  }, statusOnly ? { wait: true } : undefined);
  return deleted;
}

async function restoreDeleted(deleted) {
  if (mode === "cloud") {
    const restored = await api("/workspace/restore", jsonPost(deleted));
    entries.splice(Math.max(0, deleted.index), 0, restored);
  } else {
    await updateWorkspace((current) => {
      if (current.entries.some(({ id }) => id === deleted.entry.id)) throw new Error("This entry is already in your workspace.");
      const restored = [...current.entries];
      restored.splice(deleted.index, 0, deleted.entry);
      return { ...current, entries: restored };
    });
  }
}

async function importGames(records) {
  const games = importedGames(records);
  if (mode === "cloud") {
    try {
      for (let start = 0; start < games.length; start += importBatchSize) {
        const batch = games.slice(start, start + importBatchSize)
          .map(({ entry, refreshHours }) => ({ ...entry, refreshHours }));
        await api("/import/games", jsonPost({ games: batch }));
      }
    } finally {
      entries = (await request()).entries;
      render();
    }
  } else {
    await updateWorkspace((workspace) => {
      const current = new Map(workspace.entries.map((entry) => [entry.id, entry]));
      const added = [];
      for (const { entry, id, refreshHours } of games) {
        const previous = current.get(id);
        if (!previous) added.push({ ...entry, id });
        else if (refreshHours && previous.hours !== entry.hours) {
          const { steamHoursTracked, ...game } = previous;
          current.set(id, { ...game, hours: entry.hours });
        }
      }
      return { ...workspace, entries: [...added, ...current.values()] };
    });
    render();
  }
  return games.length;
}

async function getWorkspace() {
  if (mode === "cloud") return migrateWorkspace(await request());
  const workspace = (cloudWorkspace || deviceWorkspace).read();
  if (!workspace) throw new Error("Connect to Supabase to load this account’s workspace first.");
  return workspace;
}

async function confirmSteamSync(games, preview) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let result;
  if (mode === "cloud") {
    entries = (await api("/steam/sync", jsonPost({ games, revision: preview.revision, timeZone }))).entries;
  } else {
    result = await updateWorkspace((current) => {
      if (JSON.stringify(current) !== JSON.stringify(preview)) {
        const error = new Error("The library changed. Review the updated Steam preview.");
        error.status = 409;
        throw error;
      }
      const plan = prepareSteamSync(games, current.entries, steamMonthFormatter(timeZone));
      return { ...current, entries: applySteamSync(current.entries, plan) };
    }, { wait: true });
  }
  render();
  return result;
}

async function confirmMalImport(records, preview) {
  let result;
  if (mode === "cloud") {
    entries = (await api("/anime/import", jsonPost({ records, revision: preview.revision }))).entries;
  } else {
    result = await updateWorkspace((current) => {
      if (JSON.stringify(current) !== JSON.stringify(preview)) {
        const error = new Error("The watchlist changed. Review the updated MyAnimeList preview.");
        error.status = 409;
        throw error;
      }
      return { ...current, entries: applyMalImport(current.entries, prepareMalImport(records, current.entries)) };
    }, { wait: true });
  }
  render();
  return result;
}

async function addCatalogEntry(item) {
  const { entry, error } = validateEntry(item);
  if (error) throw new Error(error);
  await persist(null, entry);
  render();
}

function render() {
  refreshEntryPreview();
  const page = currentPage();
  const workspaceRoute = isWorkspacePage(page);
  if (!mode && workspaceRoute) return;
  const totals = { games: 0, anime: 0, projects: 0 };
  for (const { category } of entries) totals[category]++;
  for (const badge of navCounts) {
    badge.hidden = !mode || (Boolean(cloudWorkspace) && !cloudReady);
    badge.textContent = totals[badge.dataset.navCount];
  }
  const query = search.value.trim();
  const toolbar = main.querySelector("[data-list-tools]");
  const filtersExpanded = toolbar?.dataset.listTools === page
    && toolbar.querySelector("[data-toggle-list-filters]").getAttribute("aria-expanded") === "true";
  const expandedCards = toolbar?.dataset.listTools === page
    ? new Set([...main.querySelectorAll("[data-entry-details][open]")].map((details) => details.dataset.entryDetails))
    : undefined;
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (!query && link.dataset.nav === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  for (const link of document.querySelectorAll("[data-policy]")) {
    if (link.dataset.policy === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  headerAdd.disabled = busy || !workspaceRoute || !mode;
  search.disabled = !workspaceRoute;
  if (!workspaceRoute) {
    if (isPolicyPage(page)) main.setAttribute("aria-busy", "false");
    main.innerHTML = accounts.view(page);
    return;
  }
  if (cloudWorkspace && !cloudReady) {
    headerAdd.disabled = true;
    search.disabled = true;
    main.innerHTML = syncStatus?.error || syncStatus?.label === "Offline" ? `<div class="empty-state">
      <h1>Account workspace unavailable</h1><p>${escapeHtml(syncStatus.error || "Connect to load this account’s workspace.")}</p>
      <button class="button primary" type="button" data-action="retry">Try again</button></div>`
      : '<p class="loading" role="status">Loading your account workspace…</p>';
    return;
  }
  main.innerHTML = query ? searchPage(entries, query)
    : page === "dashboard" ? dashboard(entries, new Date(), dashboardName)
      : categoryPage(page, entries, savedListOptions[page], filtersExpanded, airingResults, expandedCards, savedLists, collectionId);
  loadGameArtwork(main);
}

let activeAccount;

async function getLegacyWorkspace() {
  if (!activeAccount?.legacyWorkspace) return;
  try {
    const data = await request();
    if (data.mode === "cloud") return data;
  } catch (error) {
    if (error.status !== 403) throw error;
  }
}

async function initialize() {
  if (cloudWorkspace) {
    await cloudWorkspace.sync(true);
    return;
  }
  const generation = scope;
  main.setAttribute("aria-busy", "true");
  headerAdd.disabled = true;
  try {
    if (activeAccount) {
      const data = await getLegacyWorkspace();
      if (generation !== scope) return;
      if (data) {
        useWorkspace(data);
        mode = "cloud";
        preferenceKey = `${listOptionsKey}:d1:${activeAccount.userId}`;
        savedListOptions = readListOptions();
        storageLabel.textContent = "Synced with Cloudflare";
        render();
        return;
      }
      openCloudWorkspace(activeAccount);
      return;
    }
    useWorkspace(deviceWorkspace.read());
    mode = "browser";
    storageLabel.textContent = "Saved on this device";
    render();
  } catch (error) {
    if (generation !== scope) return;
    storageLabel.textContent = "Storage unavailable";
    if (isWorkspacePage()) {
      main.innerHTML = `<div class="empty-state"><h1>Couldn’t open your workspace</h1><p>${escapeHtml(error.message)}</p><button class="button primary" data-action="retry" type="button">Try again</button></div>`;
    }
  } finally {
    if (generation === scope) main.setAttribute("aria-busy", "false");
  }
}

const openBackup = setupBackupDialog({
  notify,
  getWorkspace,
  planBackup: (current, backup, strategy) => prepareBackupImport(current, backup, strategy, Boolean(cloudWorkspace)),
  async importBackup(backup, strategy, preview) {
    if (mode === "cloud") {
      useWorkspace(await api("/workspace/import", jsonPost({ backup, mode: strategy, revision: preview.revision })));
    } else {
      const result = await updateWorkspace((current) => {
        if (JSON.stringify(current) !== JSON.stringify(preview)) {
          const error = new Error("The workspace changed. Review the backup again.");
          error.status = 409;
          throw error;
        }
        return prepareBackupImport(current, backup, strategy, Boolean(cloudWorkspace));
      }, { kind: strategy, wait: true });
      render();
      return result;
    }
    render();
  },
});

function field(label, name, value = "", attributes = "") {
  return `<label>${label}<input name="${name}" value="${escapeHtml(value)}" ${attributes}></label>`;
}

function selectField(label, name, choices, selected) {
  return `<label>${label}<span class="select-wrap"><select name="${name}">
    ${choices.map(([value, text]) => `<option value="${value}"${selected === value ? " selected" : ""}>${text}</option>`).join("")}
  </select>${icon("chevrondown")}</span></label>`;
}

function categoryFields(category, entry) {
  const selected = sections[category];
  const status = selectField("Status", "status", Object.entries(selected.statuses), entry?.status || selected.defaultStatus);
  if (category === "games") {
    return `<div class="form-grid">${status}${field("Platform", "platform", entry?.platform, 'maxlength="50" placeholder="e.g. PC"')}
      ${field("Hours played", "hours", entry?.hours ?? 0, 'type="number" min="0" max="100000" step="any" required')}
      ${field("Rating (1–10)", "rating", entry?.rating, 'type="number" min="1" max="10" step="1"')}
      ${field("Start date", "startDate", entry?.startDate, 'type="date"')}
      ${field("Finish date", "finishDate", entry?.finishDate, 'type="date"')}
      ${field("Replay count", "replayCount", entry?.replayCount ?? 0, 'type="number" min="0" step="1" required')}
    </div>`;
  }
  if (category === "anime") {
    const options = (choices, placeholder) => [["", placeholder], ...choices.map((choice) => [choice, choice])];
    const flag = (label, name) => `<label class="anime-flag"><input name="${name}" type="checkbox"${entry?.[name] ? " checked" : ""}>${label}</label>`;
    return `<div class="form-grid">${status}
      ${field("Rating (1–10)", "rating", entry?.rating, 'type="number" min="1" max="10" step="1"')}
      ${field("Episodes watched", "watched", entry?.watched ?? 0, 'type="number" min="0" max="10000" required')}
      ${field("Total episodes", "total", entry?.total, 'type="number" min="1" max="10000" placeholder="Unknown"')}
      ${field("Started on", "startDate", entry?.startDate, 'type="date"')}
      ${field("Finished on", "finishDate", entry?.finishDate, 'type="date"')}
      ${field("Last watched", "lastWatchedDate", entry?.lastWatchedDate, 'type="date"')}
      ${field("Rewatch count", "rewatchCount", entry?.rewatchCount ?? 0, 'type="number" min="0" step="1" required')}
      ${selectField("Season", "season", options(animeSeasons, "Unknown"), entry?.season)}
      ${field("Year", "year", entry?.year, 'type="number" min="1900" max="9999" step="1"')}
      ${field("Studio", "studio", entry?.studio, 'maxlength="100"')}
      ${selectField("Release weekday", "releaseWeekday", options(releaseWeekdays, "Unknown"), entry?.releaseWeekday)}
    </div>
    ${field("Genres (comma-separated)", "genres", entry?.genres?.join(", "))}
    <div class="form-grid">${flag("Favorite", "favorite")}${flag("Currently airing", "airing")}</div>`;
  }
  return projectFields(entry, status, field, selectField);
}

function setFormError(message = "") {
  formError.textContent = message;
  formError.hidden = !message;
}

function renderEditorTags() {
  fields.querySelector("#editor-tags").innerHTML = editingTags.map((tag, index) =>
    `<button type="button" class="entry-tag" data-remove-tag="${index}" aria-label="Remove tag ${escapeHtml(tag)}">${escapeHtml(tag)} ${icon("x")}</button>`).join("");
  const included = new Set(editingTags.map(tagKey));
  const suggestions = new Map();
  for (const { tags = [] } of entries) {
    for (const tag of tags) {
      if (!included.has(tagKey(tag))) suggestions.set(tagKey(tag), tag);
    }
  }
  fields.querySelector("#tag-suggestions").innerHTML = [...suggestions.values()].sort((a, b) => a.localeCompare(b))
    .map((tag) => `<option value="${escapeHtml(tag)}"></option>`).join("");
}

function addEditorTag() {
  const input = fields.querySelector("#tag-input");
  try {
    editingTags = normalizeTags([...editingTags, input.value]);
    input.value = "";
    renderEditorTags();
    setFormError();
  } catch (error) {
    setFormError(error.message);
  }
  input.focus();
}

function setPreviewMessage(message = "", error = false) {
  previewMessage.hidden = !message;
  previewMessage.textContent = message;
  previewMessage.classList.toggle("is-error", error);
}

function refreshEntryPreview() {
  if (!preview.open || busy) return;
  const latest = entries.find(({ id }) => id === previewEntry?.id);
  if (!latest) {
    preview.close();
    return;
  }
  if (sameValue(previewEntry, latest)) return;
  const focused = document.activeElement;
  const status = focused?.dataset.previewStatus;
  const closeFocused = previewContent.contains(focused) && focused.hasAttribute("data-preview-close");
  previewEntry = latest;
  previewContent.innerHTML = entryPreview(latest);
  loadGameArtwork(previewContent);
  if (status || closeFocused) {
    (previewContent.querySelector(status ? `[data-preview-status="${status}"]:enabled` : "[data-preview-close]") || previewEdit).focus();
  }
}

function openEntryPreview(entry, trigger) {
  previewEntry = entry;
  previewTrigger = trigger;
  previewContent.innerHTML = entryPreview(entry);
  loadGameArtwork(previewContent);
  previewContent.removeAttribute("aria-busy");
  previewEdit.disabled = false;
  setPreviewMessage();
  preview.showModal();
}

function previewReturnTarget() {
  if (previewTrigger?.isConnected) return previewTrigger;
  return main.querySelector(`.entry-name[data-id="${CSS.escape(previewEntry?.id ?? "")}"]`)
    || main.querySelector('.filter[aria-pressed="true"]') || main;
}

preview.addEventListener("close", () => {
  if (preview.open) return;
  if (!editor.open) previewReturnTarget().focus();
  previewEntry = undefined;
  previewTrigger = undefined;
});

preview.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.hasAttribute("data-preview-close")) {
    preview.close();
    return;
  }
  const entry = entries.find(({ id }) => id === previewEntry?.id);
  if (!entry || busy) return;
  if (button === previewEdit) {
    const trigger = previewReturnTarget();
    preview.close();
    openEditor(entry.category, entry, trigger);
    return;
  }
  const status = button.dataset.previewStatus;
  if (!status || status === entry.status) return;

  const generation = scope;
  busy = true;
  previewEdit.disabled = true;
  previewContent.setAttribute("aria-busy", "true");
  for (const option of previewContent.querySelectorAll("[data-preview-status]")) option.setAttribute("aria-disabled", "true");
  setPreviewMessage("Saving status…");
  let failure;
  try {
    await persist(entry.id, { status }, { statusOnly: true });
  } catch (error) {
    failure = error;
  } finally {
    if (generation === scope) {
      busy = false;
      previewEdit.disabled = false;
      previewContent.removeAttribute("aria-busy");
      for (const option of previewContent.querySelectorAll("[data-preview-status]")) option.removeAttribute("aria-disabled");
      render();
      if (preview.open && previewEntry?.id === entry.id) {
        setPreviewMessage(failure ? failure.message : "Status updated.", Boolean(failure));
      } else {
        notify(failure ? failure.message : "Status updated");
      }
    }
  }
});

function openEditor(category, entry, trigger, { original = entry, full = false } = {}) {
  editing = original || null;
  editingTags = [...(entry?.tags ?? [])];
  returnFocus = trigger;
  const simplified = Boolean(entry) && !full;
  editor.classList.toggle("detail-editor", simplified);
  document.querySelector("#editor-title").textContent = entry ? entry.title : "Add entry";
  document.querySelector("#editor-thumb").hidden = !simplified;
  document.querySelector("#editor-kicker").hidden = !simplified;
  document.querySelector("#save-entry").textContent = entry ? "Save" : "Save entry";
  document.querySelector("#delete-entry").hidden = !entry;
  document.querySelector("#mal-entry-actions").hidden = mode !== "cloud" || entry?.external?.source !== "mal";
  malEntryResult.hidden = true;
  fields.innerHTML = `
    ${entry ? "" : selectField("Category", "category", Object.entries(sections).map(([name, details]) => [name, details.label]), category)}
    ${field("Title", "title", entry?.title, 'required maxlength="100" placeholder="Enter a title"')}
    <div id="category-fields" class="category-fields">${categoryFields(category, entry)}</div>
    <label><span id="notes-label">${category === "projects" ? "Notes" : "Notes or short review"}</span>
      <textarea name="notes" rows="2" maxlength="2000" placeholder="Optional">${escapeHtml(entry?.notes)}</textarea></label>
    <div class="tag-field">
      <label for="tag-input">Tags</label>
      <div id="editor-tags" class="entry-tags"></div>
      <div class="tag-controls">
        <input id="tag-input" name="tagDraft" list="tag-suggestions" maxlength="40" autocomplete="off">
        <button class="button secondary" type="button" data-add-tag>Add tag</button>
      </div>
      <datalist id="tag-suggestions"></datalist>
    </div>`;
  renderEditorTags();
  refreshProjectEditor();
  if (simplified) buildDetailEditor(form, fields, entry, entries, {
    getTags: () => editingTags,
    setTags: (tags) => { editingTags = normalizeTags(tags); renderEditorTags(); },
    showError: setFormError,
    openFull: (name) => {
      const draft = { ...entry, ...readForm(), tags: [...editingTags] };
      openEditor(category, draft, trigger, { original, full: true });
      (name === "tasks" ? fields.querySelector("[data-add-project-task]") : form.elements.namedItem(name))?.focus();
    },
  });
  setFormError();
  editor.showModal();
  if (simplified) loadGameArtwork(editor);
  (simplified ? fields.querySelector('[data-status][aria-pressed="true"]') : form.elements.title)?.focus();
}

function readForm() {
  const values = Object.fromEntries(new FormData(form));
  const category = editing?.category || values.category;
  const { status, title, notes } = values;
  const input = { category, status, title, notes, tags: [...editingTags, values.tagDraft || ""] };
  if (category === "games") return {
    ...input, platform: values.platform, hours: Number(values.hours),
    rating: values.rating ? Number(values.rating) : null, startDate: values.startDate, finishDate: values.finishDate,
    replayCount: Number(values.replayCount),
  };
  if (category === "anime") return {
    ...input, watched: Number(values.watched), total: values.total ? Number(values.total) : null,
    rating: values.rating ? Number(values.rating) : null, favorite: values.favorite === "on", season: values.season,
    year: values.year ? Number(values.year) : null, studio: values.studio, genres: values.genres.split(","),
    rewatchCount: Number(values.rewatchCount), startDate: values.startDate, finishDate: values.finishDate,
    lastWatchedDate: values.lastWatchedDate, airing: values.airing === "on", releaseWeekday: values.releaseWeekday,
  };
  return { ...input, ...readProjectFields(form, values, editing) };
}

const refreshProjectEditor = setupProjectEditor(form, () => busy);

function notify(message, deleted) {
  clearTimeout(toastTimer);
  deletedEntry = deleted;
  toast.hidden = false;
  toastMessage.textContent = message;
  undoButton.hidden = !deleted;
  if (deleted) undoButton.setAttribute("aria-label", `Undo deleting ${deleted.entry.title}`);
  else toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

undoButton.addEventListener("click", async () => {
  if (busy || !deletedEntry) return;
  const deleted = deletedEntry;
  const generation = scope;
  busy = true;
  undoButton.disabled = true;
  try {
    await restoreDeleted(deleted);
    if (generation !== scope) return;
    busy = false;
    render();
    notify("Entry restored");
    (main.querySelector(`.entry-name[data-id="${CSS.escape(deleted.entry.id)}"]`) || main).focus();
  } catch (error) {
    if (generation === scope) notify(error.message, deleted);
  } finally {
    busy = false;
    undoButton.disabled = false;
    if (!undoButton.hidden) undoButton.focus();
  }
});

function setBusy(value) {
  busy = value;
  for (const button of form.querySelectorAll("button")) button.disabled = value;
}

async function submitChange(value) {
  const generation = scope;
  let saved = false;
  setBusy(true);
  setFormError();
  try {
    const deleted = await persist(editing?.id, value);
    if (generation !== scope) return;
    saved = true;
    notify(value ? (editing ? "Entry updated" : "Entry added") : "Entry deleted", deleted);
  } catch (error) {
    if (generation === scope) setFormError(error.message);
  } finally {
    if (generation === scope) setBusy(false);
  }
  if (saved) {
    const previousFocus = returnFocus;
    render();
    if (!value) {
      returnFocus = undoButton;
    } else if (previousFocus?.dataset.id) {
      const id = CSS.escape(previousFocus.dataset.id);
      returnFocus = main.querySelector(`.entry-name[data-id="${id}"]`) || main;
    } else if (!previousFocus?.isConnected) {
      returnFocus = main.querySelector("[data-action=add]") || headerAdd;
    }
    editor.close();
  }
}

form.addEventListener("click", (event) => {
  if (busy) return;
  if (event.target.closest("[data-add-tag]")) addEditorTag();
  const remove = event.target.closest("[data-remove-tag]");
  if (remove) {
    editingTags.splice(Number(remove.dataset.removeTag), 1);
    renderEditorTags();
    fields.querySelector("#tag-input").focus();
  }
});

form.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.target.id !== "tag-input" || event.isComposing) return;
  event.preventDefault();
  if (!busy) addEditorTag();
});

form.addEventListener("change", (event) => {
  if (event.target.name === "category") {
    fields.querySelector("#category-fields").innerHTML = categoryFields(event.target.value);
    fields.querySelector("#notes-label").textContent = event.target.value === "projects" ? "Notes" : "Notes or short review";
    refreshProjectEditor();
    setFormError();
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const { entry, error } = validateEntry(readForm());
  if (error) {
    setFormError(error);
    return;
  }
  if (editing && entry.category === "projects") entry.expectedUpdatedAt = editing.updatedAt ?? null;
  if (editing && entry.category === "games") entry.expectedHours = editing.hours;
  await submitChange(entry);
});

editor.addEventListener("cancel", (event) => {
  if (busy) event.preventDefault();
});
editor.addEventListener("close", () => {
  if (editor.open) return;
  if (returnFocus?.isConnected) returnFocus.focus();
  editing = null;
});

async function saveEpisodes(entry, change) {
  const now = new Date();
  const today = localDate(now);
  let updated;
  try {
    if (mode === "cloud") {
      updated = await api(`/anime/${encodeURIComponent(entry.id)}/progress`, jsonPost({ ...change, today }));
      entries = applyChange(entries, entry.id, updated);
    } else {
      await updateWorkspace((current) => {
        const latest = current.entries.find(({ id }) => id === entry.id);
        if (latest?.category !== "anime") throw new Error("This show was removed from your watchlist.");
        updated = logAnimeEpisodes(latest, change, now, today);
        return { ...current, entries: applyChange(current.entries, entry.id, updated) };
      });
    }
    if (entry.watched !== updated.watched) notify(updated.status === "completed" ? "Series completed" : "Episode progress saved");
  } catch (error) {
    if (error.status === 409 || error.status === 404) entries = (await getWorkspace()).entries;
    throw error;
  }
}

async function stepEpisodes(entry, button) {
  busy = true;
  button.disabled = true;
  const action = button.dataset.action;
  try {
    await saveEpisodes(entry, { step: action === "advance" ? 1 : -1 });
  } catch (error) {
    notify(error.message);
  } finally {
    busy = false;
    render();
    const id = CSS.escape(entry.id);
    const next = main.querySelector(`[data-action="${action}"][data-id="${id}"]`);
    const nextButton = next?.disabled ? main.querySelector(`[data-action="set-episodes"][data-id="${id}"]`) : next;
    (nextButton || main.querySelector(`.entry-name[data-id="${id}"]`) || main).focus();
  }
}

async function checkAiring(entry, button) {
  const episode = entry.watched + 1;
  const id = String(Number(entry.external.id));
  const state = { episode, message: "Checking Jikan…", pending: true };
  airingResults.set(entry.id, state);
  const status = document.getElementById(button.getAttribute("aria-describedby"));
  const region = button.closest(".anime-airing");
  status.textContent = state.message;
  button.setAttribute("aria-disabled", "true");
  try {
    const { available } = await api(`/anime/catalog/${id}/episodes/${episode}`);
    state.message = available ? "New episode available" : `Episode ${episode} isn’t listed as aired yet.`;
    state.available = available;
  } catch (error) {
    state.message = error.message;
  } finally {
    state.pending = false;
    // A list rerender may have replaced the card while the request was pending.
    const current = document.getElementById(region.id);
    if (current?.dataset.episode === String(episode)) {
      current.querySelector("[role=status]").textContent = state.message;
      current.classList.toggle("episode-available", Boolean(state.available));
      current.querySelector("button").removeAttribute("aria-disabled");
    }
  }
}

async function sendToMyAnimeList() {
  if (!editing?.id) return;
  setBusy(true);
  setFormError();
  malEntryResult.hidden = true;
  try {
    await api("/mal/send", jsonPost({ id: editing.id }));
    malEntryResult.textContent = "Saved progress sent to MyAnimeList.";
    malEntryResult.hidden = false;
  } catch (error) {
    setFormError(error.message);
  } finally {
    setBusy(false);
  }
}

const integrations = setupIntegrations({
  api, importGames, getWorkspace, confirmSteamSync, addCatalogEntry, confirmMalImport,
  getScope: () => scope,
  hasEntry: (id) => entries.some((entry) => entry.id === id),
  openManual: (category, trigger) => openEditor(category, null, trigger),
});
const editCollection = setupCollectionEditor(async change => {
  const generation = scope;
  if (mode === "cloud") {
    const result = await api("/games/collections", jsonPost(change));
    if (scope !== generation) return;
    useWorkspace(result);
  } else {
    await updateWorkspace(workspace => ({ ...workspace, savedLists: changeCollection(workspace, change) }), { wait: true });
  }
  collectionId = change.next ? change.id : "";
  render();
}, () => scope);
main.addEventListener("change", event => {
  if (!event.target.matches("[data-collection-select]")) return;
  collectionId = event.target.value;
  render();
  main.querySelector("[data-collection-select]")?.focus();
});
const animeTools = setupAnimeTools({
  getEntries: () => entries,
  async saveEpisodes(entry, change) {
    try {
      await saveEpisodes(entry, change);
    } finally {
      render();
    }
  },
});

const openGamePicker = setupGamePicker({
  getEntries: () => entries,
  async startGame(game) {
    const now = new Date();
    const startDate = localDate(now);
    try {
      if (mode === "cloud") {
        const saved = await api(`/games/${encodeURIComponent(game.id)}/start`, jsonPost({ startDate }));
        entries = applyChange(entries, game.id, saved);
      } else {
        await updateWorkspace((current) => {
          const latest = current.entries.find((entry) => entry.id === game.id);
          if (latest?.category !== "games" || latest.status !== "backlog") {
            const error = new Error("This game is no longer in your backlog. Pick another game.");
            error.status = 409;
            throw error;
          }
          const started = { ...latest, status: "playing", startDate, activityAt: now.toISOString() };
          return { ...current, entries: applyChange(current.entries, game.id, started) };
        });
      }
    } catch (error) {
      if (error.status === 409) {
        entries = (await getWorkspace()).entries;
        render();
      }
      throw error;
    }
    render();
    notify(`Now playing ${game.title}`);
  },
});

async function updateProject(entry, action) {
  const duplicate = action.type === "duplicate";
  let result;
  try {
    if (mode === "cloud") {
      result = await api(`/projects/${encodeURIComponent(entry.id)}/action`, jsonPost(action));
      entries = applyChange(entries, duplicate ? undefined : entry.id, result);
    } else {
      await updateWorkspace((current) => {
        const latest = current.entries.find(({ id, category }) => id === entry.id && category === "projects");
        if (!latest) throw new Error("This project was removed.");
        result = { ...projectAction(latest, action, new Date()), id: duplicate ? crypto.randomUUID() : entry.id };
        return { ...current, entries: applyChange(current.entries, duplicate ? undefined : entry.id, result) };
      });
    }
  } catch (error) {
    if (error.status === 409 || error.status === 404) entries = (await getWorkspace()).entries;
    throw error;
  }
  return result;
}

async function projectEditorAction(type) {
  if (editing?.category !== "projects") return;
  setBusy(true);
  setFormError();
  try {
    const result = await updateProject(editing, { type });
    setBusy(false);
    render();
    returnFocus = main.querySelector(`.entry-name[data-id="${CSS.escape(result.id)}"]`)
      || main.querySelector('.filter[aria-pressed="true"]') || main;
    editor.close();
    notify({ duplicate: "Project duplicated", archive: "Project archived", restore: "Project restored" }[type]);
  } catch (error) {
    setFormError(error.message);
  } finally {
    setBusy(false);
  }
}

setupProjectBoard({
  main, notify, isBusy: () => busy,
  getProject: (id) => entries.find((entry) => entry.category === "projects" && entry.id === id),
  async move(entry, status, blocker) {
    if (busy) throw new Error("Wait for the current change to finish.");
    busy = true;
    try {
      await updateProject(entry, { type: "move", from: entry.status, status, blocker });
      notify(`Moved to ${projectStatuses[status]}`);
    } finally {
      busy = false;
      render();
    }
  },
});

main.addEventListener("change", ({ target }) => {
  const config = listOptions[currentPage()];
  if (!config) return;
  if (target.matches("[data-list-sort]")) {
    const sort = target.value;
    if (Object.hasOwn(config.sorts, sort)) {
      updateListOptions((current) => ({ ...current, sort, direction: config.sorts[sort].direction }), "[data-list-sort]");
    }
  }
  if (!target.matches("[data-list-filter]")) return;
  const { listFilter: key } = target.dataset;
  const { value, checked, type } = target;
  const focus = `[data-list-filter="${key}"]${type === "checkbox" ? `[value="${CSS.escape(value)}"]` : ""}`;
  updateListOptions((current) => {
    const previous = current.filters[key];
    const selected = type !== "checkbox" ? value
      : checked ? [...previous, value] : previous.filter((item) => item !== value);
    return { ...current, filters: { ...current.filters, [key]: selected } };
  }, focus);
});

main.addEventListener("click", ({ target }) => {
  const button = target.closest("button");
  if (!button || !listOptions[currentPage()]) return;
  if (button.hasAttribute("data-project-view")) {
    const view = button.dataset.projectView;
    updateListOptions((current) => ({ ...current, view }), `[data-project-view="${view}"]`);
  } else if (button.hasAttribute("data-project-archive")) {
    updateListOptions((current) => ({ ...current, archived: true, status: "all" }), "[data-project-archive]");
  } else if (button.hasAttribute("data-toggle-list-filters")) {
    const expanded = button.getAttribute("aria-expanded") === "true";
    button.setAttribute("aria-expanded", String(!expanded));
    document.getElementById(button.getAttribute("aria-controls")).hidden = expanded;
  } else if (button.hasAttribute("data-list-direction")) {
    updateListOptions((current) => ({ ...current, direction: current.direction === "asc" ? "desc" : "asc" }), "[data-list-direction]");
  } else if (button.hasAttribute("data-clear-list-filters")) {
    updateListOptions((current) => ({ ...current, status: "all", filters: {} }), currentPage() === "projects"
      ? '.filter[aria-pressed="true"]' : '[data-filter="all"]');
  } else if (button.hasAttribute("data-remove-list-filter")) {
    const { removeListFilter: key, listValue: value } = button.dataset;
    if (key === "status") {
      updateListOptions((current) => ({ ...current, status: "all" }), '[data-filter="all"]');
    } else {
      updateListOptions((current) => {
        const filter = current.filters[key];
        const selected = Array.isArray(filter) ? filter.filter((item) => item !== value) : "";
        return { ...current, filters: { ...current.filters, [key]: selected } };
      }, "[data-toggle-list-filters]");
    }
  }
});

document.addEventListener("click", async (event) => {
  const link = event.target.closest("[data-nav], .brand, .compact-brand");
  if (link && search.value) {
    search.value = "";
    render();
  }
  const pill = event.target.closest("[data-filter]");
  if (pill) {
    const status = pill.dataset.filter;
    updateListOptions((current) => ({ ...current, status, ...(currentPage() === "projects" && { archived: false }) }), `[data-filter="${status}"]`);
  }
  const button = event.target.closest("[data-action]");
  if (!button || busy) return;
  const record = entries.find((entry) => entry.id === button.dataset.id);
  switch (button.dataset.action) {
    case "new-collection":
    case "edit-collection":
      editCollection(button.dataset.action === "edit-collection" ? savedLists.find(list => list.id === collectionId) : null,
        entries.filter(entry => entry.category === "games"), button);
      break;
    case "add": {
      const page = currentPage();
      const category = button.dataset.category || (page === "dashboard" ? "games" : page);
      if (mode && (category === "anime" || (category === "games" && (page === "games" || button.dataset.category)))) integrations.searchCatalog(category, button);
      else if (mode) openEditor(category, null, button);
      break;
    }
    case "find-anime":
      integrations.searchCatalog("anime", button);
      break;
    case "import-games":
      integrations.games(button);
      break;
    case "pick-game":
      openGamePicker(button);
      break;
    case "pick-anime":
      animeTools.pick(button);
      break;
    case "backup":
      openBackup(button);
      break;
    case "mal-account":
      await integrations.account(button);
      break;
    case "mal-send":
      await sendToMyAnimeList();
      break;
    case "preview":
      if (record) openEntryPreview(record, button);
      break;
    case "duplicate-project":
    case "archive-project":
    case "restore-project":
      await projectEditorAction(button.dataset.action.split("-")[0]);
      break;
    case "close":
      editor.close();
      break;
    case "delete":
      if (editing && window.confirm(`Delete “${editing.title}”?`)) await submitChange(null);
      break;
    case "advance":
    case "rewind":
      if (record?.category === "anime") await stepEpisodes(record, button);
      break;
    case "set-episodes":
      if (record?.category === "anime") animeTools.episodes(record, button);
      break;
    case "check-airing":
      if (record?.category === "anime" && button.getAttribute("aria-disabled") !== "true") await checkAiring(record, button);
      break;
    case "clear-search":
      search.value = "";
      render();
      search.focus();
      break;
    case "retry":
      await initialize();
      break;
  }
});

search.addEventListener("input", render);
search.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && search.value) {
    search.value = "";
    render();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")
    || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.repeat) return;
  if (!isWorkspacePage()) return;
  if (event.key === "/") {
    event.preventDefault();
    search.focus();
  }
  if (event.key.toLowerCase() === "n" && mode && !busy) {
    event.preventDefault();
    headerAdd.click();
  }
});

window.addEventListener("hashchange", () => {
  if (preview.open) preview.close();
  search.value = "";
  accounts.routeChanged();
  render();
  if (cloudWorkspace && syncStatus) cloudUi.update(cloudWorkspace, cloudWorkspace.read(), syncStatus);
  window.scrollTo(0, 0);
  if (!isWorkspacePage()) main.focus();
});

window.addEventListener("storage", (event) => {
  if (cloudWorkspace && (event.key === cloudWorkspace.key || event.key === null)) {
    cloudWorkspace.updateFromStorage();
    if (syncStatus?.pending) void cloudWorkspace.sync();
  }
  if (mode === "browser" && (event.key === deviceWorkspace.key || event.key === null)) {
    try {
      useWorkspace(deviceWorkspace.read());
      render();
    } catch (error) {
      notify(error.message);
    }
  }
});

const cloudUi = setupCloudSyncUi({ readLocal: () => deviceWorkspace.read(false), notify });

function changeWorkspace(account) {
  scope++;
  activeAccount = account;
  cloudWorkspace?.stop();
  cloudWorkspace = undefined;
  cloudReady = false;
  syncStatus = undefined;
  useWorkspace(null);
  for (const badge of navCounts) badge.hidden = true;
  search.value = "";
  airingResults.clear();
  busy = false;
  editing = null;
  returnFocus = undefined;
  deletedEntry = undefined;
  toast.hidden = true;
  clearTimeout(toastTimer);
  undoButton.hidden = true;
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  fields.replaceChildren();
  document.querySelector("#integration-content").replaceChildren();
  cloudUi.update(null);
  mode = undefined;
  if (!account) {
    preferenceKey = listOptionsKey;
    savedListOptions = readListOptions();
  }
  if (isWorkspacePage()) {
    main.innerHTML = '<p class="loading" role="status">Loading your workspace…</p>';
  }
  void initialize();
}

function openCloudWorkspace(account) {
  const repo = createCloudWorkspace({
    client: account.client, account: account.userId, project: account.project,
    onChange(workspace, status) {
      if (cloudWorkspace !== repo) return;
      const changed = cloudReady !== Boolean(workspace) || !sameValue(entries, workspace?.entries ?? []) || !sameValue(savedLists, workspace?.savedLists ?? [])
        || (!workspace && syncStatus?.label !== status.label);
      useWorkspace(workspace);
      cloudReady = Boolean(workspace);
      syncStatus = status;
      storageLabel.textContent = "Supabase workspace";
      if (changed && isWorkspacePage()) render();
      cloudUi.update(repo, workspace, status);
    },
    onIssue: (text) => { if (cloudWorkspace === repo) notify(text); },
  });
  cloudWorkspace = repo;
  preferenceKey = repo.key + ":list-options";
  savedListOptions = readListOptions();
  mode = "supabase";
  storageLabel.textContent = "Loading account workspace…";
  if (isWorkspacePage()) render();
  repo.begin();
}

window.addEventListener("online", () => { void cloudWorkspace?.sync(true); });
window.addEventListener("offline", () => cloudWorkspace?.updateFromStorage());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void cloudWorkspace?.sync(true);
});
setInterval(() => {
  if (document.visibilityState === "visible") void cloudWorkspace?.sync(true);
}, 30000);

const accounts = setupAccounts({
  main, api, render, notify, onWorkspaceSession: changeWorkspace,
  onDisplayName(name) {
    dashboardName = name;
    const greetingName = main.querySelector("[data-dashboard-name]");
    if (greetingName) greetingName.textContent = name ? `, ${name}` : "";
  },
  async readAccountWorkspace({ userId, project }) {
    const generation = scope;
    if (activeAccount?.userId !== userId || activeAccount.project !== project) throw new Error("The active workspace changed.");
    const repo = cloudWorkspace ?? createCloudWorkspace({ client: activeAccount.client, account: userId, project });
    const [data, legacy] = await Promise.all([repo.exportData(), getLegacyWorkspace()]);
    if (generation !== scope) throw new Error("The active workspace changed.");
    return { ...data, legacyWorkspace: legacy ? migrateWorkspace(legacy) : undefined };
  },
  async clearAccountWorkspace({ userId, project }) {
    await removeCloudWorkspace(project, userId);
    localStorage.removeItem(`${listOptionsKey}:d1:${userId}`);
  },
});
if (isPolicyPage(currentPage())) render();
void accounts.initialize().finally(() => { if (!scope) void initialize(); });
const url = new URL(location.href);
const malResult = url.searchParams.get("mal");
if (malResult) {
  url.searchParams.delete("mal");
  history.replaceState(null, "", url);
  notify(malResult === "connected" ? "MyAnimeList connected" : "MyAnimeList could not connect. Try again.");
}
