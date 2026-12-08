import { icon } from "./icons.js";
import { escapeHtml } from "./views.js";

const providerLabels = { google: "Google", github: "GitHub", discord: "Discord" };

function emailInput(value = "") {
  return `<label>Email <input type="email" name="email" required maxlength="254" autocomplete="email" value="${escapeHtml(value)}"></label>`;
}

function passwordInput(isNew) {
  return `<label>${isNew ? "New password" : "Password"} <input type="password" name="password" required maxlength="1024"
    autocomplete="${isNew ? "new-password" : "current-password"}"${isNew ? ' minlength="6"' : ""}></label>`;
}

function statusLine() {
  return '<p class="account-message" data-account-message role="status" hidden></p>';
}

function action(action, label, className = "account-link") {
  return `<button class="${className}" type="button" data-account-action="${action}">${label}</button>`;
}

function accountPanel(title, content, bottom = "") {
  return `<div class="account-page"><section class="account-card" aria-labelledby="account-title">
    <span class="account-heading-icon">${icon("user")}</span><h1 id="account-title">${title}</h1>
    ${content}${bottom ? `<div class="account-links">${bottom}</div>` : ""}
  </section></div>`;
}

const guestButton = action("guest", "Continue without an account");

export function signInPage({ loading, error, config, variant, email }) {
  if (loading) return accountPanel("Account", '<p role="status">Checking your session…</p>', guestButton);
  if (!config?.enabled) {
    const message = escapeHtml(config?.message || error || "Sign-in is unavailable on this deployment.");
    return accountPanel("Account", `<p>${message}</p>`, `${error ? action("retry", "Try again") : ""}${guestButton}`);
  }

  if (variant === "recovery") {
    return accountPanel("Choose a new password",
      `<form data-account-form="recovery">${passwordInput(true)}<button type="submit" class="button primary">Save new password</button></form>${statusLine()}`,
      action("signout", "Cancel and sign out"));
  }
  if (variant === "signup") {
    return accountPanel("Create an account",
      `<form data-account-form="signup">
        <label>Display name <input name="displayName" required maxlength="100" autocomplete="nickname"></label>
        ${emailInput(email)}${passwordInput(true)}
        <p>Read the <a href="#terms">Terms of use</a> and <a href="#privacy">Privacy notice</a> before creating your account.</p>
        <button type="submit" class="button primary">Create account</button>
      </form>${statusLine()}`, `${action("login", "Already have an account? Sign in")}${guestButton}`);
  }
  if (variant === "forgot") {
    return accountPanel("Reset your password",
      `<form data-account-form="forgot">${emailInput(email)}
        <button type="submit" class="button primary">Send reset link</button>
      </form>${statusLine()}`, `${action("login", "Back to sign in")}${guestButton}`);
  }
  return accountPanel("Sign in to Gamify",
    `<form data-account-form="login">
      ${emailInput(email)}${passwordInput(false)}
      ${action("forgot", "Forgot password?")}
      <button type="submit" class="button primary">Sign in</button>
    </form>${statusLine()}
    ${config.providers.length ? `<div class="account-oauth">
      ${config.providers.map((provider) => action(`oauth-${provider}`, `Continue with ${providerLabels[provider]}`, "button secondary")).join("")}
    </div>` : ""}`,
    `${action("signup", "Create an account")}${guestButton}`);
}

export function settingsPage({ user, profile, profileError, canDelete, reauth }) {
  const currentEmail = escapeHtml(user.email || "Email unavailable");
  const pendingEmail = user.new_email ? `<p>Confirmation pending for ${escapeHtml(user.new_email)}.</p>` : "";
  return `
    <div class="page-heading category-heading"><div><h1>Account settings</h1><p>Signed in as ${currentEmail}</p></div>
      ${action("signout", "Sign out", "button secondary")}
    </div>
    <div class="account-settings">
      <section class="account-card"><h2>Profile</h2>
        ${profileError ? `<p class="account-message is-error">${escapeHtml(profileError)}</p>${action("retry-profile", "Reload profile")}` : ""}
        <form data-account-form="profile">
          <label>Display name <input name="displayName" required maxlength="100" autocomplete="nickname" value="${escapeHtml(profile?.display_name || "")}"></label>
          <button type="submit" class="button secondary">Save display name</button>${statusLine()}
        </form>
      </section>
      <section class="account-card"><h2>Change email</h2>${pendingEmail}
        <form data-account-form="email">
          <label>New email <input type="email" required name="email" maxlength="254" autocomplete="email"></label>
          <button type="submit" class="button secondary">Send confirmation</button>${statusLine()}
        </form>
      </section>
      <section class="account-card"><h2>Change password</h2>
        <form data-account-form="password">
          ${passwordInput(true)}
          <div class="account-verification"${reauth ? "" : " hidden"}>
            ${action("send-code", "Send verification code", "button secondary")}
            <label>Verification code <input name="code" inputmode="numeric" maxlength="12" autocomplete="one-time-code"></label>
          </div>
          <button type="submit" class="button secondary">Update password</button>${statusLine()}
        </form>
      </section>
      <section class="account-card account-danger"><h2>Account data and deletion</h2>
        <p>Download your profile, cloud workspace, and unsynced account edits on this device before deleting your account.</p>
        <form data-account-form="export">
          <button type="submit" class="button secondary">Download account data</button>${statusLine()}
        </form>
        <p>Deletion permanently removes your sign-in and Supabase workspace. Your separate guest workspace stays on this device. <a href="#privacy">Privacy notice</a></p>
        ${canDelete ? `<details><summary>Delete my account</summary>
          <form data-account-form="delete">
            <label>Type DELETE to confirm <input name="confirmation" required pattern="DELETE" maxlength="6" autocomplete="off"></label>
            <button type="submit" class="button danger">Permanently delete account</button>${statusLine()}
          </form></details>` : "<p>Account deletion is unavailable on this deployment.</p>"}
      </section>
    </div>`;
}

export function policyPage(page, back) {
  const terms = page === "terms";
  return accountPanel(terms ? "Terms of use" : "Privacy notice", terms
    ? `<p>These are placeholder terms for Gamify.</p>
      <p>Use Gamify to track your games, anime, and projects. Keep your account credentials secure and use connected services according to their terms.</p>
      <p>Catalog results, artwork, and playtime come from third-party services and may change. You can download a copy of your workspace or delete your account from Account settings.</p>`
    : `<p>This is a placeholder privacy notice for Gamify.</p>
      <h2>Your account and workspace</h2>
      <p>Supabase stores your sign-in details, private profile, and synced entries, including notes, progress, project tasks, activity, and saved lists. Your browser stores the guest workspace, account cache, and edits waiting to sync.</p>
      <h2>Connected services</h2>
      <p>Cloudflare runs Gamify. Steam and anime lookup requests send the profile identifier, search term, or episode being checked to the relevant catalog service. Artwork and avatar images can load from their original providers.</p>
      <h2>Download or delete your data</h2>
      <p>In <a href="#settings">Account settings</a>, download your account data or permanently delete your Supabase account and workspace. Deletion clears this browser’s account cache. Guest data, downloaded files, and copies in other browsers remain on those devices. Legacy D1 data belongs to the deployment and has a separate backup and deletion process.</p>`,
    `<a class="account-link" href="#${back}">Return to Gamify</a>`);
}
