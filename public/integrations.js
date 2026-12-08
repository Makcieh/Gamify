import { externalEntryId } from "./entries.js";
import { icon } from "./icons.js";
import { parsePlaynite } from "./import-data.js";
import { prepareSteamSync } from "./steam-sync.js";
import { escapeHtml } from "./views.js";

export function setupIntegrations({ api, importGames, getWorkspace, confirmSteamSync, addAnime, hasAnime, openManual }) {
  const dialog = document.querySelector("#integration");
  const title = document.querySelector("#integration-title");
  const content = document.querySelector("#integration-content");
  const message = document.querySelector("#integration-message");
  let trigger;
  let pending = false;
  let results = [];
  let steamPreview;

  function showMessage(text = "", error = false) {
    message.hidden = !text;
    message.textContent = text;
    message.classList.toggle("error", error);
  }

  function show(heading, body, source) {
    if (dialog.open) return;
    trigger = source;
    title.textContent = heading;
    content.innerHTML = body;
    showMessage();
    dialog.showModal();
  }

  async function perform(operation, progress = "") {
    if (pending) return;
    pending = true;
    content.setAttribute("aria-busy", "true");
    const controls = [...dialog.querySelectorAll("button:not(:disabled), input:not(:disabled)")];
    for (const control of controls) control.disabled = true;
    showMessage(progress);
    try {
      await operation();
      if (message.textContent === progress) showMessage();
    } catch (failure) {
      showMessage(failure.message, true);
    } finally {
      for (const control of controls) {
        if (control.isConnected && control.dataset.intAction !== "saved") control.disabled = false;
      }
      content.setAttribute("aria-busy", "false");
      pending = false;
    }
  }

  function games(source) {
    steamPreview = undefined;
    show("Import games", `
      <section class="integration-block">
        <h3>Steam</h3>
        <form id="steam-import" class="integration-search">
          <label for="steam-account">SteamID64 or Steam profile URL</label>
          <input id="steam-account" name="account" type="text" maxlength="160" autocomplete="off" placeholder="Leave blank to use the server account">
          <button class="button primary" type="submit">Preview Steam sync</button>
        </form>
        <div class="steam-sync-review" id="steam-sync-review" hidden></div>
      </section>
      <form id="playnite-import" class="integration-block">
        <h3>Playnite CSV</h3>
        <p>Import a library export to add games from stores such as Epic, GOG, and Steam.</p>
        <label class="file-label">Playnite export<input name="file" type="file" accept=".csv,text/csv" required></label>
        <button class="button secondary" type="submit">Import CSV</button>
      </form>`, source);
  }

  function clearSteamReview() {
    steamPreview = undefined;
    const review = content.querySelector("#steam-sync-review");
    if (review) {
      review.hidden = true;
      review.replaceChildren();
    }
  }

  function showSteamReview(games, workspace) {
    const { added, updated, unchanged } = prepareSteamSync(games, workspace.entries);
    const changes = added.length + updated.length;
    const review = content.querySelector("#steam-sync-review");
    steamPreview = { games, workspace, added: added.length, updated: updated.length };
    review.innerHTML = `
      <p role="status"><strong>${added.length} new, ${updated.length} updated, ${unchanged} unchanged</strong></p>
      <p>${changes ? "Updates refresh playtime, last played, and Steam artwork." : "There are no changes to save."}</p>
      <div class="steam-sync-actions">
        <button class="button secondary" type="button" data-int-action="steam-cancel">Cancel</button>
        <button class="button primary" type="button" data-int-action="steam-confirm"${changes ? "" : " disabled"}>Confirm sync</button>
      </div>`;
    review.hidden = false;
    review.querySelector(changes ? "[data-int-action=steam-confirm]" : "[data-int-action=steam-cancel]").focus();
  }

  function anime(source) {
    results = [];
    show("Add a show", `
      <form id="anime-search" class="integration-search">
        <label for="anime-query">Search the anime catalog</label>
        <div><input id="anime-query" name="query" type="search" required minlength="2" maxlength="100" placeholder="e.g. Frieren" autofocus>
          <button class="button primary" type="submit">Search</button></div>
      </form>
      <div id="anime-results" class="anime-results"></div>
      <button type="button" class="button secondary" data-int-action="manual">Enter manually</button>`, source);
  }

  function animeResults() {
    const target = content.querySelector("#anime-results");
    target.innerHTML = results.length ? results.map((item, index) => {
      const saved = hasAnime(externalEntryId(item.external));
      const details = [item.format, item.year, item.total ? `${item.total} episodes` : "Episode count unknown"].filter(Boolean).join(" · ");
      const cover = item.external.cover
        ? `<img alt="" src="${escapeHtml(item.external.cover)}" referrerpolicy="no-referrer">`
        : icon("play");
      return `<article class="anime-result"><span class="result-cover">${cover}</span>
        <div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(details)}</p></div>
        <button class="button secondary" type="button" data-int-action="select-anime" data-index="${index}"
          aria-label="Add ${escapeHtml(item.title)}"${saved ? " disabled" : ""}>${saved ? "Added" : "Add"}</button></article>`;
    }).join("") : "<p>No anime matched that title.</p>";
    target.querySelector("button:not(:disabled)")?.focus();
  }

  function accountContent({ configured, account }) {
    if (!configured) {
      content.innerHTML = "<p>Set up MyAnimeList credentials and D1 on the Cloudflare Worker to connect your account.</p>";
    } else if (account) {
      content.innerHTML = `<p>Connected as <strong>${escapeHtml(account)}</strong>.</p>
        <p>Open an anime added from the catalog to send its saved status and episode count.</p>
        <button type="button" class="button secondary" data-int-action="disconnect">Disconnect</button>`;
    } else {
      content.innerHTML = `<p>Connect your MyAnimeList account to send saved watch progress from Gamify.</p>
        <button type="button" class="button primary" data-int-action="connect">Connect MyAnimeList</button>`;
    }
  }

  function account(source) {
    show("MyAnimeList account", "", source);
    return perform(async () => {
      accountContent(await api("/mal"));
    }, "Checking connection…");
  }

  async function importLibrary(records) {
    if (!records.length) {
      showMessage("No games were found to import.");
      return;
    }
    const count = await importGames(records);
    showMessage(`Library updated from ${count} game${count === 1 ? "" : "s"}.`);
  }

  dialog.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    if (event.target.id === "anime-search") {
      const query = data.get("query").trim();
      if (query.length < 2) {
        showMessage("Enter at least two characters to search.", true);
        return;
      }
      void perform(async () => {
        const response = await api(`/anime/search?${new URLSearchParams({ q: query })}`);
        results = response.anime;
        animeResults();
      }, "Searching…");
    } else if (event.target.id === "steam-import") {
      const account = data.get("account").trim();
      void perform(async () => {
        clearSteamReview();
        const [{ games }, workspace] = await Promise.all([
          api("/steam", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account }),
          }),
          getWorkspace(),
        ]);
        showSteamReview(games, workspace);
      }, "Checking your Steam library…");
    } else if (event.target.id === "playnite-import") {
      const file = data.get("file");
      void perform(async () => {
        if (file.size > 10_000_000) throw new Error("Choose a CSV file smaller than 10 MB.");
        await importLibrary(await parsePlaynite(await file.text()));
        clearSteamReview();
      }, "Importing Playnite games…");
    }
  });

  dialog.addEventListener("input", ({ target }) => {
    if (target.id === "steam-account") clearSteamReview();
  });

  dialog.addEventListener("click", (event) => {
    const button = event.target.closest("[data-int-action]");
    if (!button || pending) return;
    switch (button.dataset.intAction) {
      case "close":
        dialog.close();
        break;
      case "manual": {
        const previousTrigger = trigger;
        dialog.close();
        openManual(previousTrigger);
        break;
      }
      case "steam-cancel":
        clearSteamReview();
        showMessage();
        content.querySelector("#steam-import button").focus();
        break;
      case "steam-confirm":
        if (!steamPreview) break;
        void perform(async () => {
          const { games, workspace, added, updated } = steamPreview;
          try {
            await confirmSteamSync(games, workspace);
          } catch (error) {
            if (error.status === 409) {
              clearSteamReview();
              showSteamReview(games, await getWorkspace());
            }
            throw error;
          }
          clearSteamReview();
          showMessage(`Steam sync complete. ${added} added, ${updated} updated.`);
        }, "Saving Steam changes…").then(() => {
          if (!steamPreview && dialog.open) content.querySelector("#steam-import button").focus();
        });
        break;
      case "select-anime": {
        const item = results[Number(button.dataset.index)];
        if (!item) break;
        void perform(async () => {
          await addAnime(item);
          button.dataset.intAction = "saved";
          button.textContent = "Added";
          button.setAttribute("aria-label", `Added ${item.title}`);
          showMessage(`Added ${item.title} to your watchlist.`);
        }, "Adding show…");
        break;
      }
      case "connect":
        void perform(async () => {
          const { authorizationUrl } = await api("/mal/connect", { method: "POST" });
          location.assign(authorizationUrl);
        }, "Opening MyAnimeList…");
        break;
      case "disconnect":
        void perform(async () => {
          accountContent(await api("/mal", { method: "DELETE" }));
          showMessage("MyAnimeList disconnected.");
        }, "Disconnecting…");
        break;
    }
  });

  dialog.addEventListener("cancel", (event) => {
    if (pending) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open || document.querySelector("#editor").open) return;
    const replacement = trigger?.dataset.action && document.querySelector(`[data-action="${trigger.dataset.action}"]`);
    (trigger?.isConnected ? trigger : replacement)?.focus();
  });

  return { games, anime, account };
}
