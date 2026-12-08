import { accountError, isPolicyPage, readAuthCallback, safeAvatar, workspacePage } from "./account-flow.js";
import { policyPage, settingsPage, signInPage } from "./account-views.js";
import { downloadWorkspaceJson } from "./backup-dialog.js";
import { icon } from "./icons.js";

const returnKey = "gamify.auth-return";
const recoveryKey = "gamify.auth-recovery";
const guestKey = "gamify.auth-guest";
const configKey = "gamify.auth-public-config";

function tabValue(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    return null;
  }
}

async function loadSdk() {
  if (globalThis.supabase?.createClient) return globalThis.supabase;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/vendor/supabase.js";
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject({ accountMessage: "The sign-in module couldn’t be loaded. Try again." });
    };
    document.head.append(script);
  });
  if (!globalThis.supabase?.createClient) throw { accountMessage: "The sign-in module couldn’t be loaded. Try again." };
  return globalThis.supabase;
}

function requireSuccess({ data, error }) {
  if (error) throw error;
  return data;
}

export function setupAccounts({ main, api, render, notify, onWorkspaceSession, onDisplayName, readAccountWorkspace, clearAccountWorkspace }) {
  const name = document.querySelector("#workspace-name");
  const avatar = document.querySelector("#workspace-avatar");
  const footerLink = document.querySelector("#workspace-auth");
  const menu = document.querySelector("#account-menu");
  const mobile = document.querySelector("#mobile-account");
  let callback = readAuthCallback(location.href);
  if (callback) history.replaceState(null, "", callback.cleanUrl);
  const accountPage = () => ["#account", "#settings"].includes(location.hash);
  const redirectTo = () => new URL("/", location.origin).href;
  let lastPage = callback?.nextPage ?? workspacePage(location.hash, null) ?? workspacePage(tabValue(returnKey) || "");
  let policyBack = accountPage() ? location.hash.slice(1) : lastPage;
  let guest = tabValue(guestKey) === "1";
  let config;
  let client;
  let session;
  let profile;
  let profileError;
  let loading = true;
  let startupError;
  let pending = false;
  let email = "";
  let variant = "login";
  let reauth = false;
  let profileRequest = 0;
  let avatarIdentity;

  function message(text = "", isError = false, scope = main) {
    const status = scope?.querySelector("[data-account-message]");
    if (!status) {
      if (text) notify(text);
      return;
    }
    status.hidden = !text;
    status.textContent = text;
    status.classList.toggle("is-error", isError);
  }

  function chrome() {
    const displayName = session ? profile?.display_name || "" : "";
    name.textContent = session ? displayName || session.user.email || "Gamify account" : "Personal workspace";
    onDisplayName(displayName);
    footerLink.hidden = !config?.enabled || Boolean(session);
    menu.hidden = !session;
    if (!session) menu.open = false;
    mobile.hidden = !config?.enabled;
    mobile.href = session ? "#settings" : "#account";
    mobile.setAttribute("aria-label", session ? "Account settings" : "Sign in");
    const url = session ? safeAvatar(profile?.avatar_url) : "";
    const initial = Array.from(displayName || (session ? session.user.email || "" : ""))[0]?.toLocaleUpperCase() || "";
    const identity = `${initial}:${url}`;
    if (identity === avatarIdentity) return;
    avatarIdentity = identity;
    for (const element of [avatar, mobile]) {
      if (initial) element.textContent = initial;
      else element.innerHTML = icon("user");
      if (!url) continue;
      const image = document.createElement("img");
      image.src = url;
      image.alt = "";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => image.remove(), { once: true });
      element.append(image);
    }
  }

  async function loadProfile() {
    const id = session?.user.id;
    if (!id) return;
    const request = ++profileRequest;
    try {
      const { data, error } = await client.from("profiles").select("display_name,avatar_url").eq("user_id", id).maybeSingle();
      if (error || !data) throw error || new Error("Profile row missing");
      if (request !== profileRequest) return;
      profile = data;
      profileError = "";
    } catch {
      if (request !== profileRequest) return;
      profileError = "Your profile couldn’t be loaded. Check that the Supabase workspace migration has been applied.";
    }
    chrome();
    if (location.hash === "#settings" && !pending) {
      const input = main.querySelector('[data-account-form="profile"] input');
      if (!input || !input.value || input.value === input.defaultValue) {
        // Refresh only the profile form so other unsaved account settings stay in place.
        const section = input?.closest("section");
        if (section && !profileError && !section.querySelector(".is-error")) {
          input.value = input.defaultValue = profile?.display_name || "";
        } else if (!main.querySelector("form :focus")) {
          render();
        }
      }
    }
  }

  function setSession(next) {
    const changed = (session?.user.id ?? null) !== (next?.user.id ?? null);
    session = next;
    if (!changed) return false;
    profileRequest++;
    profile = undefined;
    profileError = "";
    reauth = false;
    variant = "login";
    if (session) {
      guest = false;
      tabValue(guestKey, null);
      void loadProfile();
    } else {
      tabValue(recoveryKey, null);
    }
    chrome();
    onWorkspaceSession?.(session ? {
      client, userId: session.user.id, project: config.url, legacyWorkspace: config.legacyWorkspace === true,
    } : null);
    return true;
  }

  async function accessToken() {
    if (!session) return;
    const userId = session.user.id;
    const { data, error } = await client.auth.getSession();
    if (error || userId !== session?.user.id || userId !== data.session?.user.id) return;
    return data.session.access_token;
  }

  function goWorkspace() {
    location.hash = lastPage;
  }

  function continueAsGuest() {
    guest = true;
    tabValue(guestKey, "1");
    goWorkspace();
  }

  function signedIn(next, text = "Signed in") {
    setSession(next);
    variant = "login";
    goWorkspace();
    notify(text);
  }

  function requireRecovery() {
    variant = "recovery";
    tabValue(recoveryKey, session?.user.id);
    if (location.hash !== "#account") location.hash = "account";
  }

  function authChanged(event, next) {
    if (event === "INITIAL_SESSION") return;
    const changed = setSession(next);
    if (changed && location.hash === "#settings") render();
    if (loading || pending) return;
    if (event === "PASSWORD_RECOVERY" && next) {
      requireRecovery();
      render();
    } else if (event === "SIGNED_OUT" && changed) {
      if (openSignInIfNeeded() || accountPage()) render();
      notify("Your session ended. Sign in again when you’re ready.");
    } else if (changed && location.hash === "#account") {
      goWorkspace();
    }
  }

  async function initialize() {
    loading = true;
    startupError = "";
    let outcome;
    try {
      try {
        config = await api("/account/config");
        try {
          if (config.enabled) localStorage.setItem(configKey, JSON.stringify(config));
          else localStorage.removeItem(configKey);
        } catch {
          // Account sign-in can work without a cached public configuration.
        }
      } catch (error) {
        if (navigator.onLine) throw error;
        config = JSON.parse(localStorage.getItem(configKey) || "null");
        if (!config?.enabled) throw error;
      }
      if (!config.enabled) return;
      if (!client) {
        const sdk = await loadSdk();
        client = sdk.createClient(config.url, config.publishableKey, { auth: {
          flowType: "pkce", detectSessionInUrl: false, persistSession: true, autoRefreshToken: true,
        } });
        // Auth callbacks run under the SDK's session lock.
        client.auth.onAuthStateChange((event, next) => { setTimeout(() => authChanged(event, next), 0); });
      }
      const auth = client.auth;
      if (callback) {
        const link = callback;
        callback = undefined;
        try {
          if (link.error) throw { code: link.error };
          const result = link.code
            ? await auth.exchangeCodeForSession(link.code, link.flowId ? { flowId: link.flowId } : undefined)
            : link.tokenHash
              ? await auth.verifyOtp({ token_hash: link.tokenHash, type: link.type })
              : null;
          const data = result ? requireSuccess(result) : null;
          if (data && !data.session && link.type === "email_change") {
            outcome = { text: "Email confirmation received. Check the other address for a second link if required." };
            return;
          }
          if (!data?.session) throw { code: "otp_expired" };
          setSession(data.session);
          if (data.redirectType === "recovery" || link.type === "recovery") requireRecovery();
          else if (link.type === "email_change") {
            location.hash = "settings";
            notify("Email confirmation received.");
          } else {
            signedIn(data.session);
          }
        } catch (error) {
          const { data } = await auth.getSession();
          setSession(data?.session);
          outcome = { text: accountError(error), isError: true };
        }
      } else {
        const result = await auth.getSession();
        if (result.error && !navigator.onLine) {
          const prefix = new URL(config.url).hostname.split(".")[0];
          const cached = JSON.parse(localStorage.getItem(`sb-${prefix}-auth-token`) || "null");
          if (cached?.access_token && cached.user?.id) setSession(cached);
          else throw result.error;
        } else {
          setSession(requireSuccess(result).session);
        }
        if (session && tabValue(recoveryKey) === session.user.id) requireRecovery();
        else if (session && location.hash === "#account") location.hash = "settings";
      }
    } catch (error) {
      startupError = error?.accountMessage || (config?.enabled ? accountError(error) : "The account service couldn’t be reached. Try again.");
      if (!session) config = undefined;
    } finally {
      loading = false;
      openSignInIfNeeded();
      chrome();
      if (accountPage() && !pending) render();
      if (outcome) message(outcome.text, outcome.isError);
    }
  }

  function view(page) {
    if (isPolicyPage(page)) return policyPage(page, policyBack);
    if (page === "settings" && session && variant !== "recovery") {
      return settingsPage({ user: session.user, profile, profileError, canDelete: config?.canDelete, reauth });
    }
    return signInPage({ loading, error: startupError, config, variant, email });
  }

  function openSignInIfNeeded() {
    if (loading || !config?.enabled || session || guest || accountPage() || isPolicyPage(location.hash.slice(1))) return false;
    lastPage = workspacePage(location.hash);
    tabValue(returnKey, lastPage);
    policyBack = "account";
    history.replaceState(history.state, "", "#account");
    return true;
  }

  function routeChanged() {
    menu.open = false;
    if (isPolicyPage(location.hash.slice(1)) || openSignInIfNeeded()) return;
    if (!accountPage()) {
      lastPage = workspacePage(location.hash);
      tabValue(returnKey, lastPage);
    } else if (variant === "recovery" && location.hash === "#settings") {
      location.hash = "account";
    } else if (session && location.hash === "#account" && variant !== "recovery") {
      location.hash = "settings";
    }
    policyBack = accountPage() ? location.hash.slice(1) : lastPage;
  }

  function showVariant(next) {
    variant = next;
    render();
    main.querySelector("[data-account-form] input")?.focus();
  }

  async function perform(scope, operation, label = "Working…") {
    if (pending || !client) return;
    pending = true;
    const controls = [...(scope || main).querySelectorAll("button:not(:disabled)")];
    for (const control of controls) control.disabled = true;
    scope?.setAttribute("aria-busy", "true");
    message(label, false, scope || main);
    try {
      const text = await operation();
      if (scope?.isConnected) message(text || "", false, scope);
    } catch (error) {
      if (error?.code === "reauthentication_needed") {
        reauth = true;
        const verification = scope?.querySelector(".account-verification");
        if (verification) verification.hidden = false;
      }
      message(error?.accountMessage ?? accountError(error), true, scope?.isConnected ? scope : main);
    } finally {
      for (const control of controls) control.disabled = false;
      scope?.removeAttribute("aria-busy");
      pending = false;
    }
  }

  async function signOut() {
    // Local sign-out clears the SDK session before it revokes the refresh token remotely.
    await client.auth.signOut({ scope: "local" });
    setSession(null);
    tabValue(recoveryKey, null);
    variant = "login";
    continueAsGuest();
  }

  const submit = {
    async login(values) {
      const { session: next } = requireSuccess(await client.auth.signInWithPassword({ email, password: values.password }));
      signedIn(next);
    },
    async signup(values) {
      const displayName = values.displayName.trim();
      if (!displayName) throw { accountMessage: "Enter a display name." };
      const { session: next } = requireSuccess(await client.auth.signUp({
        email, password: values.password, options: { data: { display_name: displayName }, emailRedirectTo: redirectTo() },
      }));
      if (next) signedIn(next);
      else {
        showVariant("login");
        message("Check your email for a confirmation link.");
      }
    },
    async forgot() {
      requireSuccess(await client.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() }));
      showVariant("login");
      message("If the account exists, a password reset link will arrive by email.");
    },
    async recovery(values) {
      requireSuccess(await client.auth.updateUser({ password: values.password }));
      await signOut();
      notify("Password updated. Sign in with your new password.");
    },
    async profile(values) {
      const displayName = values.displayName.trim();
      if (!displayName) throw { accountMessage: "Enter a display name." };
      const id = session.user.id;
      const data = requireSuccess(await client.from("profiles").update({ display_name: displayName })
        .eq("user_id", id).select("display_name,avatar_url").single());
      if (session?.user.id === id) {
        profileRequest++;
        profile = data;
        profileError = "";
        chrome();
      }
      return "Display name saved.";
    },
    async email(values) {
      requireSuccess(await client.auth.updateUser({ email: values.email.trim() }, { emailRedirectTo: redirectTo() }));
      return "Check your email for confirmation links. Supabase may ask you to confirm from both addresses.";
    },
    async password(values) {
      requireSuccess(await client.auth.updateUser({ password: values.password, ...(values.code && { nonce: values.code.trim() }) }));
      reauth = false;
      return "Password updated.";
    },
    async export() {
      if (!navigator.onLine) throw { accountMessage: "Reconnect to download the latest account data." };
      const userId = session.user.id;
      const project = config.url;
      const [{ user }, profileRow, { workspace, pendingEdits, retainedEdits, legacyWorkspace }] = await Promise.all([
        client.auth.getUser().then(requireSuccess),
        client.from("profiles").select("display_name,avatar_url,created_at,updated_at").eq("user_id", userId)
          .abortSignal(AbortSignal.timeout(12000)).single().then(requireSuccess),
        readAccountWorkspace({ userId, project }).catch((error) => {
          throw { accountMessage: error.message };
        }),
      ]);
      if (session?.user.id !== userId || user?.id !== userId) {
        throw { accountMessage: "The account changed. Open Account settings to download the current account’s data." };
      }
      const { schemaVersion, entries, savedLists } = workspace;
      downloadWorkspaceJson({
        schemaVersion, entries, savedLists,
        exportedAt: new Date().toISOString(),
        account: {
          id: user.id, email: user.email ?? null, pendingEmail: user.new_email ?? null,
          createdAt: user.created_at, emailConfirmedAt: user.email_confirmed_at ?? null,
          providers: [...new Set((user.identities ?? []).map(({ provider }) => provider))],
          profile: profileRow,
        },
        pendingEdits, retainedEdits, ...(legacyWorkspace && { legacyWorkspace }),
      }, "gamify-account-data");
      return "Account data download started.";
    },
    async delete(values) {
      if (!navigator.onLine) throw { accountMessage: "Reconnect to delete your account." };
      const userId = session.user.id;
      const project = config.url;
      try {
        await api("/account/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: values.confirmation }),
        });
      } catch (error) {
        throw { accountMessage: error.message };
      }
      let cleared = true;
      try {
        if (session?.user.id === userId) {
          setSession(null);
          await signOut();
        }
      } catch {
        cleared = false;
      }
      try {
        await clearAccountWorkspace({ userId, project });
      } catch {
        cleared = false;
      }
      notify(cleared ? "Account deleted." : "Account deleted. Gamify couldn’t clear this browser’s account state.");
    },
  };

  main.addEventListener("submit", (event) => {
    const form = event.target;
    const kind = form.dataset.accountForm;
    if (!kind || !Object.hasOwn(submit, kind)) return;
    event.preventDefault();
    if (!session && ["profile", "email", "password", "export", "delete", "recovery"].includes(kind)) {
      message("Sign in again to make changes to your account.", true, form);
      return;
    }
    const values = Object.fromEntries(new FormData(form));
    if (["login", "signup", "forgot"].includes(kind)) email = values.email.trim();
    void perform(form.closest(".account-page") || form, async () => {
      const text = await submit[kind](values);
      if (kind === "password" && form.isConnected) {
        form.reset();
        form.querySelector(".account-verification").hidden = true;
      }
      return text;
    }, kind === "export" ? "Preparing your account data…" : kind === "delete" ? "Deleting your account…" : undefined);
  });

  document.addEventListener("click", (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
    const control = event.target.closest("[data-account-action]");
    if (!control) return;
    const action = control.dataset.accountAction;
    if (action === "guest") continueAsGuest();
    else if (action === "retry") {
      void initialize();
      render();
    } else if (["login", "signup", "forgot"].includes(action)) {
      const field = main.querySelector('[name="email"]');
      if (field) email = field.value.trim();
      showVariant(action);
    } else if (action === "signout") {
      void perform(accountPage() ? main : menu, async () => {
        await signOut();
        notify("Signed out.");
      }, "Signing out…");
    } else if (action === "send-code") {
      void perform(control.closest("form"), async () => {
        requireSuccess(await client.auth.reauthenticate());
        return "Check your email for the verification code.";
      });
    } else if (action === "retry-profile") {
      if (!pending) void loadProfile();
    } else if (action.startsWith("oauth-") && config?.providers.includes(action.slice(6))) {
      void perform(main.querySelector(".account-card"), async () => {
        tabValue(returnKey, lastPage);
        requireSuccess(await client.auth.signInWithOAuth({ provider: action.slice(6), options: { redirectTo: redirectTo() } }));
      }, "Opening the sign-in provider…");
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });

  return { initialize, routeChanged, view, accessToken };
}
