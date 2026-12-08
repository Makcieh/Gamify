# Gamify

Gamify is a personal dashboard built with HTML, CSS, and JavaScript. The game library tracks platforms and hours played. The anime watchlist tracks episode progress. Projects track deadlines, next actions, and completion. Search across all three sections from the header.

## Run locally

With Node.js installed, run `npm run dev` and open <http://127.0.0.1:4173>. On Windows PowerShell, `npm.cmd run dev` also works.

The preview starts with editable sample entries and saves changes in your browser. The sample artwork lives in `public/art/`.

## Back up your workspace

From **Dashboard → Backup & restore**, export a JSON file containing games, anime, projects, tags, and saved list data. Import a backup to preview its contents. **Merge** adds entries and lists with new IDs and keeps matches already in the workspace. **Replace** replaces the current entries and saved lists when you confirm.

Add shared tags from any entry editor. The tag field suggests tags from the whole workspace, and global search includes tags. Press **N** to open a new entry or **/** to focus search. After deleting an entry, use **Undo** in the notification to restore it.

Browser upgrades carry forward existing entries and save the versioned format on the next write. For existing D1 deployments, apply the migrations before deploying the upgraded Worker.

## Supabase workspace schema

Supabase stores private account workspaces at cloud schema version 9. Browser storage and JSON backups use the existing version 7 format. The application keeps tags as arrays on entries so tags round-trip with backups. Project subtasks and activity are separate Postgres rows with an explicit position. The schema stores database sync timestamps separately from historical activity dates.

1. In a development Supabase project's **SQL Editor**, apply the [workspace migration](supabase/migrations/20261208000100_workspace.sql) if it has not already been applied. Then apply the [workspace sync migration](supabase/migrations/20261208000200_workspace_sync.sql). [Supabase database migrations](https://supabase.com/docs/guides/local-development/database-migrations)
2. Run the [ownership tests](supabase/tests/workspace_rls.sql) and [sync transaction tests](supabase/tests/workspace_sync.sql) in separate SQL Editor queries. The scripts create synthetic users, exercise authenticated and anonymous access, and roll back their fixtures.

The SQL test checks RLS and owner-only reads, inserts, updates, and deletes on `profiles`, `games`, `anime`, `projects`, `project_tasks`, `project_activity`, and `saved_lists`. It also checks owner reassignment, links to another account's projects, same-account Steam and MAL duplicates, server-managed timestamps, automatic private profiles, and the cascade when a test Auth user is deleted. [Supabase RLS guide](https://supabase.com/docs/guides/database/postgres/row-level-security)

### Enable sign-in

Sign in to the Supabase dashboard when you are ready to select the project, apply both workspace migrations, and configure Auth. People using Gamify sign in through the app. For local development, add the values below to `.dev.vars` and run `npm.cmd run dev` in Windows PowerShell or `npm run dev` elsewhere. In Cloudflare, use the production Worker's **Settings → Variables and Secrets** to set runtime variables and secrets. An existing D1 workspace can be exported and imported into Supabase or kept for one designated owner.

| Variable | Where it comes from |
| --- | --- |
| `SUPABASE_URL` | Project URL in the Supabase **Connect** dialog |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key in **Settings → API Keys**. A legacy anon key also works. |
| `SUPABASE_OAUTH_PROVIDERS` | Optional comma-separated list of configured providers, such as `google,github,discord` |
| `SUPABASE_SECRET_KEY` | Optional server-only key that enables account deletion. A legacy service-role key also works. |
| `GAMIFY_LEGACY_OWNER_ID` | Optional User UID from **Authentication → Users** for the account that can open the original D1 workspace or use the server's default Steam profile. |

Use [`.env.example`](.env.example) as a reference. Only the project URL and publishable key are intended for browser code. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

1. In **Authentication → Sign In / Providers**, enable **Email**, signups, and **Confirm email**. Leave Supabase anonymous sign-ins disabled for Gamify's browser-only guest mode. [Password authentication setup](https://supabase.com/docs/guides/auth/passwords)
2. In **Authentication → URL Configuration**, set **Site URL** to the deployed Gamify origin. Add the deployed root URL and `http://127.0.0.1:4173/` as redirect URLs. For the current Worker, the deployed root is `https://gamify.maxxfrio123.workers.dev/`. Use the same hostname throughout a local flow. Gamify exchanges the PKCE code at the root and restores its hash route afterward. [Redirect URL setup](https://supabase.com/docs/guides/auth/redirect-urls) · [Supabase PKCE flow](https://supabase.com/docs/guides/auth/sessions/pkce-flow)
3. In **Authentication → Emails → SMTP Settings**, enable custom SMTP before opening signups to others. Enter the sender address, host, port, username, and password from your mail provider. Test confirmation and password recovery by opening each default link in the browser that requested it. [Custom SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp)
4. For optional OAuth, register an app with each provider and use the Supabase callback URL shown in that provider's Supabase settings. Enter its client ID and secret under **Authentication → Sign In / Providers** and enable it. Add its name to `SUPABASE_OAUTH_PROVIDERS` so it appears in Gamify. [Google](https://supabase.com/docs/guides/auth/social-login/auth-google) · [GitHub](https://supabase.com/docs/guides/auth/social-login/auth-github) · [Discord](https://supabase.com/docs/guides/auth/social-login/auth-discord)

For email confirmation or recovery across devices, the app also supports token-hash links. In a Supabase email template's HTML link, append `?token_hash={{ .TokenHash }}&amp;type=email` to the Gamify root for signup confirmation or `?token_hash={{ .TokenHash }}&amp;type=recovery` for password reset. Use a root URL appropriate to that environment. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)

When accounts are configured, signed-out visitors start on **Sign in to Gamify**. **Continue without an account** opens the device workspace and remembers the choice for that tab. Guests can reopen sign-in from the sidebar or mobile account icon. Signing in or continuing as a guest opens the originally requested workspace page. Confirm the signup email, sign in, and open **Account settings** from the account menu. The SDK handles session persistence and refresh. The local start script and Wrangler's custom build copy the SDK bundle from the lockfile-installed npm package. [Wrangler custom builds](https://developers.cloudflare.com/workers/wrangler/custom-builds/)

### Account data and privacy

Open **Account settings → Account data and deletion → Download account data** while signed in and online. The JSON includes account details, the private profile, the latest synced entries and saved lists, and separate sections for pending and retained edits stored in that browser. The top-level workspace can be imported through **Backup & restore**. Pending and retained edits are available for reference in the JSON. An assigned D1 owner's download also includes a separate legacy workspace snapshot.

To test deletion, use a disposable account with the Worker secret `SUPABASE_SECRET_KEY` set. Download and open the JSON first, then choose **Delete my account**, type `DELETE`, and confirm. The Worker verifies the Supabase session and permanently deletes its Auth user. Database foreign keys remove all of that user's Gamify rows and sync receipts. Gamify clears that account's cache and preferences in the browser and opens the guest workspace. Downloaded files and caches in other browsers remain on those devices. An optional deployment-owned D1 database is managed separately. [Supabase user deletion](https://supabase.com/docs/guides/auth/managing-user-data#deleting-users)

The **Terms of use** and **Privacy notice** placeholders are linked in the site footer and on the signup screen. The privacy page describes which data is stored in Supabase and in the browser and which lookups use third-party services.

### Worker API access

Gamify sends the current access token as an Authorization bearer header. The Worker verifies it with Supabase Auth before serving workspace data or contacting a catalog. The public account configuration endpoint supplies the project URL and publishable key for sign-in. A private browser window should receive HTTP 401 when opening `/api/entries` directly. [Supabase getUser](https://supabase.com/docs/reference/javascript/auth-getuser)

Steam allows six requests per minute per signed-in user. Anime search and episode checks share a limit of 20 requests per minute per signed-in user. Cloudflare enforces these limits per location and returns HTTP 429 through Gamify when the limit is reached. The standalone preview applies the same quotas in memory. [Workers rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

### Sync and import

Guests use the device workspace. Sign in to load your Supabase workspace. On the first sign-in with device data, review the counts, download a JSON backup if you want a copy, and choose **Merge into account** or **Skip**. Merge matches Steam and MyAnimeList IDs and keeps the account's matching entries. The local copy stays on the device and is available after sign-out. You can reopen the import from the sync menu.

- Edits appear immediately and queue on this device until Supabase acknowledges them. The toolbar shows **Syncing**, **Synced**, **Offline**, or **Error**. A workspace that has loaded once can keep accepting edits in the open app while offline. On reconnect, pending operations retry in order. Completed operation receipts are retained for 30 days to protect retries after a lost response.
- The last accepted server write stays authoritative for an entry. If another device changes the same entry first, Gamify rolls back the optimistic edit, shows an error, and keeps the proposal in the sync menu. Review it before choosing **Apply these edits**. You can also **Download retained edits**. Workspace replacements require a fresh preview when the server revision changes.
- **Backup & restore** exports or imports the workspace you're using. A signed-in backup includes the visible workspace with pending edits. The sync menu can export rejected edits separately. Signing out returns to the device workspace. The cache and unsent queue are stored under the Supabase project and account so they can resume on the same device.
- To test cross-device sync, edit an entry in one browser profile and sign in with the same account in another. Use **Sync now** to fetch the latest copy. Test two competing edits with one browser offline, then reconnect it and review the retained edit.

## Dashboard

**Currently active** shows Playing games, Watching anime, and In progress projects. **Needs attention** shows overdue or blocked projects and games or anime with a recorded inactivity warning. Select an entry to open its editor.

The dashboard shows the backlog across all three sections and the share of tracked entries marked Completed. Wishlist games are excluded from the completion rate. Completed projects count in the month of their saved completion date, including archived projects. Genre counts use the genres recorded on anime entries.

The six-month playtime chart counts increases made when editing hours on an existing game and Steam increases between two confirmed last-played dates in the same local calendar month. The episode total counts changes logged on existing shows since Monday. A decrease reduces that month’s recorded game hours or that day’s episode count, down to zero. Starting a rewatch keeps the earlier episode count in the activity history. Starting totals, undated older activity, Playnite totals, and MyAnimeList imports stay in the library totals.

Apply `0008_dashboard_activity.sql` before deploying to an existing D1 workspace. New activity is included in JSON backups.

## Track games

Edit a game to set its rating, notes or short review, start and finish dates, and replay count. Use **Wishlist** for games you want to add to your library and **Replaying** for another playthrough. **Pick my next game** draws from Backlog, with optional platform and tag filters. **Start playing** sets today's start date and moves the game to Playing.

Playing and Paused games show an inactivity indicator after more than 60 days of known inactivity. Gamify checks the most recent Steam play time, recorded status or hours change, and start date. Games without dated activity stay unflagged.

Existing D1 workspaces should apply migration `0005_game_tracking.sql` before deploying the tracking update.

## Track anime

Use **−** or **+ Episode** on a watchlist card, or select the episode count to enter an exact value. Logging the first episode of a planned show starts it. Logging the last known episode completes it. Edit a show to manage its rating, notes, dates, favorite flag, season, studio, genres, and rewatch count.

Use **Pick something to watch** to draw from **Plan to watch**, with an optional limit of 12 episodes. The watchlist remembers your sort and filters. Watching and On hold shows display an inactivity badge after 30 days when dated activity is available.

For catalog shows marked **Currently airing**, select **Check episodes** to see whether Jikan lists the next episode as aired. Release weekdays are informational. Episode availability depends on the catalog and can lag behind a broadcast. Apply `0006_anime_tracking.sql` before deploying to an existing D1 workspace.

## Track projects

Add, edit, check off, reorder, and remove subtasks in the project editor. Progress comes from the checklist unless **Set progress manually** is selected. Existing projects keep their manual percentages until you turn off the override.

Set a priority, due date, tags, and optional repository, live site, design, and documentation links. The editor shows recent activity and known project dates. Existing projects keep unknown historical dates. Once an in-progress project has recorded activity, it shows an inactivity badge after 14 days without a change.

Switch between **List** and **Kanban board** from Projects. Drag a card to another column, or choose a destination under **Move to** and select **Move**. Moving to **Blocked** requires a reason. Your last view and sort are saved on this device.

Use **Duplicate project** in the editor to copy its saved details and checklist into a new Planned project with unchecked tasks. Archive a completed project from its editor. The **Archived** tab lets you open and restore it. Apply `0007_project_tracking.sql` before deploying to an existing D1 workspace.

## Import games and anime

### Steam

1. Get a [Steam Web API key](https://steamcommunity.com/dev/apikey). To share a library with the API, go to **Steam Profile → Edit Profile → Privacy Settings** and set **Game details** to **Public**. [Steam library API](https://partner.steamgames.com/doc/webapi/IPlayerService/#GetOwnedGames)
2. Set up Gamify sign-in, add the following to an untracked `.dev.vars` file, and restart the local preview. In production, configure `STEAM_API_KEY` as a Worker secret. To provide a default profile for your account, also set `STEAM_ID` and `GAMIFY_LEGACY_OWNER_ID` as Worker variables. [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

   ```dotenv
   STEAM_ID=YOUR_17_DIGIT_ID
   STEAM_API_KEY=YOUR_STEAM_WEB_API_KEY
   ```

3. Sign in to Gamify and open **Game Library → Import games**. Enter a **17-digit SteamID64** or a **Steam Community profile URL**, such as a custom URL ending in `/id/yourname`. The designated owner can leave the field blank if a default is configured. Click **Preview Steam sync**, review the new, updated, and unchanged counts, then choose **Confirm sync** or **Cancel**. Games are matched by Steam App ID. Re-sync refreshes playtime, last played, and artwork from Steam while preserving your saved titles, notes, tags, statuses, and other edits.

Existing D1 workspaces should apply migration `0004_steam_metadata.sql` before deploying this update.

### Playnite

In Playnite’s **Library Exporter Advanced** add-on, use English column headers and export your library as CSV. Include **Sources**, **Game Id**, **Time Played**, and **Completion Status** where available. In Gamify, choose **Game Library → Import games → Playnite CSV** and select the file. Playnite's **Time Played** column is interpreted as seconds. Reimporting refreshes any supplied playtime. Steam entries with a numeric Steam App ID in the CSV also match direct Steam imports. [Playnite export add-on](https://github.com/darklinkpower/PlayniteExtensionsCollection)

### Anime catalog

Sign in to Gamify, then open **Anime Watchlist → Add a show** and search by title. Select a result to add it to **Plan to watch** with its poster, episode count, genres, season, year, studio, and airing information when available. Catalog search uses Jikan with Tenrai as a fallback and needs no catalog API key. **Enter manually** also works in the device workspace. [Jikan API](https://docs.api.jikan.moe/)

### MyAnimeList import

Download your anime list from [MyAnimeList export](https://myanimelist.net/panel.php?go=export). In Gamify, open **Anime Watchlist → MyAnimeList**, choose the `.xml.gz` or unzipped `.xml` file, and select **Preview import**. Review the counts before confirming. Matching shows update only episodes watched and score. An unrated item keeps its saved rating, and watched counts beyond a show's saved total are skipped. This works with browser storage or D1 without connecting a MyAnimeList account.

### MyAnimeList account

Sending progress to MyAnimeList uses the Worker and D1 and requires the designated owner to sign in. Apply the migrations below and register a MyAnimeList **Web** application with the exact redirect URI `https://YOUR_WORKER_HOST/api/mal/callback`. Configure `MAL_CLIENT_ID` and `MAL_REDIRECT_URI` as Worker variables and `MAL_CLIENT_SECRET` as a Worker secret. For a locally registered redirect, run Wrangler with D1 and put the matching settings in `.dev.vars`. [MyAnimeList application registration](https://myanimelist.net/apiconfig)

Under **Anime Watchlist → MyAnimeList**, choose **Connect MyAnimeList**. Open an anime added from the catalog and choose **Send saved progress to MyAnimeList** to add or update its status and watched episode count on that account. This sends the saved progress for one show at a time.

## Deploy to Cloudflare Workers

1. In the project folder, install the locked dependencies, sign in to Cloudflare, and deploy the Worker. On Windows PowerShell, use the following commands.

   ```powershell
   npm.cmd ci
   npx.cmd wrangler login
   npm.cmd run deploy -- --dry-run
   npm.cmd run deploy
   ```

   Wrangler prints your Worker URL. The first deployment uses browser storage scoped to that URL. Entries saved on localhost stay accessible at localhost. Continue developing locally and run the deploy command again when changes are ready. [Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)

2. Follow **Enable sign-in** to set up Supabase and the Worker's runtime variables and secrets. Supabase accounts provide cloud sync. For a private deployment, you can also restrict who can open the site using Cloudflare Access. [Cloudflare Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/#protect-one-worker)

3. If maintaining the original single-owner D1 workspace, keep your existing D1 binding or create a database. Set `GAMIFY_LEGACY_OWNER_ID` to that owner's Supabase User UID. Skip the remaining D1 setup if using Supabase for all accounts.

   ```powershell
   npx wrangler d1 create gamify-db
   ```

   Add the following top-level property to `wrangler.jsonc`, using the database ID from Wrangler. If Wrangler added a binding automatically, set its name to `DB`.

   ```json
   "d1_databases": [
     {
       "binding": "DB",
       "database_name": "gamify-db",
       "database_id": "YOUR_DATABASE_ID"
     }
   ]
   ```

4. Apply the migration and redeploy.

   ```powershell
   npx wrangler d1 migrations apply DB --remote
   npm run deploy
   ```

   D1 starts with an empty workspace. Sample entries and edits from browser mode remain stored in their original browser. [Cloudflare D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)

To test the D1 mode locally after adding the binding, run `npx wrangler d1 migrations apply DB --local` followed by `npm run dev:cloud`.
