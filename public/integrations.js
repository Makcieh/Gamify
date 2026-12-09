import { externalEntryId } from "./entries.js";
import { loadGameArtwork, searchGames } from "./game-catalog.js";
import { icon } from "./icons.js";
import { parsePlaynite } from "./import-data.js";
import { prepareMalImport, readMalExport } from "./mal-import.js";
import { prepareSteamSync } from "./steam-sync.js";
import { artwork, escapeHtml } from "./views.js";

export function setupIntegrations({ api, importGames, getWorkspace, confirmSteamSync, addCatalogEntry, confirmMalImport, hasEntry, openManual, getScope }) {
  const dialog = document.querySelector("#integration");
  const title = document.querySelector("#integration-title");
  const content = document.querySelector("#integration-content");
  const message = document.querySelector("#integration-message");
  let trigger;
  let pending = false;
  let results = [];
  let catalog;
  let steamPreview;
  let malPreview;

  function showMessage(text = "", error = false) {
    message.hidden = !text;
    message.textContent = text;
    message.classList.toggle("error", error);
  }

  function show(heading, body, source) {
    if (dialog.open || pending) return;
    trigger = source;
    title.textContent = heading;
    content.innerHTML = body;
    showMessage();
    dialog.showModal();
  }

  async function perform(operation, progress = "") {
    if (pending) return;
    const scope = getScope();
    const active = () => dialog.open && getScope() === scope;
    pending = true;
    content.setAttribute("aria-busy", "true");
    const controls = [...dialog.querySelectorAll("button:not(:disabled), input:not(:disabled)")];
    for (const control of controls) control.disabled = true;
    showMessage(progress);
    try {
      await operation(active);
      if (active() && message.textContent === progress) showMessage();
    } catch (failure) {
      if (active()) showMessage(failure.message, true);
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
          <input id="steam-account" name="account" type="text" maxlength="160" autocomplete="off" placeholder="17-digit Steam ID or profile URL">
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

  function searchCatalog(category, source) {
    catalog = category;
    const game = category === "games";
    results = [];
    show(game ? "Add a game" : "Add a show", `
      <form id="catalog-search" class="integration-search">
        <label for="catalog-query">${game ? "Search games on Wikidata" : "Search the anime catalog"}</label>
        <div><input id="catalog-query" name="query" type="search" required minlength="2" maxlength="100" placeholder="${game ? "e.g. The Legend of Zelda" : "e.g. Frieren"}" autofocus>
          <button class="button primary" type="submit">Search</button></div>
      </form>
      <div id="anime-results" class="anime-results"></div>
      <button type="button" class="button secondary" data-int-action="manual">Enter manually</button>`, source);
  }

  function catalogResults() {
    const target = content.querySelector("#anime-results");
    target.innerHTML = results.length ? results.map((item, index) => {
      const saved = hasEntry(externalEntryId(item.external));
      const details = catalog === "games" ? item.description : [item.format, item.year, item.total ? `${item.total} episodes` : "Episode count unknown"].filter(Boolean).join(" · ");
      const cover = catalog === "games" ? artwork(item) : item.external.cover
        ? `<img alt="" src="${escapeHtml(item.external.cover)}" referrerpolicy="no-referrer">`
        : icon(catalog === "games" ? "gamepad" : "play");
      return `<article class="anime-result"><span class="result-cover">${cover}</span>
        <div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(details)}</p></div>
        <button class="button secondary" type="button" data-int-action="select-result" data-index="${index}"
          aria-label="Add ${escapeHtml(item.title)}"${saved ? " disabled" : ""}>${saved ? "Added" : "Add"}</button></article>`;
    }).join("") : `<p>No ${catalog === "games" ? "games" : "anime"} matched that title.</p>`;
    if (catalog === "games") loadGameArtwork(target);
    target.querySelector("button:not(:disabled)")?.focus();
  }

  function accountContent({ configured, account }) {
    const target = content.querySelector("#mal-connection");
    if (!configured) {
      target.innerHTML = "<p>Sending progress to MyAnimeList requires a connected account and Cloudflare D1.</p>";
    } else if (account) {
      target.innerHTML = `<p>Connected as <strong>${escapeHtml(account)}</strong>.</p>
        <p>Open an anime added from the catalog to send its saved status and episode count.</p>
        <button type="button" class="button secondary" data-int-action="disconnect">Disconnect</button>`;
    } else {
      target.innerHTML = `<p>Connect your MyAnimeList account to send saved watch progress from Gamify.</p>
        <button type="button" class="button primary" data-int-action="connect">Connect MyAnimeList</button>`;
    }
  }

  function account(source) {
    malPreview = undefined;
    show("MyAnimeList", `
      <form id="mal-import" class="integration-block">
        <h3>Import anime list</h3>
        <p><a href="https://myanimelist.net/panel.php?go=export" target="_blank" rel="noopener noreferrer">Export your anime list from MyAnimeList</a>.</p>
        <label class="file-label">Anime list export<input name="file" type="file" accept=".xml,.gz,application/xml,application/gzip" required></label>
        <button class="button secondary" type="submit">Preview import</button>
      </form>
      <div class="steam-sync-review" id="mal-import-review" hidden></div>
      <section class="integration-block">
        <h3>Send progress to MyAnimeList</h3>
        <div id="mal-connection"></div>
      </section>`, source);
    return perform(async (active) => {
      const account = await api("/mal");
      if (active()) accountContent(account);
    }, "Checking connection…");
  }

  function clearMalReview() {
    malPreview = undefined;
    const review = content.querySelector("#mal-import-review");
    review.replaceChildren();
    review.hidden = true;
  }

  function showMalReview(records, workspace) {
    const { added, updated, unchanged, conflicts } = prepareMalImport(records, workspace.entries);
    const review = content.querySelector("#mal-import-review");
    const changed = added.length + updated.length;
    malPreview = { records, workspace, added: added.length, updated: updated.length };
    review.innerHTML = `
      <p role="status"><strong>${added.length} new, ${updated.length} updated, ${unchanged} unchanged</strong></p>
      <p>${changed ? "Existing shows keep their details. This import updates episodes watched and scores." : "There are no changes to save."}</p>
      ${conflicts ? `<p>Gamify kept the episode count for ${conflicts} ${conflicts === 1 ? "show" : "shows"} where the exported progress exceeds the saved total.</p>` : ""}
      <div class="steam-sync-actions">
        <button class="button secondary" type="button" data-int-action="mal-cancel">Cancel</button>
        <button class="button primary" type="button" data-int-action="mal-confirm"${changed ? "" : " disabled"}>Confirm import</button>
      </div>`;
    review.hidden = false;
    review.querySelector(changed ? "[data-int-action=mal-confirm]" : "[data-int-action=mal-cancel]").focus();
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
    if (event.target.id === "catalog-search") {
      const query = data.get("query").trim();
      if (query.length < 2) {
        showMessage("Enter at least two characters to search.", true);
        return;
      }
      void perform(async (active) => {
        const found = catalog === "games" ? await searchGames(query)
          : (await api(`/anime/search?${new URLSearchParams({ q: query })}`)).anime;
        if (!active()) return;
        results = found;
        catalogResults();
      }, "Searching…");
    } else if (event.target.id === "steam-import") {
      const account = data.get("account").trim();
      void perform(async (active) => {
        clearSteamReview();
        const [{ games }, workspace] = await Promise.all([
          api("/steam", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account }),
          }),
          getWorkspace(),
        ]);
        if (active()) showSteamReview(games, workspace);
      }, "Checking your Steam library…");
    } else if (event.target.id === "mal-import") {
      const file = data.get("file");
      void perform(async (active) => {
        clearMalReview();
        const [records, workspace] = await Promise.all([readMalExport(file), getWorkspace()]);
        if (active()) showMalReview(records, workspace);
      }, "Reading your MyAnimeList export…");
    } else if (event.target.id === "playnite-import") {
      const file = data.get("file");
      void perform(async (active) => {
        if (file.size > 10_000_000) throw new Error("Choose a CSV file smaller than 10 MB.");
        const records = await parsePlaynite(await file.text());
        if (!active()) return;
        await importLibrary(records);
        if (active()) clearSteamReview();
      }, "Importing Playnite games…");
    }
  });

  dialog.addEventListener("input", ({ target }) => {
    if (target.id === "steam-account") clearSteamReview();
  });
  dialog.addEventListener("error", ({ target }) => {
    if (target.matches("img[data-wikidata-art]")) target.remove();
  }, true);
  dialog.addEventListener("change", ({ target }) => {
    if (target.type === "file" && target.form?.id === "mal-import") clearMalReview();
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
        openManual(catalog, previousTrigger);
        break;
      }
      case "steam-cancel":
        clearSteamReview();
        showMessage();
        content.querySelector("#steam-import button").focus();
        break;
      case "steam-confirm":
        if (!steamPreview) break;
        void perform(async (active) => {
          const { games, workspace, added, updated } = steamPreview;
          let result;
          try {
            result = await confirmSteamSync(games, workspace);
          } catch (error) {
            if (error.status === 409 && active()) {
              clearSteamReview();
              const current = await getWorkspace();
              if (active()) showSteamReview(games, current);
            }
            throw error;
          }
          if (!active()) return;
          clearSteamReview();
          showMessage(result?.pendingSync ? "Steam changes queued for sync." : `Steam sync complete. ${added} added, ${updated} updated.`);
        }, "Saving Steam changes…").then(() => {
          if (!steamPreview && dialog.open) content.querySelector("#steam-import button").focus();
        });
        break;
      case "mal-cancel":
        clearMalReview();
        showMessage();
        content.querySelector("#mal-import button").focus();
        break;
      case "mal-confirm":
        if (!malPreview) break;
        void perform(async (active) => {
          const { records, workspace, added, updated } = malPreview;
          let result;
          try {
            result = await confirmMalImport(records, workspace);
          } catch (error) {
            if (error.status === 409 && active()) {
              clearMalReview();
              const current = await getWorkspace();
              if (active()) showMalReview(records, current);
            }
            throw error;
          }
          if (!active()) return;
          clearMalReview();
          showMessage(result?.pendingSync ? "MyAnimeList changes queued for sync." : `MyAnimeList import complete. ${added} added, ${updated} updated.`);
        }, "Saving your anime list…").then(() => {
          if (!malPreview && dialog.open) content.querySelector("#mal-import button").focus();
        });
        break;
      case "select-result": {
        const item = results[Number(button.dataset.index)];
        if (!item) break;
        void perform(async (active) => {
          await addCatalogEntry(item);
          if (!active()) return;
          button.dataset.intAction = "saved";
          button.textContent = "Added";
          button.setAttribute("aria-label", `Added ${item.title}`);
          showMessage(`Added ${item.title} to your ${catalog === "games" ? "game library" : "watchlist"}.`);
        }, "Adding…");
        break;
      }
      case "connect":
        void perform(async (active) => {
          const { authorizationUrl } = await api("/mal/connect", { method: "POST" });
          if (active()) location.assign(authorizationUrl);
        }, "Opening MyAnimeList…");
        break;
      case "disconnect":
        void perform(async (active) => {
          const account = await api("/mal", { method: "DELETE" });
          if (active()) {
            accountContent(account);
            showMessage("MyAnimeList disconnected.");
          }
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

  return { games, searchCatalog, account };
}
