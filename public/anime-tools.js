import { animeEpisodeLimit, plannedAnime } from "./anime-tracking.js";

export function setupAnimeTools({ getEntries, saveEpisodes }) {
  const dialog = document.querySelector("#anime-tools");
  const heading = document.querySelector("#anime-tool-title");
  const close = document.querySelector("#anime-tool-close");
  const form = document.querySelector("#anime-episodes-form");
  const input = form.elements.watched;
  const submit = form.querySelector("button");
  const error = document.querySelector("#anime-episode-error");
  const picker = document.querySelector("#anime-picker");
  const length = document.querySelector("#anime-picker-length");
  const result = document.querySelector("#anime-picker-title");
  const details = document.querySelector("#anime-picker-details");
  const roll = document.querySelector("#anime-picker-roll");
  let trigger;
  let activeEntry;
  let previousPick;
  let pending = false;

  function draw(avoidPrevious = false) {
    const candidates = plannedAnime(getEntries(), length.value);
    const choices = avoidPrevious && candidates.length > 1
      ? candidates.filter(({ id }) => id !== previousPick) : candidates;
    const choice = choices[Math.floor(Math.random() * choices.length)];
    result.textContent = choice?.title ?? (length.value ? "No planned series match this length." : "Your Plan to watch list is empty.");
    details.textContent = choice ? (choice.total ? `${choice.total} episodes` : "Episode count unknown") : "";
    details.hidden = !choice;
    roll.disabled = candidates.length < 2;
    previousPick = choice?.id;
  }

  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    const id = activeEntry && CSS.escape(activeEntry.id);
    const replacement = id
      ? document.querySelector(`[data-action="set-episodes"][data-id="${id}"]`)
      : document.querySelector("[data-action=pick-anime]");
    (trigger?.isConnected ? trigger : replacement || document.querySelector("#main")).focus();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending) return;
    pending = true;
    const watched = input.valueAsNumber;
    close.disabled = input.disabled = submit.disabled = true;
    error.hidden = true;
    try {
      await saveEpisodes(activeEntry, { watched });
      dialog.close();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      pending = false;
      close.disabled = input.disabled = submit.disabled = false;
      if (dialog.open) input.focus();
    }
  });
  length.addEventListener("change", () => draw());
  roll.addEventListener("click", () => draw(true));

  return {
    episodes(entry, source) {
      trigger = source;
      activeEntry = entry;
      heading.textContent = "Set episode progress";
      document.querySelector("#anime-episode-name").textContent = entry.title;
      input.max = animeEpisodeLimit(entry);
      input.value = entry.watched ?? 0;
      error.hidden = true;
      picker.hidden = true;
      form.hidden = false;
      dialog.showModal();
      input.select();
    },
    pick(source) {
      trigger = source;
      activeEntry = undefined;
      heading.textContent = "Pick something to watch";
      form.hidden = true;
      picker.hidden = false;
      length.value = "";
      draw();
      dialog.showModal();
      length.focus();
    },
  };
}
