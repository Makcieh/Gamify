const workspacePages = new Set(["dashboard", "games", "anime", "projects"]);
const emailTypes = new Set(["email", "signup", "recovery", "email_change"]);
const callbackKeys = ["code", "sb_flow_id", "token_hash", "type", "error", "error_code", "error_description", "access_token", "refresh_token"];

export function workspacePage(hash, fallback = "dashboard") {
  const page = hash.replace(/^#/, "");
  return workspacePages.has(page) ? page : fallback;
}

export function isPolicyPage(page) {
  return page === "terms" || page === "privacy";
}

export function readAuthCallback(href) {
  const url = new URL(href);
  const query = url.searchParams;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const queryCallback = ["code", "token_hash", "error", "error_code", "error_description", "access_token", "refresh_token"].some((key) => query.has(key));
  const fragmentCallback = ["access_token", "refresh_token", "error", "error_code", "error_description"].some((key) => fragment.has(key));
  if (!queryCallback && !fragmentCallback) return;
  const params = queryCallback ? query : fragment;
  const error = params.get("error_code") || params.get("error") || (params.has("error_description") ? "access_denied" : null);
  const type = params.get("type");
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const callback = {
    code: code?.length <= 2048 ? code : null,
    flowId: params.get("sb_flow_id")?.slice(0, 128) || undefined,
    tokenHash: tokenHash?.length <= 2048 && emailTypes.has(type) ? tokenHash : null,
    type: emailTypes.has(type) ? type : null,
    error,
  };
  if (fragmentCallback) url.hash = "";
  for (const key of callbackKeys) query.delete(key);
  const nextPage = url.hash ? workspacePage(url.hash) : null;
  url.hash = "account";
  return { ...callback, nextPage, cleanUrl: url.href };
}

export function accountError(error) {
  const messages = {
    invalid_credentials: "The email or password is incorrect.",
    email_not_confirmed: "Confirm your email from your inbox before signing in.",
    email_address_invalid: "Enter a valid email address.",
    email_address_not_authorized: "This deployment can’t send email to that address. Contact the workspace administrator.",
    user_already_exists: "If you already have an account, sign in or reset your password.",
    weak_password: "Choose a stronger password and try again.",
    same_password: "Choose a password different from your current one.",
    otp_expired: "This link or verification code has expired. Request a new one.",
    bad_code_verifier: "Open the email link in the browser that requested it, or request a new link.",
    pkce_code_verifier_not_found: "Open the link in the browser that requested it, or request a new link.",
    flow_state_not_found: "This sign-in link has expired. Start sign-in again.",
    flow_state_expired: "This sign-in link has expired. Start sign-in again.",
    session_not_found: "Your session has expired. Sign in again.",
    refresh_token_not_found: "Your session has expired. Sign in again.",
    reauthentication_needed: "Request a verification code before changing your password.",
    reauthentication_not_valid: "The verification code is invalid or expired.",
    provider_disabled: "This sign-in provider is unavailable.",
    access_denied: "Sign-in was cancelled or access was denied.",
    over_email_send_rate_limit: "Too many emails were requested. Wait a moment and try again.",
    over_request_rate_limit: "Too many requests. Wait a moment and try again.",
  };
  if (Object.hasOwn(messages, error?.code)) return messages[error.code];
  if (error?.name === "AuthPKCECodeVerifierMissingError") return messages.pkce_code_verifier_not_found;
  if (error?.status === 429) return messages.over_request_rate_limit;
  if ([401, 403].includes(error?.status)) return messages.session_not_found;
  if (error?.name === "AuthRetryableFetchError" || error?.name === "TypeError" || error?.status >= 500) {
    return "The account service couldn’t complete the request. Try again.";
  }
  return "The account request couldn’t be completed. Check the details and try again.";
}

export function safeAvatar(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}
