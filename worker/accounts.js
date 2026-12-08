import { json, readJson, RequestError } from "./http.js";

const providers = ["google", "github", "discord"];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const jwt = /^[\w-]+\.[\w-]+\.[\w-]+$/;

function keyRole(key) {
  if (!jwt.test(key)) return;
  try {
    const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).role;
  } catch {
    return;
  }
}

function accountSettings(env) {
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim() || "";
  if (!env.SUPABASE_URL || !publishableKey) return { enabled: false };
  if (env.DB) {
    return { enabled: false, message: "Sign-in is unavailable on this deployment because it uses the original shared D1 workspace." };
  }
  let url;
  try {
    url = new URL(env.SUPABASE_URL);
  } catch {
    return { enabled: false, message: "The account service URL is invalid." };
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const publicKey = /^sb_publishable_[\w-]+$/.test(publishableKey) || keyRole(publishableKey) === "anon";
  if ((!loopback || url.protocol !== "http:") && url.protocol !== "https:"
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash || !publicKey) {
    return { enabled: false, message: "Configure a Supabase project URL and a publishable key to enable accounts." };
  }
  const selected = (env.SUPABASE_OAUTH_PROVIDERS ?? "").split(",").map((name) => name.trim());
  const secret = env.SUPABASE_SECRET_KEY?.trim() || "";
  const configuredSecret = /^sb_secret_[\w-]+$/.test(secret) || keyRole(secret) === "service_role";
  return {
    enabled: true, url: url.origin, publishableKey, providers: providers.filter((name) => selected.includes(name)),
    canDelete: configuredSecret,
  };
}

export function accountConfig(env) {
  return json(accountSettings(env));
}

async function callAuth(endpoint, options) {
  try {
    return await fetch(endpoint, { ...options, redirect: "error", signal: AbortSignal.timeout(12000) });
  } catch {
    throw new RequestError(502, "The account service could not be reached. Try again.");
  }
}

export async function deleteAccount(request, env) {
  const settings = accountSettings(env);
  if (!settings.enabled || !settings.canDelete) throw new RequestError(503, "Account deletion is unavailable on this deployment.");
  const authorization = request.headers.get("Authorization") ?? "";
  const token = /^Bearer ([\w.-]+)$/i.exec(authorization)?.[1];
  if (!token || token.length > 8192 || !jwt.test(token)) {
    throw new RequestError(401, "Sign in again to delete your account.");
  }
  const confirmation = await readJson(request, 256);
  if (confirmation?.confirmation !== "DELETE") throw new RequestError(400, "Type DELETE to confirm account deletion.");

  const base = settings.url + "/auth/v1";
  const verified = await callAuth(base + "/user", {
    headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` },
  });
  if (verified.status === 429) throw new RequestError(429, "Too many account requests. Try again shortly.");
  if ([400, 401, 403, 404].includes(verified.status)) throw new RequestError(401, "Sign in again to delete your account.");
  if (!verified.ok) throw new RequestError(502, "The account service could not verify your session. Try again.");
  const user = await verified.json().catch(() => null);
  if (typeof user?.id !== "string" || !uuid.test(user.id)) throw new RequestError(502, "The account service returned an invalid user.");

  const secret = env.SUPABASE_SECRET_KEY.trim();
  const headers = { apikey: secret, "Content-Type": "application/json" };
  if (!secret.startsWith("sb_secret_")) headers.Authorization = `Bearer ${secret}`;
  const deleted = await callAuth(`${base}/admin/users/${user.id}`, {
    method: "DELETE", headers, body: JSON.stringify({ should_soft_delete: false }),
  });
  if (deleted.status === 429) throw new RequestError(429, "Too many account requests. Try again shortly.");
  if (!deleted.ok) throw new RequestError(502, "The account service could not delete your account. Try again.");
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
