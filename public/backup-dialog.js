import { sections } from "./entries.js";
import { backupMaxSize, prepareBackupImport, validateBackup } from "./workspace-data.js";

export function downloadWorkspaceJson(data, prefix = "gamify-backup") {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${prefix}-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function setupBackupDialog({ getWorkspace, importBackup, notify, planBackup = prepareBackupImport }) {
  const dialog = document.querySelector("#backup-dialog");
  const file = dialog.querySelector("#backup-file");
  const preview = dialog.querySelector("#backup-preview");
  const summary = dialog.querySelector("#backup-summary");
  const strategy = dialog.querySelector("#backup-strategy");
  const message = dialog.querySelector("#backup-message");
  const confirm = dialog.querySelector("#backup-confirm");
  let backup;
  let current;
  let trigger;
  let pending = false;

  function setMessage(text = "") {
    message.textContent = text;
    message.hidden = !text;
  }

  function showPreview() {
    const ready = Boolean(backup && current);
    preview.hidden = !ready;
    confirm.hidden = !ready;
    if (!ready) return;
    const counts = Object.keys(sections).map((category) => backup.entries.filter((entry) => entry.category === category).length);
    const fileSummary = `Backup contains ${counts[0]} games, ${counts[1]} anime, ${counts[2]} projects, and ${backup.savedLists.length} saved lists.`;
    const replacing = strategy.value === "replace";
    const next = planBackup(current, backup, strategy.value);
    const added = next.entries.length - current.entries.length;
    const outcome = replacing
      ? `Replace all ${current.entries.length} current entries and ${current.savedLists.length} saved lists with this backup.`
      : `Add ${added} entries and ${next.savedLists.length - current.savedLists.length} saved lists. Keep ${backup.entries.length - added} matching entries as they are.`;
    summary.textContent = `${fileSummary} ${outcome}`;
    confirm.textContent = replacing ? "Replace workspace" : "Merge backup";
    confirm.classList.toggle("primary", !replacing);
    confirm.classList.toggle("danger", replacing);
  }

  async function perform(work) {
    if (pending) return;
    pending = true;
    dialog.setAttribute("aria-busy", "true");
    const controls = [...dialog.querySelectorAll("button, input, select")];
    const focused = document.activeElement;
    controls.forEach((control) => { control.disabled = true; });
    setMessage();
    try {
      await work();
    } catch (error) {
      setMessage(error.message);
    } finally {
      pending = false;
      dialog.setAttribute("aria-busy", "false");
      controls.forEach((control) => { control.disabled = false; });
      if (dialog.open && dialog.contains(focused)) focused.focus();
    }
  }

  file.addEventListener("change", () => {
    void perform(async () => {
      backup = undefined;
      current = undefined;
      strategy.value = "merge";
      showPreview();
      const selected = file.files[0];
      if (!selected) return;
      if (selected.size > backupMaxSize) throw new Error("Choose a JSON backup smaller than 10 MB.");
      const content = await selected.text();
      if (!dialog.open) return;
      let parsed;
      try {
        parsed = JSON.parse(content.replace(/^\uFEFF/, ""));
      } catch {
        throw new Error("This file is not valid JSON. Choose a Gamify backup.");
      }
      backup = validateBackup(parsed);
      current = await getWorkspace();
      if (dialog.open) showPreview();
    });
  });

  strategy.addEventListener("change", showPreview);

  dialog.querySelector("#backup-export").addEventListener("click", () => {
    void perform(async () => {
      const { schemaVersion, entries, savedLists } = await getWorkspace();
      if (dialog.open) downloadWorkspaceJson({ schemaVersion, entries, savedLists });
    });
  });

  confirm.addEventListener("click", () => {
    if (!backup || !current) return;
    void perform(async () => {
      const replacing = strategy.value === "replace";
      try {
        const result = await importBackup(backup, strategy.value, current);
        if (!dialog.open) return;
        if (result?.pendingSync) {
          dialog.close();
          notify("Backup changes queued for sync.");
          return;
        }
      } catch (error) {
        if (error.status === 409) {
          current = undefined;
          showPreview();
          current = await getWorkspace();
          showPreview();
        }
        throw error;
      }
      dialog.close();
      notify(replacing ? "Workspace restored" : "Backup merged");
    });
  });

  dialog.querySelector("#backup-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    (trigger?.isConnected ? trigger : document.querySelector("[data-action=backup]"))?.focus();
  });

  return (source) => {
    if (pending) return;
    trigger = source;
    file.value = "";
    backup = undefined;
    current = undefined;
    strategy.value = "merge";
    setMessage();
    showPreview();
    dialog.showModal();
  };
}
