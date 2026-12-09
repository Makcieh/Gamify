import { escapeHtml } from "./views.js";

export function setupCollectionEditor(save, getScope) {
  const dialog = document.querySelector("#collection-editor");
  const form = dialog.querySelector("form");
  const message = dialog.querySelector("[role=alert]");
  const remove = dialog.querySelector("[data-delete-collection]");
  let original, trigger, pending;
  function open(collection, games, button) {
    original = collection;
    trigger = button;
    dialog.querySelector("h2").textContent = collection ? "Edit collection" : "New collection";
    form.elements.collectionName.value = collection?.name || "";
    form.elements.gameSearch.value = "";
    const members = new Set(collection?.gameIds);
    dialog.querySelector(".collection-members").innerHTML = games.slice().sort((a,b) => a.title.localeCompare(b.title)).map(game =>
      `<label><input type="checkbox" name="member" value="${escapeHtml(game.id)}"${members.has(game.id) ? " checked" : ""}>
        <span>${escapeHtml(game.title)} <small>${escapeHtml(game.platform)}</small></span></label>`).join("");
    remove.hidden = !collection;
    message.textContent = "";
    filter();
    dialog.showModal();
    form.elements.collectionName.focus();
  }
  function filter() {
    const query = form.elements.gameSearch.value.trim().toLowerCase();
    const labels = [...form.querySelectorAll(".collection-members label")];
    for (const label of labels) label.hidden = !label.textContent.toLowerCase().includes(query);
    dialog.querySelector(".collection-empty").hidden = labels.some(label => !label.hidden);
  }
  form.elements.gameSearch.addEventListener("input", filter);
  async function commit(next) {
    if (pending) return;
    const generation = getScope();
    pending = true;
    form.querySelector("fieldset").disabled = true;
    try {
      await save({ id: original?.id || crypto.randomUUID(), previous: original || null, next });
      if (generation === getScope()) dialog.close();
    } catch (error) {
      if (generation === getScope()) message.textContent = error.message;
    } finally {
      pending = false;
      form.querySelector("fieldset").disabled = false;
    }
  }
  remove.addEventListener("click", () => {
    if (confirm("Delete this collection? Its games will stay in your library.")) void commit(null);
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const data = new FormData(form);
    void commit({ name: data.get("collectionName"), gameIds: data.getAll("member") });
  });
  dialog.querySelector("[data-cancel-collection]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    const fallback = document.querySelector("[data-collection-select]") || document.querySelector('[data-action="new-collection"]');
    (trigger?.isConnected ? trigger : fallback)?.focus();
  });
  return open;
}
