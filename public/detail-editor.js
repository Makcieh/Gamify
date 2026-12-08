import { sections, tagKey } from "./entries.js";
import { localDate } from "./game-tracking.js";
import { icon } from "./icons.js";
import { artwork, coverTint, quickStatuses } from "./views.js";

const hoursFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, action, className = "button secondary") {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

// Move the existing named form controls into panels so Save and validation read the same draft.
export function buildDetailEditor(form, fields, entry, entries, { getTags, setTags, showError, openFull }) {
  const input = name => form.elements.namedItem(name);
  const label = name => input(name).closest("label");
  const root = element("div", "edit-panels");
  fields.append(root);
  const thumb = document.querySelector("#editor-thumb");
  thumb.dataset.coverTint = coverTint(entry);
  thumb.innerHTML = entry.category === "projects" ? icon("folder") : artwork(entry);
  const panels = [];
  const refreshers = [];
  const refresh = () => refreshers.forEach(update => update());

  function expand(current) {
    for (const panel of panels) {
      const open = panel === current;
      panel.body.hidden = !open;
      panel.toggle.setAttribute("aria-expanded", String(open));
      panel.section.classList.toggle("expanded", open);
    }
    refresh();
  }
  function row(key, title, summary, ...nodes) {
    const section = element("section", "edit-row");
    const body = element("div", "edit-row-body");
    body.id = "edit-panel-" + key;
    body.hidden = true;
    body.append(...nodes);
    const toggle = button("", () => expand(body.hidden ? panel : null), "edit-row-toggle");
    toggle.setAttribute("aria-controls", body.id);
    toggle.setAttribute("aria-expanded", "false");
    const value = element("span", "edit-summary");
    const arrow = element("span", "edit-arrow", "›");
    arrow.setAttribute("aria-hidden", "true");
    toggle.append(element("span", "", title), value, arrow);
    section.append(toggle, body);
    root.append(section);
    const panel = { section, toggle, body };
    panels.push(panel);
    refreshers.push(() => { value.textContent = body.hidden ? summary() : "Done"; });
    return panel;
  }
  function write(name, value) {
    input(name).value = value;
    input(name).dispatchEvent(new Event("change", { bubbles: true }));
    refresh();
  }
  function choices(items, selected, choose, className = "") {
    const group = element("div", "edit-choices " + className);
    for (const [key, text] of items) {
      const chip = button(text, () => { choose(key); refresh(); });
      refreshers.push(() => chip.setAttribute("aria-pressed", String(selected(key))));
      group.append(chip);
    }
    return group;
  }
  const category = entry.category;
  const statuses = sections[category].statuses;
  const primary = quickStatuses[category];
  const extra = Object.keys(statuses).filter(value => !primary.includes(value));
  const statusField = label("status");
  statusField.hidden = true;
  root.append(statusField);
  let blockerPanel;
  function statusGrid(keys) {
    const grid = choices(keys.map(key => [key, statuses[key]]), key => input("status").value === key, key => {
      if (entry.archived) return;
      write("status", key);
      if (key === "blocked" && blockerPanel && !input("blocker").value.trim()) {
        expand(blockerPanel);
        blockerPanel.body.querySelector("button")?.focus();
      }
    }, "edit-status-grid");
    [...grid.children].forEach((node, i) => {
      node.dataset.status = keys[i];
      if (entry.archived) node.setAttribute("aria-disabled", "true");
    });
    return grid;
  }
  root.append(statusGrid(primary));
  if (extra.length) {
    const grid = statusGrid(extra);
    grid.id = "edit-more-statuses";
    grid.hidden = !extra.includes(entry.status);
    const more = button("More statuses ▾", () => {
      grid.hidden = !grid.hidden;
      more.setAttribute("aria-expanded", String(!grid.hidden));
    }, "edit-link");
    more.setAttribute("aria-expanded", String(!grid.hidden));
    more.setAttribute("aria-controls", grid.id);
    root.append(more, grid);
  }

  const anime = category === "anime";
  const project = category === "projects";
  const name = project ? "progress" : anime ? "watched" : "hours";
  const primaryLabel = project ? "Progress" : anime ? "Episodes watched" : "Hours played";
  const step = project ? 10 : anime ? 1 : 0.25;
  const native = input(name);
  const manual = input("manualProgress");
  function current() {
    if (project && !manual.checked) {
      const tasks = [...form.querySelectorAll("[data-task-done]")];
      return tasks.length ? Math.round(100 * tasks.filter(node => node.checked).length / tasks.length) : 0;
    }
    return Number(native.value);
  }
  const maximum = () => project ? 100 : anime ? Number(input("total").value) || 10000 : 100000;
  const display = () => project ? current() + "%" : anime
    ? [current(), input("total").value].filter(value => value !== "").join(" / ") : hoursFormat.format(current()) + " h";
  function setAmount(value) {
    if (project && !manual.checked) {
      manual.checked = true;
      manual.dispatchEvent(new Event("change", { bubbles: true }));
    }
    write(name, Math.min(maximum(), Math.max(0, value)));
  }
  const minus = button(project ? "−10" : "−", () => setAmount(current() - step));
  const plus = button(project ? "+10" : anime ? "+1" : "+", () => setAmount(current() + step), "button primary");
  minus.setAttribute("aria-label", "Decrease " + primaryLabel.toLowerCase() + " by " + step);
  plus.setAttribute("aria-label", "Increase " + primaryLabel.toLowerCase() + " by " + step);
  const amount = element("strong");
  amount.setAttribute("aria-live", "polite");
  const center = element("div");
  center.append(amount, element("small", "", project ? "complete" : anime ? "episodes" : "15 min per step"));
  const stepper = element("div", "edit-stepper");
  stepper.append(minus, center, plus);
  const first = row(name, primaryLabel, display, stepper);
  const nativeLabel = label(name);
  nativeLabel.hidden = true;
  if (!project) first.body.append(nativeLabel);
  refreshers.push(() => { amount.textContent = display(); });
  if (anime || project) {
    const bar = element("progress");
    bar.setAttribute("aria-label", primaryLabel);
    refreshers.push(() => {
      bar.max = maximum();
      bar.value = current();
      bar.hidden = anime && !input("total").value;
    });
    first.body.append(bar);
  }
  if (project) {
    first.body.append(choices([25, 50, 75, 100].map(n => [n, n + "%"]), n => current() === n, setAmount));
  } else if (anime) {
    first.body.append(button("Mark as finished", () => {
      if (input("total").value) setAmount(maximum());
      write("status", "completed");
    }, "edit-link"));
  }
  function namedRow(name, title, empty = "Not set") {
    return row(name, title, () => input(name).selectedOptions?.[0]?.textContent || input(name).value || empty, label(name));
  }
  function optionsRow(name, title, values, fallback) {
    const control = label(name);
    control.hidden = true;
    return row(name, title, () => input(name).value || fallback, control,
      choices(values, key => input(name).value === key, key => write(name, input(name).value === key ? "" : key),
        name === "rating" ? "edit-ratings" : ""));
  }
  function dates(names) {
    const panel = row("dates", project ? "Due date" : "Dates", () => names.map(key => input(key).value).filter(Boolean).join(" · ") || "Not set");
    for (const key of names) {
      const control = label(key);
      const shortcuts = element("div", "edit-choices");
      for (const [caption, offset] of [["Today", 0], ["Yesterday", -1]]) {
        shortcuts.append(button(caption, () => {
          const day = new Date();
          day.setDate(day.getDate() + offset);
          write(key, localDate(day));
        }));
      }
      shortcuts.append(button("Pick date", () => {
        input(key).focus();
        input(key).showPicker?.();
      }));
      panel.body.append(control, shortcuts);
    }
  }
  if (!project) {
    optionsRow("rating", "Rating", Array.from({ length: 10 }, (_, i) => [String(i + 1), String(i + 1)]), "Not rated");
    if (!anime) {
      const platforms = new Set([entry.platform, ...entries.map(item => item.platform), "PC", "Steam", "PlayStation", "Xbox", "Switch"].filter(Boolean));
      const panel = optionsRow("platform", "Platform", [...platforms].map(p => [p, p]), "Not set");
      panel.body.append(button("Custom platform", () => openFull("platform"), "edit-link"));
    }
    if (anime) {
      row("season", "Season & air day", () => [input("season").value, input("year").value, input("releaseWeekday").value].filter(Boolean).join(" · ") || "Not set",
        ...["season", "year", "releaseWeekday", "airing"].map(label));
      const genres = [...new Set([...entries.flatMap(item => item.genres || []), "Action", "Adventure", "Comedy", "Drama", "Fantasy", "Romance", "Sci-Fi", "Slice of Life"])];
      const selected = () => input("genres").value.split(",").map(s => s.trim()).filter(Boolean);
      const control = label("genres");
      control.hidden = true;
      row("genres", "Genres", () => selected().join(", ") || "Add", control, choices(genres.map(g => [g, g]), g => selected().includes(g),
        g => write("genres", (selected().includes(g) ? selected().filter(v => v !== g) : [...selected(), g]).join(", "))));
    }
    dates(anime ? ["startDate", "finishDate", "lastWatchedDate"] : ["startDate", "finishDate"]);
    const count = anime ? "rewatchCount" : "replayCount";
    const control = label(count);
    control.hidden = true;
    const adjust = element("div", "edit-choices");
    const output = element("strong");
    refreshers.push(() => { output.textContent = input(count).value; });
    adjust.append(button("−1", () => write(count, Math.max(0, Number(input(count).value) - 1))), output,
      button("+1", () => write(count, Number(input(count).value) + 1)));
    row(count, anime ? "Rewatches" : "Replays", () => input(count).value, control, adjust);
  } else {
    namedRow("priority", "Priority");
    dates(["dueDate"]);
    const textChoices = (name, title, actionLabel) => {
      const control = label(name);
      const items = [...new Set(entries.filter(item => item.category === "projects").map(item => item[name]).filter(Boolean))];
      // Keep the project editor's validation control mounted while offering saved text as choices.
      const holder = element("div");
      holder.hidden = true;
      holder.append(control);
      const panel = row(name, title, () => input(name).value || "Not set", holder,
        choices(items.map(value => [value, value]), value => input(name).value === value, value => write(name, value)),
        button(actionLabel, () => openFull(name), "edit-link"));
      return panel;
    };
    textChoices("nextAction", "Next action", "Write a next action");
    blockerPanel = textChoices("blocker", "Blocker", "Write a blocker note");
    refreshers.push(() => { blockerPanel.section.hidden = input("status").value !== "blocked"; });
    const checklist = fields.querySelector("fieldset.project-editor-group");
    for (const title of checklist.querySelectorAll("[data-task-title]")) title.readOnly = true;
    checklist.querySelector("[data-add-project-task]").hidden = true;
    checklist.append(button("Edit subtask titles or add a subtask", () => openFull("tasks"), "edit-link"));
    row("tasks", "Subtasks", () => String(form.querySelectorAll("[data-task-id]").length), checklist);
  }
  const notes = label("notes");
  const addNote = button("Add a note", () => { notes.hidden = false; addNote.hidden = true; input("notes").focus(); });
  notes.hidden = !input("notes").value;
  addNote.hidden = !notes.hidden;
  row("notes", "Notes", () => input("notes").value || "Add", addNote, notes);
  const tagList = [...new Map([...entries.flatMap(item => item.tags || []), "Favorite", "Next up", "Weekend"].map(t => [tagKey(t), t])).values()];
  const hasTag = tag => getTags().some(t => tagKey(t) === tagKey(tag));
  const tagsPanel = row("tags", "Tags", () => getTags().join(", ") || "Add",
    choices(tagList.map(t => [t, t]), hasTag, t => {
      try { setTags(hasTag(t) ? getTags().filter(v => tagKey(v) !== tagKey(t)) : [...getTags(), t]); showError(); }
      catch (error) { showError(error.message); }
    }));
  const tagControls = fields.querySelector(".tag-field");
  tagControls.hidden = true;
  tagsPanel.body.append(tagControls, button("Manage custom tags", () => openFull("tagDraft"), "edit-link"));
  const extras = [label("title")];
  if (anime) extras.push(label("studio"));
  const textFields = element("div");
  textFields.hidden = true;
  textFields.append(...extras);
  const other = row("other", "Additional details", () => input("title").value, textFields,
    button("Open full editor", () => openFull("title"), "edit-link"));
  if (anime) other.body.append(label("total"), label("favorite"));
  if (project) other.body.append(...fields.querySelectorAll("#category-fields details, #category-fields .project-editor-actions"));
  if (project) for (const url of other.body.querySelectorAll("input[type=url]")) url.readOnly = true;
  fields.querySelector("#category-fields").remove();
  root.addEventListener("invalid", event => {
    const panel = panels.find(p => p.body.contains(event.target));
    if (panel) {
      expand(panel);
      if (event.target.name === "blocker" && !event.target.value) {
        event.preventDefault();
        showError("Choose a blocker or write a blocker note.");
        panel.body.querySelector("button")?.focus();
      }
      event.target.closest("details")?.setAttribute("open", "");
    }
  }, true);
  for (const type of ["input", "change", "click"]) root.addEventListener(type, () => queueMicrotask(refresh));
  expand(first);
}
