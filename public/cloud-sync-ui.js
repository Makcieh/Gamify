import { workspacePage } from "./account-flow.js";
import { downloadWorkspaceJson } from "./backup-dialog.js";
import { escapeHtml } from "./views.js";
import { prepareBackupImport, validateBackup } from "./workspace-data.js";

export function setupCloudSyncUi({ readLocal, notify }) {
  const menu = document.querySelector("#sync-menu");
  const badge = document.querySelector("#sync-status");
  const detail = document.querySelector("#sync-details");
  const retainedList = document.querySelector("#sync-retained");
  const download = document.querySelector("#sync-download");
  const open = document.querySelector("#sync-import");
  const dialog = document.querySelector("#device-import");
  const summary = document.querySelector("#device-import-summary");
  const message = document.querySelector("#device-import-message");
  const merge = document.querySelector("#device-merge");
  const skip = document.querySelector("#device-skip");
  let repository;
  let syncStatus;
  let backup;
  let offered = false;
  let retained = [];
  let pending = false;

  function setMessage(text = "") {
    message.textContent = text;
    message.hidden = !text;
  }

  function openImport() {
    const workspace = repository?.read();
    if (!workspace || dialog.open || pending || syncStatus.importQueued) return;
    try {
      const current = readLocal();
      if (!current?.entries.length && !current?.savedLists.length) return;
      backup = validateBackup(current);
      const list = (type) => backup.entries.filter(({ category }) => category === type).length;
      const next = prepareBackupImport(workspace, backup, "merge", true);
      const added = next.entries.length - workspace.entries.length;
      summary.textContent = `On this device: ${list("games")} games, ${list("anime")} anime, ${list("projects")} projects and ${backup.savedLists.length} saved lists. Merge will add ${added} entries and ${next.savedLists.length - workspace.savedLists.length} lists.`;
      setMessage();
      merge.disabled = skip.disabled = false;
      menu.open = false;
      dialog.showModal();
    } catch (error) {
      notify(error.message);
    }
  }

  function update(repo, workspace, status) {
    if (repository !== repo) {
      repository = repo;
      offered = false;
      menu.open = false;
      if (dialog.open) dialog.close();
    }
    menu.hidden = !repo;
    if (!repo) {
      retained = [];
      retainedList.replaceChildren();
      return;
    }
    syncStatus = status;
    badge.textContent = status.label;
    badge.dataset.state = status.label.toLowerCase();
    detail.textContent = status.error || (status.pending ? `${status.pending} pending change${status.pending === 1 ? "" : "s"}.`
      : status.retained.length ? "Some edits need your review."
        : status.label === "Offline" ? "Showing the last saved copy from this device."
          : !workspace ? "Loading your account workspace…" : "Your account workspace is up to date.");
    let hasLocal = false;
    try {
      const local = readLocal();
      hasLocal = Boolean(local?.entries.length || local?.savedLists.length);
    } catch {
      // The browser workspace handles its own storage errors.
    }
    open.hidden = !hasLocal || !workspace || status.importQueued;
    if (retained.map(({ id }) => id).join(",") !== status.retained.map(({ id }) => id).join(",")) {
      retainedList.innerHTML = status.retained.map(({ id, changes, kind, message }) => {
        const items = changes.map(({ after, before }) => {
          const record = after ?? before;
          return `<li>${after ? "Save" : "Delete"} ${escapeHtml(record.title ?? record.name)}</li>`;
        }).join("");
        return `<details class="sync-retained-edit"><summary>${kind === "replace" ? "Workspace replacement" : "Retained edit"}</summary>
          <p>${escapeHtml(message)}</p><ul>${items}</ul>
          ${kind === "replace" ? "<p>Open the backup again for a new preview.</p>" : `<button class="button secondary" type="button" data-reapply="${escapeHtml(id)}">Apply these edits</button>`}</details>`;
      }).join("");
    }
    retained = status.retained;
    download.hidden = !retained.length;
    if (!offered && !open.hidden && !status.decision && !status.retained.some(({ kind }) => kind === "local-import")
      && !document.querySelector("dialog[open]") && workspacePage(location.hash || "#dashboard", null)) {
      offered = true;
      openImport();
    }
  }

  document.querySelector("#sync-retry").addEventListener("click", () => { void repository?.sync(true); });
  open.addEventListener("click", openImport);
  download.addEventListener("click", () => downloadWorkspaceJson(retained.map(({ changes, message }) => ({ changes, message })), "gamify-retained-edits"));
  retainedList.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-reapply]");
    if (!button || !repository) return;
    const repo = repository;
    button.disabled = true;
    try {
      await repo.reapply(button.dataset.reapply);
    } catch (error) {
      if (repository === repo) notify(error.message);
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector("#device-backup").addEventListener("click", () => {
    if (backup) downloadWorkspaceJson(backup, "gamify-device-backup");
  });
  skip.addEventListener("click", async () => {
    const repo = repository;
    if (!repo || pending) return;
    try {
      await repo.skipImport();
      if (repository === repo) dialog.close();
    } catch (error) {
      if (repository === repo) setMessage(error.message);
    }
  });
  merge.addEventListener("click", async () => {
    const repo = repository;
    if (!repo || pending || !backup) return;
    const local = backup;
    pending = merge.disabled = skip.disabled = true;
    setMessage("Saving your local data…");
    try {
      const workspace = await repo.transact((current) => prepareBackupImport(current, local, "merge", true), {
        kind: "local-import", wait: true,
      });
      if (repository !== repo) return;
      dialog.close();
      notify(workspace.pendingSync ? "Device import queued for sync." : "Local data merged into this account.");
    } catch (error) {
      if (repository === repo) setMessage(error.message);
    } finally {
      pending = merge.disabled = skip.disabled = false;
    }
  });
  dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    backup = undefined;
    if (repository) badge.focus();
  });

  return { update };
}
