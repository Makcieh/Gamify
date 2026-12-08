import { json, readJson, RequestError } from "./http.js";

const callbackPath = "/api/mal/callback";
const flowLifetime = 600;
const sessionLifetime = 30 * 86400;
const random = () => crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
const seconds = () => Math.floor(Date.now() / 1000);
const cookieName = (url, type) => `${url.protocol === "https:" ? "__Host-" : ""}gamify-mal-${type}`;

function cookie(request, name) {
  return (request.headers.get("Cookie") || "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

const callbackCookieName = (url) => `${url.protocol === "https:" ? "__Secure-" : ""}gamify-mal-callback`;

export function malCallbackToken(request, url) {
  if (request.method === "GET" && url.pathname === callbackPath) return cookie(request, callbackCookieName(url));
}

function setCallbackCookie(headers, url, token, maxAge) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  headers.append("Set-Cookie", `${callbackCookieName(url)}=${token}; Path=${callbackPath}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`);
}

function setCookie(headers, url, type, value, maxAge) {
  const name = cookieName(url, type);
  const secure = url.protocol === "https:" ? "; Secure" : "";
  headers.append("Set-Cookie", `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`);
}

function ready(env, url) {
  const supportedOrigin = url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname);
  return Boolean(supportedOrigin && env.DB && env.MAL_CLIENT_ID && env.MAL_REDIRECT_URI === url.origin + callbackPath);
}

async function hashSession(raw) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sessionId(request, url) {
  const raw = cookie(request, cookieName(url, "session"));
  if (/^[a-f0-9]{64}$/.test(raw || "")) return hashSession(raw);
}

async function lookupSession(request, url, env) {
  const id = await sessionId(request, url);
  if (!id) return;
  return env.DB.prepare("SELECT * FROM mal_sessions WHERE id = ? AND session_expires > ?").bind(id, seconds()).first();
}

async function malFetch(url, options = {}) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(10000), redirect: "error" });
  } catch {
    throw new RequestError(502, "MyAnimeList could not be reached. Try again shortly.");
  }
}

async function tokens(env, fields, previousRefresh) {
  const body = new URLSearchParams({ client_id: env.MAL_CLIENT_ID, ...fields });
  if (env.MAL_CLIENT_SECRET) body.set("client_secret", env.MAL_CLIENT_SECRET);
  const response = await malFetch("https://myanimelist.net/v1/oauth2/token", { method: "POST", body });
  if (!response.ok) {
    if ([400, 401].includes(response.status)) throw new RequestError(401, "Reconnect MyAnimeList to continue.");
    throw new RequestError(502, "MyAnimeList could not authorize this request.");
  }
  const data = await response.json();
  const refresh = data.refresh_token || previousRefresh;
  if (!data.access_token || !refresh || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
    throw new RequestError(502, "MyAnimeList returned an incomplete session.");
  }
  return { access: data.access_token, refresh, expires: seconds() + data.expires_in };
}

function startConnect(url, env, token) {
  if (token.length > 3800) throw new RequestError(400, "This Gamify session is too large to connect MyAnimeList.");
  const state = random();
  const verifier = random();
  const authorize = new URL("https://myanimelist.net/v1/oauth2/authorize");
  authorize.search = new URLSearchParams({
    response_type: "code", client_id: env.MAL_CLIENT_ID, redirect_uri: env.MAL_REDIRECT_URI,
    state, code_challenge: verifier, code_challenge_method: "plain",
  });
  const response = json({ authorizationUrl: authorize.href });
  setCookie(response.headers, url, "flow", `${state}.${verifier}`, flowLifetime);
  // The OAuth provider returns via top-level navigation without a bearer header.
  setCallbackCookie(response.headers, url, token, flowLifetime);
  return response;
}

async function finishConnect(request, url, env) {
  const response = (result) => {
    const headers = new Headers({
      Location: `/?mal=${result}#anime`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    });
    setCookie(headers, url, "flow", "", 0);
    setCallbackCookie(headers, url, "", 0);
    return new Response(null, { status: 303, headers });
  };
  const [state, verifier] = (cookie(request, cookieName(url, "flow")) || "").split(".");
  const code = url.searchParams.get("code");
  if (!ready(env, url) || !code || code.length > 2048 || /\p{Cc}/u.test(code)
    || !/^[a-f0-9]{64}$/.test(state || "") || !/^[a-f0-9]{64}$/.test(verifier || "")
    || state !== url.searchParams.get("state")) return response("failed");
  try {
    const session = await tokens(env, {
      grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: env.MAL_REDIRECT_URI,
    });
    const account = await malFetch("https://api.myanimelist.net/v2/users/@me", {
      headers: { Authorization: `Bearer ${session.access}` },
    });
    if (!account.ok) return response("failed");
    const { name } = await account.json();
    if (typeof name !== "string" || !name.trim()) return response("failed");

    const raw = random();
    const result = response("connected");
    setCookie(result.headers, url, "session", raw, sessionLifetime);
    const id = await hashSession(raw);
    const old = await sessionId(request, url);
    const timestamp = seconds();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM mal_sessions WHERE session_expires <= ? OR id = ?").bind(timestamp, old || ""),
      env.DB.prepare("INSERT INTO mal_sessions VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, name, session.access, session.refresh, session.expires, timestamp + sessionLifetime),
    ]);
    return result;
  } catch {
    return response("failed");
  }
}

async function accessToken(env, session) {
  if (session.token_expires > seconds() + 30) return session.access_token;
  const update = await tokens(env, { grant_type: "refresh_token", refresh_token: session.refresh_token }, session.refresh_token);
  const row = await env.DB.prepare(
    "UPDATE mal_sessions SET access_token = ?, refresh_token = ?, token_expires = ? WHERE id = ? AND refresh_token = ? RETURNING access_token",
  ).bind(update.access, update.refresh, update.expires, session.id, session.refresh_token).first();
  if (row) return row.access_token;
  const latest = await env.DB.prepare("SELECT access_token FROM mal_sessions WHERE id = ?").bind(session.id).first();
  if (!latest) throw new RequestError(401, "Reconnect MyAnimeList to continue.");
  return latest.access_token;
}

async function sendEntry(request, env, session) {
  const { id } = await readJson(request) || {};
  if (typeof id !== "string" || !/^mal-\d{1,10}$/.test(id)) throw new RequestError(400, "Select an anime from the catalog first.");
  const row = await env.DB.prepare("SELECT data FROM entries WHERE id = ?").bind(id).first();
  if (!row) throw new RequestError(404, "Save this anime to Gamify before sending it.");
  const entry = JSON.parse(row.data);
  const statuses = { planned: "plan_to_watch", watching: "watching", paused: "on_hold", completed: "completed", rewatching: "completed" };
  if (!Object.hasOwn(statuses, entry.status)) throw new RequestError(422, "This anime has an unsupported status.");
  const access = await accessToken(env, session);
  const body = new URLSearchParams({ status: statuses[entry.status], num_watched_episodes: String(entry.watched) });
  if (entry.status === "rewatching") body.set("is_rewatching", "true");
  const response = await malFetch(`https://api.myanimelist.net/v2/anime/${id.slice(4)}/my_list_status`, {
    method: "PATCH", headers: { Authorization: `Bearer ${access}` },
    body,
  });
  if (response.status === 401) throw new RequestError(401, "Reconnect MyAnimeList to continue.");
  if (!response.ok) throw new RequestError(502, "MyAnimeList could not save this anime. Check your episode count and try again.");
  return json({ synced: true });
}

export async function malRoute(request, url, env, token) {
  const route = url.pathname;
  const method = request.method;
  if (route === callbackPath && method === "GET") return finishConnect(request, url, env);
  const configured = ready(env, url);
  if (route === "/api/mal" && method === "GET") {
    const session = configured ? await lookupSession(request, url, env) : null;
    return json({ configured, account: session?.account_name || null });
  }
  if (!configured) throw new RequestError(503, "Configure MyAnimeList on the Cloudflare Worker with D1 first.");
  if (route === "/api/mal/connect" && method === "POST") return startConnect(url, env, token);
  if (route === "/api/mal" && method === "DELETE") {
    const id = await sessionId(request, url);
    if (id) await env.DB.prepare("DELETE FROM mal_sessions WHERE id = ?").bind(id).run();
    const response = json({ configured, account: null });
    setCookie(response.headers, url, "session", "", 0);
    return response;
  }
  if (route === "/api/mal/send" && method === "POST") {
    const session = await lookupSession(request, url, env);
    if (!session) throw new RequestError(401, "Connect MyAnimeList from the Anime Watchlist first.");
    return sendEntry(request, env, session);
  }
  throw new RequestError(404, "This MyAnimeList endpoint does not exist.");
}
