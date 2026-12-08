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

test("public account configuration exposes only the browser key and disables accounts on legacy D1", async () => {
  const response = await request("/api/account/config");
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(await response.json(), {
    enabled: true, url: "https://example.supabase.co", publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    providers: ["google", "discord"], canDelete: true,
  });
  for (const config of [
    { ...env, DB: {} }, { ...env, SUPABASE_URL: "https://example.supabase.co/auth/v1" },
    { ...env, SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_SECRET_KEY },
    { ...env, SUPABASE_PUBLISHABLE_KEY: fakeJwt({ role: "service_role" }) },
  ]) {
    const data = await (await request("/api/account/config", { config })).json();
    assert.equal(data.enabled, false);
    assert.equal(data.publishableKey, undefined);
  }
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
  assert.equal((await request("/api/account/delete", { body: { confirmation: "delete" }, authentication: token })).status, 400);
  assert.equal((await request("/api/account/delete", { body, authentication: token, requestOrigin: "https://other.example" })).status, 403);
  assert.equal((await request("/api/account/delete", { body, authentication: token, config: { ...env, DB: {} } })).status, 503);
  assert.equal(calls.length, 0);
  assert.equal((await request("/api/account/delete", { body, authentication: token })).status, 401);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY);
  assert.equal(calls[0].options.headers.Authorization, "Bearer " + token);

  verified = true;
  assert.equal((await request("/api/account/delete", { body, authentication: token })).status, 204);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].endpoint, `${env.SUPABASE_URL}auth/v1/admin/users/${owner}`);
  assert.equal(calls[2].options.headers.apikey, env.SUPABASE_SECRET_KEY);
  assert.equal(calls[2].options.redirect, "error");
  assert.deepEqual(JSON.parse(calls[2].options.body), { should_soft_delete: false });
});
