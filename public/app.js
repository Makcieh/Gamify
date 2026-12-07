import { demoEntries } from "./demo.js";
import { externalEntryId, sections, validateEntry } from "./entries.js";
import { icon } from "./icons.js";
import { importBatchSize, importedGames } from "./import-data.js";
import { setupIntegrations } from "./integrations.js";
import { categoryPage, dashboard, escapeHtml, searchPage } from "./views.js";

const storageKey = "gamify.entries.v1";
const main = document.querySelector("#main");
const search = document.querySelector("#search");
const editor = document.querySelector("#editor");
const form = document.querySelector("#entry-form");
const fields = document.querySelector("#editor-fields");
const formError = document.querySelector("#form-error");
const malEntryResult = document.querySelector("#mal-entry-result");
const toast = document.querySelector("#toast");
const storageLabel = document.querySelector("#storage-label");
const headerAdd = document.querySelector(".header-add");
let entries = [];
let mode;
let filter = "all";
let editing = null;
let busy = false;
let returnFocus;
let toastTimer;

for (const element of document.querySelectorAll("[data-icon]")) {
  element.innerHTML = icon(element.dataset.icon);
}

main.addEventListener("error", ({ target }) => {
  if (target.matches("img.steam-cover")) target.remove();
}, true);

document.querySelector(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  main.focus();
  main.scrollIntoView();
});

function currentPage() {
  const page = location.hash.slice(1);
  return Object.hasOwn(sections, page) ? page : "dashboard";
}

function browserEntries() {
  const saved = localStorage.getItem(storageKey);
  if (saved === null) return structuredClone(demoEntries);
  const parsed = JSON.parse(saved);
  if (!Array.isArray(parsed)) throw new Error("The saved workspace could not be read.");
  return parsed;
}

async function api(path, options) {
  const response = await fetch(`/api${path}`, options);
  if (response.status === 204) return;
  if (response.redirected) throw new Error("Your session may have expired. Reload Gamify to sign in again.");
  if (!response.headers.get("Content-Type")?.includes("application/json")) {
    throw new Error("Could not connect to Gamify. Reload the page and try again.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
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

async function persist(id, value) {
  if (mode === "cloud") {
    const method = value ? (id ? "PATCH" : "POST") : "DELETE";
    const options = { method };
    if (value) {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(value);
    }
    const stored = await request(id ? `/${encodeURIComponent(id)}` : "", options);
    entries = applyChange(entries, id, stored);
    return;
  }

  const current = browserEntries();
  const original = current.find((entry) => entry.id === id);
  if (id && !original) throw new Error("This entry was removed in another tab.");
  const newId = externalEntryId(value?.external);
  if (!id && newId && current.some((entry) => entry.id === newId)) throw new Error("This title is already in your library.");
  const stored = value && { ...original, ...value, id: id || newId || crypto.randomUUID() };
  const next = applyChange(current, id, stored);
  localStorage.setItem(storageKey, JSON.stringify(next));
  entries = next;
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
    const current = new Map(browserEntries().map((entry) => [entry.id, entry]));
    const added = [];
    for (const { entry, id, refreshHours } of games) {
      const previous = current.get(id);
      if (!previous) added.push({ ...entry, id });
      else if (refreshHours) current.set(id, { ...previous, hours: entry.hours });
    }
    const next = [...added, ...current.values()];
    localStorage.setItem(storageKey, JSON.stringify(next));
    entries = next;
    render();
  }
  return games.length;
}

async function addAnime(item) {
  const { entry, error } = validateEntry(item);
  if (error) throw new Error(error);
  await persist(null, entry);
  render();
}

function render() {
  if (!mode) return;
  const page = currentPage();
  const query = search.value.trim();
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (!query && link.dataset.nav === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  headerAdd.disabled = busy;
  main.innerHTML = query ? searchPage(entries, query)
    : page === "dashboard" ? dashboard(entries) : categoryPage(page, entries, filter);
}

async function initialize() {
  main.setAttribute("aria-busy", "true");
  headerAdd.disabled = true;
  try {
    const data = await request();
    const saved = data.mode === "cloud" ? data.entries : browserEntries();
    entries = saved;
    mode = data.mode;
    storageLabel.textContent = mode === "cloud" ? "Synced with Cloudflare" : "Saved on this device";
    render();
  } catch (error) {
    storageLabel.textContent = "Storage unavailable";
    main.innerHTML = `<div class="empty-state"><h1>Couldn’t open your workspace</h1><p>${escapeHtml(error.message)}</p><button class="button primary" data-action="retry" type="button">Try again</button></div>`;
  } finally {
    main.setAttribute("aria-busy", "false");
  }
}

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
    return `<div class="form-grid">${status}${field("Platform", "platform", entry?.platform, 'maxlength="50" placeholder="e.g. PC"')}</div>
      ${field("Hours played", "hours", entry?.hours ?? 0, 'type="number" min="0" max="100000" step="any" required')}`;
  }
  if (category === "anime") {
    return `${status}<div class="form-grid">
      ${field("Episodes watched", "watched", entry?.watched ?? 0, 'type="number" min="0" max="10000" required')}
      ${field("Total episodes", "total", entry?.total, 'type="number" min="1" max="10000" placeholder="Unknown"')}
    </div>`;
  }
  return `<div class="form-grid">${status}${field("Due date", "dueDate", entry?.dueDate, 'type="date"')}</div>
    ${field("Progress (%)", "progress", entry?.progress ?? 0, 'type="number" min="0" max="100" required')}
    ${field("Next action", "nextAction", entry?.nextAction, 'maxlength="160" placeholder="What will you do next?"')}`;
}

function setFormError(message = "") {
  formError.textContent = message;
  formError.hidden = !message;
}

function openEditor(category, entry, trigger) {
  editing = entry || null;
  returnFocus = trigger;
  document.querySelector("#editor-title").textContent = entry ? `Edit ${sections[category].singular}` : "Add entry";
  document.querySelector("#delete-entry").hidden = !entry;
  document.querySelector("#mal-entry-actions").hidden = mode !== "cloud" || entry?.external?.source !== "mal";
  malEntryResult.hidden = true;
  fields.innerHTML = `
    ${entry ? "" : selectField("Category", "category", Object.entries(sections).map(([name, details]) => [name, details.label]), category)}
    ${field("Title", "title", entry?.title, 'required maxlength="100" placeholder="Enter a title"')}
    <div id="category-fields" class="category-fields">${categoryFields(category, entry)}</div>
    <label>Notes<textarea name="notes" rows="2" maxlength="2000" placeholder="Optional">${escapeHtml(entry?.notes)}</textarea></label>`;
  setFormError();
  editor.showModal();
  form.elements.title.focus();
}

function readForm() {
  const values = Object.fromEntries(new FormData(form));
  const category = editing?.category || values.category;
  const { status, title, notes } = values;
  const input = { category, status, title, notes };
  if (category === "games") return { ...input, platform: values.platform, hours: Number(values.hours) };
  if (category === "anime") return { ...input, watched: Number(values.watched), total: values.total ? Number(values.total) : null };
  return { ...input, dueDate: values.dueDate, progress: Number(values.progress), nextAction: values.nextAction };
}

function notify(message) {
  clearTimeout(toastTimer);
  toast.hidden = false;
  toast.textContent = message;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function setBusy(value) {
  busy = value;
  for (const button of form.querySelectorAll("button")) button.disabled = value;
}

async function submitChange(value) {
  let saved = false;
  setBusy(true);
  setFormError();
  try {
    await persist(editing?.id, value);
    saved = true;
    notify(value ? (editing ? "Entry updated" : "Entry added") : "Entry deleted");
  } catch (error) {
    setFormError(error.message);
  } finally {
    setBusy(false);
  }
  if (saved) {
    const previousFocus = returnFocus;
    render();
    if (previousFocus?.dataset.id) {
      const id = CSS.escape(previousFocus.dataset.id);
      returnFocus = main.querySelector(`.entry-name[data-id="${id}"]`) || main;
    } else if (!previousFocus?.isConnected) {
      returnFocus = main.querySelector("[data-action=add]") || headerAdd;
    }
    editor.close();
  }
}

form.addEventListener("change", (event) => {
  if (event.target.name === "category") {
    fields.querySelector("#category-fields").innerHTML = categoryFields(event.target.value);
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

async function advance(entry, button) {
  if (busy || !entry || entry.status === "completed" || (entry.total !== null && entry.watched >= entry.total)) return;
  const watched = entry.watched + 1;
  const status = entry.total === watched ? "completed" : "watching";
  const { entry: value, error } = validateEntry({ ...entry, watched, status });
  if (error) {
    notify(error);
    return;
  }

  busy = true;
  button.disabled = true;
  try {
    await persist(entry.id, value);
    notify(status === "completed" ? "Series completed" : "Episode logged");
  } catch (failure) {
    notify(failure.message);
  } finally {
    busy = false;
    render();
    const id = CSS.escape(entry.id);
    const nextButton = main.querySelector(`[data-action="advance"][data-id="${id}"]`);
    (nextButton || main.querySelector(`.entry-name[data-id="${id}"]`) || main).focus();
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
  api, importGames, addAnime,
  hasAnime: (id) => entries.some((entry) => entry.id === id),
  openManual: (trigger) => openEditor("anime", null, trigger),
});

document.addEventListener("click", async (event) => {
  const link = event.target.closest("[data-nav], .brand, .compact-brand, .section-link");
  if (link && search.value) {
    search.value = "";
    filter = "all";
    render();
  }
  const pill = event.target.closest("[data-filter]");
  if (pill) {
    filter = pill.dataset.filter;
    render();
    main.querySelector(`[data-filter="${filter}"]`)?.focus();
  }
  const button = event.target.closest("[data-action]");
  if (!button || busy) return;
  const record = entries.find((entry) => entry.id === button.dataset.id);
  switch (button.dataset.action) {
    case "add": {
      const page = currentPage();
      const category = button.dataset.category || (page === "dashboard" ? "games" : page);
      if (mode && category === "anime") integrations.anime(button);
      else if (mode) openEditor(category, null, button);
      break;
    }
    case "find-anime":
      integrations.anime(button);
      break;
    case "import-games":
      integrations.games(button);
      break;
    case "mal-account":
      await integrations.account(button);
      break;
    case "mal-send":
      await sendToMyAnimeList();
      break;
    case "edit":
      if (record) openEditor(record.category, record, button);
      break;
    case "close":
      editor.close();
      break;
    case "delete":
      if (editing && window.confirm(`Delete “${editing.title}”?`)) await submitChange(null);
      break;
    case "advance":
      await advance(record, button);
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
  const typing = event.target.closest?.("input, textarea, select, [contenteditable]");
  if (event.key === "/" && !typing && !editor.open && !document.querySelector("#integration").open && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    search.focus();
  }
});

window.addEventListener("hashchange", () => {
  filter = "all";
  search.value = "";
  render();
  window.scrollTo(0, 0);
});

window.addEventListener("storage", (event) => {
  if (mode === "browser" && (event.key === storageKey || event.key === null)) {
    entries = browserEntries();
    render();
  }
});

initialize();
const url = new URL(location.href);
const malResult = url.searchParams.get("mal");
if (malResult) {
  url.searchParams.delete("mal");
  history.replaceState(null, "", url);
  notify(malResult === "connected" ? "MyAnimeList connected" : "MyAnimeList could not connect. Try again.");
}
