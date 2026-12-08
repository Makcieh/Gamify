import { icon } from "./icons.js";
import { projectLinkTypes, projectPriorities, projectProgress, projectTaskLimit } from "./project-tracking.js";
import { escapeHtml } from "./views.js";

const projectTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function dateTime(value) {
  return Number.isFinite(Date.parse(value)) ? `<time datetime="${escapeHtml(value)}">${projectTime.format(new Date(value))}</time>` : "Unknown";
}

function taskRow(task) {
  return `<div class="project-task" data-task-id="${escapeHtml(task.id)}">
    <input type="checkbox" data-task-done${task.done ? " checked" : ""}>
    <input type="text" data-task-title value="${escapeHtml(task.title)}" maxlength="120" required>
    <div class="project-task-actions">
      <button type="button" class="icon-button" data-task-action="up">↑</button>
      <button type="button" class="icon-button" data-task-action="down">↓</button>
      <button type="button" class="icon-button" data-task-action="remove">${icon("x")}</button>
    </div>
  </div>`;
}

export function projectFields(entry, status, field, selectField) {
  const tasks = entry?.tasks ?? [];
  const links = Object.entries(projectLinkTypes).map(([key, label]) =>
    field(label, `link-${key}`, entry?.links?.[key], 'type="url" maxlength="2000" placeholder="https://"')).join("");
  const timestamps = entry ? `<details class="project-editor-group">
    <summary>Activity and dates</summary>
    <dl class="project-dates"><div><dt>Created</dt><dd>${dateTime(entry.createdAt)}</dd></div>
      <div><dt>Last updated</dt><dd>${dateTime(entry.updatedAt)}</dd></div>
      ${entry.status === "completed" ? `<div><dt>Completed</dt><dd>${dateTime(entry.completedAt)}</dd></div>` : ""}</dl>
    ${entry.activity?.length ? `<ul class="project-log">${entry.activity.map(({ at, text }) =>
      `<li>${escapeHtml(text)} <span>${dateTime(at)}</span></li>`).join("")}</ul>` : "<p>No recorded activity yet.</p>"}
  </details>` : "";
  return `<div class="form-grid">${status}${field("Due date", "dueDate", entry?.dueDate, 'type="date"')}
      ${selectField("Priority", "priority", Object.entries(projectPriorities), entry?.priority ?? "medium")}
      ${field("Next action", "nextAction", entry?.nextAction, 'maxlength="160"')}
    </div>
    <label id="project-blocker-label" hidden>What’s blocking this project?
      <textarea name="blocker" rows="2" maxlength="300">${escapeHtml(entry?.blocker)}</textarea>
    </label>
    <fieldset class="project-editor-group">
      <legend>Checklist</legend>
      <p id="project-task-progress" role="status"></p>
      <div id="project-tasks">${tasks.map(taskRow).join("")}</div>
      <button class="button secondary" type="button" data-add-project-task>Add subtask</button>
      <label class="project-checkbox"><input type="checkbox" name="manualProgress"${entry && entry.manualProgress !== false ? " checked" : ""}>Set progress manually</label>
      <div id="project-manual-progress">${field("Progress (%)", "progress", entry?.progress ?? 0, 'type="number" min="0" max="100" required')}</div>
    </fieldset>
    <details class="project-editor-group"${Object.keys(entry?.links ?? {}).length ? " open" : ""}><summary>Project links</summary>
      <div class="form-grid">${links}</div>
    </details>
    ${timestamps}
    ${entry ? `<div class="project-editor-actions">
      <button class="button secondary" type="button" data-action="duplicate-project">Duplicate project</button>
      ${entry.archived ? '<button class="button secondary" type="button" data-action="restore-project">Restore from archive</button>'
        : entry.status === "completed" ? '<button class="button secondary" type="button" data-action="archive-project">Archive project</button>' : ""}
    </div>` : ""}`;
}

function readTasks(form) {
  return [...form.querySelectorAll("[data-task-id]")].map((row) => ({
    id: row.dataset.taskId, title: row.querySelector("[data-task-title]").value, done: row.querySelector("[data-task-done]").checked,
  }));
}

export function readProjectFields(form, values, previous) {
  const manualProgress = form.elements.manualProgress.checked;
  return {
    dueDate: values.dueDate, progress: manualProgress ? Number(values.progress) : (previous?.progress ?? 0),
    nextAction: values.nextAction, blocker: values.blocker, priority: values.priority, manualProgress,
    links: Object.fromEntries(Object.keys(projectLinkTypes).map((key) => [key, values[`link-${key}`]])),
    tasks: readTasks(form),
  };
}

export function setupProjectEditor(form, isBusy) {
  function refresh() {
    const list = form.querySelector("#project-tasks");
    if (!list) return;
    const rows = [...list.children];
    rows.forEach((row, index) => {
      const position = index + 1;
      row.querySelector("[data-task-title]").setAttribute("aria-label", `Subtask ${position} title`);
      row.querySelector("[data-task-done]").setAttribute("aria-label", `Subtask ${position} completed`);
      for (const [action, label, unavailable] of [
        ["up", "Move up", index === 0], ["down", "Move down", index === rows.length - 1], ["remove", "Remove", false],
      ]) {
        const button = row.querySelector(`[data-task-action=${action}]`);
        button.setAttribute("aria-label", `${label} subtask ${position}`);
        button.setAttribute("aria-disabled", String(unavailable));
      }
    });
    const finished = rows.filter((row) => row.querySelector("[data-task-done]").checked).length;
    const percent = projectProgress({ manualProgress: false, tasks: readTasks(form) });
    form.querySelector("#project-task-progress").textContent = `${finished} of ${rows.length} done · ${percent}% from checklist`;
    form.querySelector("[data-add-project-task]").setAttribute("aria-disabled", String(rows.length >= projectTaskLimit));
    const manual = form.elements.manualProgress.checked;
    form.querySelector("#project-manual-progress").hidden = !manual;
    form.elements.progress.disabled = !manual;
    const blocked = form.elements.status.value === "blocked";
    form.querySelector("#project-blocker-label").hidden = !blocked;
    form.elements.blocker.required = blocked;
  }

  form.addEventListener("change", (event) => {
    if (event.target.matches("[data-task-done], [name=manualProgress], [name=status]")) refresh();
  });
  form.addEventListener("click", (event) => {
    const button = event.target.closest("[data-add-project-task], [data-task-action]");
    if (!button || isBusy() || button.getAttribute("aria-disabled") === "true") return;
    if (button.matches("[data-add-project-task]")) {
      const list = form.querySelector("#project-tasks");
      list.insertAdjacentHTML("beforeend", taskRow({ id: crypto.randomUUID(), title: "", done: false }));
      refresh();
      list.lastElementChild.querySelector("[data-task-title]").focus();
      return;
    }
    const row = button.closest("[data-task-id]");
    const { taskAction } = button.dataset;
    if (taskAction === "remove") {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      refresh();
      (next?.querySelector("[data-task-title]") || form.querySelector("[data-add-project-task]")).focus();
    } else {
      if (taskAction === "up") row.previousElementSibling.before(row);
      else row.nextElementSibling.after(row);
      refresh();
      button.focus();
    }
  });
  return refresh;
}
