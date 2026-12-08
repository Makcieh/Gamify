import { tagKey } from "./entries.js";
import { backlogGames, rollGame } from "./game-tracking.js";

export function setupGamePicker({ getEntries, startGame }) {
  const dialog = document.querySelector("#game-picker");
  const platform = dialog.querySelector("#picker-platform");
  const tag = dialog.querySelector("#picker-tag");
  const result = dialog.querySelector("#picker-result");
  const details = dialog.querySelector("#picker-details");
  const roll = dialog.querySelector("#picker-roll");
  const start = dialog.querySelector("#picker-start");
  const close = dialog.querySelector("#picker-close");
  const error = dialog.querySelector("#picker-error");
  let candidate;
  let trigger;
  let pending = false;

  function setError(message = "") {
    error.textContent = message;
    error.hidden = !message;
  }

  function fillChoices(select, values) {
    const unique = new Map();
    for (const value of values) {
      const label = value?.trim();
      if (label && !unique.has(tagKey(label))) unique.set(tagKey(label), label);
    }
    const options = [...unique].sort((a, b) => a[1].localeCompare(b[1]));
    select.replaceChildren(new Option(select === platform ? "Any platform" : "Any tag", ""),
      ...options.map(([key, label]) => new Option(label, key)));
  }

  function draw(avoidPrevious = false) {
    const candidates = backlogGames(getEntries(), { platform: platform.value, tag: tag.value });
    candidate = rollGame(candidates, avoidPrevious ? candidate?.id : undefined);
    result.textContent = candidate?.title ?? (platform.value || tag.value ? "No backlog games match these filters." : "Your backlog is empty.");
    details.textContent = candidate?.platform || "";
    details.hidden = !details.textContent;
    start.disabled = pending || !candidate;
    roll.disabled = pending || candidates.length < 2;
  }

  function applyFilters() {
    setError();
    draw();
  }

  platform.addEventListener("change", applyFilters);
  tag.addEventListener("change", applyFilters);
  roll.addEventListener("click", () => {
    setError();
    draw(true);
  });
  start.addEventListener("click", async () => {
    if (pending || !candidate) return;
    pending = true;
    for (const control of [start, roll, platform, tag, close]) control.disabled = true;
    dialog.setAttribute("aria-busy", "true");
    setError();
    try {
      await startGame(candidate);
      dialog.close();
    } catch (failure) {
      draw();
      setError(failure.message);
    } finally {
      pending = false;
      for (const control of [platform, tag, close]) control.disabled = false;
      start.disabled = !candidate;
      roll.disabled = backlogGames(getEntries(), { platform: platform.value, tag: tag.value }).length < 2;
      dialog.setAttribute("aria-busy", "false");
      if (dialog.open) (start.disabled ? platform : start).focus();
    }
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    (trigger?.isConnected ? trigger : document.querySelector("[data-action=pick-game]"))?.focus();
  });

  return (source) => {
    trigger = source;
    const backlog = backlogGames(getEntries());
    fillChoices(platform, backlog.map((entry) => entry.platform));
    fillChoices(tag, backlog.flatMap((entry) => entry.tags ?? []));
    setError();
    draw();
    dialog.showModal();
  };
}
