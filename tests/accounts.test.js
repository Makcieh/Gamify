import assert from "node:assert/strict";
import test from "node:test";
import { readAuthCallback, safeAvatar, workspacePage } from "../public/account-flow.js";
import worker from "../worker/index.js";

const origin = "https://gamify.example";
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const fakeJwt = (payload) => "header." + Buffer.from(JSON.stringify(payload)).toString("base64url") + ".signature";
const env = {
  SUPABASE_URL: "https://example.supabase.co/",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
  SUPABASE_SECRET_KEY: "sb_secret_fixture",
  SUPABASE_OAUTH_PROVIDERS: "discord, google,other,google",
};

function request(path, { config = env, body, authentication, requestOrigin = origin } = {}) {
  const headers = { Origin: requestOrigin };
  if (authentication) headers.Authorization = `Bearer ${authentication}`;
  if (body) headers["Content-Type"] = "application/json";
  return worker.fetch(new Request(origin + path, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers }), config);
}

test("auth callbacks scrub credentials and preserve Gamify's hash workspace routes", () => {
  assert.equal(readAuthCallback(origin + "/?mal=connected#anime"), undefined);
  const pkce = readAuthCallback(origin + "/?code=fixture&sb_flow_id=flow&mal=connected#projects");
  assert.equal(pkce.code, "fixture");
  assert.equal(pkce.flowId, "flow");
  assert.equal(pkce.nextPage, "projects");
  assert.equal(pkce.cleanUrl, origin + "/?mal=connected#account");
  const reset = readAuthCallback(origin + "/?token_hash=fixture&type=recovery");
  assert.equal(reset.tokenHash, "fixture");
  assert.equal(reset.type, "recovery");
  const unsafe = readAuthCallback(origin + "/?token_hash=fixture&type=invite");
  assert.equal(unsafe.tokenHash, null);
  assert.equal(unsafe.cleanUrl, origin + "/#account");
  assert.equal(readAuthCallback(origin + "/#access_token=fixture&refresh_token=fixture").cleanUrl, origin + "/#account");
  assert.equal(workspacePage("#https://external.example/"), "dashboard");
  assert.equal(safeAvatar("javascript:alert(1)"), "");
});

test("public account configuration exposes the browser key and keeps the legacy owner ID private", async () => {
  const response = await request("/api/account/config");
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(await response.json(), {
    enabled: true, url: "https://example.supabase.co", publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    providers: ["google", "discord"], canDelete: true,
  });
  for (const config of [
    { ...env, SUPABASE_URL: "https://example.supabase.co/auth/v1" },
    { ...env, SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_SECRET_KEY },
    { ...env, SUPABASE_PUBLISHABLE_KEY: fakeJwt({ role: "service_role" }) },
  ]) {
    const data = await (await request("/api/account/config", { config })).json();
    assert.equal(data.enabled, false);
    assert.equal(data.publishableKey, undefined);
  }
  const legacy = await (await request("/api/account/config", { config: { ...env, DB: {}, GAMIFY_LEGACY_OWNER_ID: owner } })).json();
  assert.equal(legacy.legacyWorkspace, true);
  assert.doesNotMatch(JSON.stringify(legacy), new RegExp(owner));
  assert.equal((await (await request("/api/account/config", {
    config: { ...env, SUPABASE_PUBLISHABLE_KEY: fakeJwt({ role: "anon" }), SUPABASE_SECRET_KEY: "" },
  })).json()).canDelete, false);
});

test("account deletion requires confirmation and a verified session and can target only the verified owner", async (context) => {
  const token = fakeJwt({ sub: other });
  const calls = [];
  let verified = false;
  context.mock.method(globalThis, "fetch", async (endpoint, options) => {
    calls.push({ endpoint, options });
    if (endpoint.endsWith("/user")) return verified ? Response.json({ id: owner }) : new Response(null, { status: 401 });
    return new Response(null, { status: 204 });
  });
  const body = { confirmation: "DELETE", id: other };
  assert.equal((await request("/api/account/delete", { body })).status, 401);
  assert.equal((await request("/api/account/delete", { body, authentication: token, requestOrigin: "https://other.example" })).status, 403);
  assert.equal((await request("/api/account/delete", { body, authentication: token, config: {} })).status, 503);
  assert.equal(calls.length, 0);
  assert.equal((await request("/api/account/delete", { body, authentication: token })).status, 401);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY);
  assert.equal(calls[0].options.headers.Authorization, "Bearer " + token);

  verified = true;
  assert.equal((await request("/api/account/delete", { body: { confirmation: "delete" }, authentication: token })).status, 400);
  assert.equal((await request("/api/account/delete", { body, authentication: token })).status, 204);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].endpoint, `${env.SUPABASE_URL}auth/v1/admin/users/${owner}`);
  assert.equal(calls[3].options.headers.apikey, env.SUPABASE_SECRET_KEY);
  assert.equal(calls[3].options.redirect, "error");
  assert.deepEqual(JSON.parse(calls[3].options.body), { should_soft_delete: false });
});

test("Worker data APIs reject missing and rejected sessions before provider calls or storage access", async (context) => {
  const targets = [];
  context.mock.method(globalThis, "fetch", async (target, options) => {
    targets.push(String(target));
    assert.equal(options.redirect, "error");
    return new Response(null, { status: 401 });
  });
  const config = { ...env, DB: { prepare() { assert.fail("D1 must remain untouched"); } } };
  for (const [path, body] of [
    ["/api/entries"], ["/api/anime/search?q=one+piece"], ["/api/anime/catalog/21/episodes/1"],
    ["/api/steam", {}], ["/api/mal/callback?state=fixture&code=fixture"], ["/api/workspace/import", {}],
  ]) {
    assert.equal((await request(path, { config, body })).status, 401);
    assert.equal((await request(path, { config, body, authentication: "invalid" })).status, 401);
  }
  assert.deepEqual(targets, []);
  const rejected = await request("/api/steam", { config, body: {}, authentication: fakeJwt({ sub: owner }) });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.get("WWW-Authenticate"), "Bearer");
  assert.deepEqual(targets, [`${env.SUPABASE_URL}auth/v1/user`]);
});

test("catalog limits are scoped to the verified user and block upstream requests", async (context) => {
  const a = fakeJwt({ sub: other });
  const b = fakeJwt({ sub: owner });
  const keys = [];
  const upstream = [];
  const config = {
    ...env, STEAM_API_KEY: "test-steam-key", STEAM_ID: "76561198000000001", GAMIFY_LEGACY_OWNER_ID: owner,
    DB: { prepare() { assert.fail("D1 must remain untouched"); } },
    STEAM_LIMIT: { limit({ key }) { keys.push(["steam", key]); return { success: key === owner }; } },
    JIKAN_LIMIT: { limit({ key }) { keys.push(["anime", key]); return { success: key !== other }; } },
  };
  context.mock.method(globalThis, "fetch", async (target, options) => {
    if (String(target).endsWith("/auth/v1/user")) {
      return Response.json({ id: options.headers.Authorization === "Bearer " + a ? owner : other });
    }
    upstream.push(String(target));
    if (String(target).includes("steampowered.com")) return Response.json({ response: { game_count: 0 } });
    return Response.json({ data: [] });
  });

  const blocked = await request("/api/steam", { config, body: {}, authentication: b });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("Retry-After"), "60");
  assert.equal((await request("/api/anime/search?q=one+piece", { config, authentication: b })).status, 429);
  assert.equal((await request("/api/anime/catalog/21/episodes/1", { config, authentication: b })).status, 429);
  assert.equal((await request("/api/entries", { config, authentication: b })).status, 403);
  assert.equal(upstream.length, 0);

  assert.equal((await request("/api/steam", { config, body: {}, authentication: a })).status, 200);
  assert.equal((await request("/api/anime/search?q=one+piece", { config, authentication: a })).status, 200);
  assert.deepEqual(keys, [["steam", other], ["anime", other], ["anime", other], ["steam", owner], ["anime", owner]]);
  assert.equal((await request("/api/anime/search?q=one+piece", { config: { ...config, JIKAN_LIMIT: undefined }, authentication: a })).status, 503);
  assert.equal((await request("/api/anime/search?q=one%00piece", { config, authentication: a })).status, 400);
  assert.equal((await request("/api/steam", { config, body: { account: 1 }, authentication: a })).status, 400);
  assert.equal((await request("/api/steam", {
    config: { ...config, STEAM_LIMIT: config.JIKAN_LIMIT }, body: { account: "x".repeat(1100) }, authentication: a,
  })).status, 413);
  const absentDefault = { ...config, STEAM_LIMIT: { limit: () => ({ success: true }) } };
  assert.equal((await request("/api/steam", { config: absentDefault, body: {}, authentication: b })).status, 400);
  assert.equal(upstream.length, 2);
});

test("legacy MyAnimeList callback verifies its scoped session before handling the OAuth response", async (context) => {
  const token = fakeJwt({ sub: owner });
  const config = { ...env, DB: {}, GAMIFY_LEGACY_OWNER_ID: owner, MAL_CLIENT_ID: "fixture",
    MAL_REDIRECT_URI: origin + "/api/mal/callback" };
  let authCalls = 0;
  context.mock.method(globalThis, "fetch", async (target) => {
    assert.equal(String(target), `${env.SUPABASE_URL}auth/v1/user`);
    authCalls++;
    return Response.json({ id: owner });
  });
  const start = await request("/api/mal/connect", { config, body: {}, authentication: token });
  assert.equal(start.status, 200);
  const cookies = start.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.match(cookies[1], /Path=\/api\/mal\/callback; Max-Age=600; HttpOnly; SameSite=Lax; Secure/);
  const Cookie = cookies.map((value) => value.split(";")[0]).join("; ");
  const finish = await worker.fetch(new Request(origin + "/api/mal/callback?state=mismatch&code=fixture", {
    headers: { Cookie },
  }), config);
  assert.equal(finish.status, 303);
  assert.equal(finish.headers.get("Location"), "/?mal=failed#anime");
  assert.equal(finish.headers.getSetCookie().filter((value) => value.includes("Max-Age=0")).length, 2);
  assert.equal((await worker.fetch(new Request(origin + "/api/entries", { headers: { Cookie } }), config)).status, 401);
  assert.equal(authCalls, 2);
});
