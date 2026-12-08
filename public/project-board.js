export function setupProjectBoard({ main, getProject, move, isBusy, notify }) {
  const dialog = document.querySelector("#project-block-dialog");
  const form = document.querySelector("#project-block-form");
  const input = form.elements.blocker;
  const submit = form.querySelector("[type=submit]");
  const close = document.querySelector("#project-block-close");
  const error = document.querySelector("#project-block-error");
  let blockedProject;
  let dragged;
  let highlighted;
  let pending = false;

  function focusProject(id) {
    const escaped = CSS.escape(id);
    const control = main.querySelector(`[data-move-project="${escaped}"]`) || main.querySelector('.filter[aria-pressed="true"]') || main;
    control.focus();
  }

  async function moveProject(entry, status) {
    if (!entry || status === entry.status || isBusy()) return;
    if (status === "blocked") {
      blockedProject = entry;
      document.querySelector("#project-block-name").textContent = entry.title;
      input.value = entry.blocker || "";
      error.hidden = true;
      dialog.showModal();
      input.focus();
      return;
    }
    try {
      await move(entry, status);
    } catch (failure) {
      notify(failure.message);
    } finally {
      focusProject(entry.id);
    }
  }

  main.addEventListener("change", (event) => {
    const control = event.target.closest("[data-move-project]");
    if (!control) return;
    const entry = getProject(control.dataset.moveProject);
    control.form.querySelector("button").disabled = !entry || control.value === entry.status;
  });
  main.addEventListener("submit", (event) => {
    const moveForm = event.target.closest("[data-move-form]");
    if (!moveForm) return;
    event.preventDefault();
    const entry = getProject(moveForm.dataset.moveForm);
    void moveProject(entry, moveForm.querySelector("select").value);
  });

  function highlight(column) {
    if (highlighted === column) return;
    highlighted?.classList.remove("drop-target");
    column?.classList.add("drop-target");
    highlighted = column;
  }

  main.addEventListener("dragstart", (event) => {
    const card = event.target;
    if (!card.matches('[data-project-card][draggable="true"]') || isBusy()) return;
    dragged = card.dataset.projectCard;
    event.dataTransfer.setData("text/plain", dragged);
    event.dataTransfer.effectAllowed = "move";
    card.classList.add("dragging");
  });
  main.addEventListener("dragover", (event) => {
    const column = event.target.closest("[data-project-column]");
    if (!dragged || !column) return;
    if (getProject(dragged)?.status === column.dataset.projectColumn) {
      highlight(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    highlight(column);
  });
  main.addEventListener("dragleave", (event) => {
    if (highlighted && (!(event.relatedTarget instanceof Node) || !highlighted.contains(event.relatedTarget))) highlight(null);
  });
  function clearDrag() {
    main.querySelector(".dragging")?.classList.remove("dragging");
    highlight(null);
    dragged = undefined;
  }
  main.addEventListener("dragend", clearDrag);
  main.addEventListener("drop", (event) => {
    const column = event.target.closest("[data-project-column]");
    if (!dragged || !column) return;
    event.preventDefault();
    const entry = getProject(dragged);
    clearDrag();
    void moveProject(entry, column.dataset.projectColumn);
  });

  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
  dialog.addEventListener("close", () => focusProject(blockedProject.id));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending) return;
    pending = true;
    submit.disabled = close.disabled = true;
    error.hidden = true;
    try {
      await move(blockedProject, "blocked", input.value);
      dialog.close();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      input.focus();
    } finally {
      submit.disabled = close.disabled = false;
      pending = false;
    }
  });
}
