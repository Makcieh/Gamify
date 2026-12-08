export const ownerId = "11111111-1111-4111-8111-111111111111";
export const signedHeaders = { Authorization: "Bearer fixture.owner.token" };
export const authEnv = {
  SUPABASE_URL: "https://auth.gamify.example",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
  GAMIFY_LEGACY_OWNER_ID: ownerId,
  STEAM_LIMIT: { limit: async () => ({ success: true }) },
  JIKAN_LIMIT: { limit: async () => ({ success: true }) },
};

export function mockWorkerAuth(context, providerFetch = async () => new Response(null, { status: 404 })) {
  context.mock.method(globalThis, "fetch", async (target, options) => {
    if (String(target) !== authEnv.SUPABASE_URL + "/auth/v1/user") return providerFetch(target, options);
    if (options.headers.Authorization !== signedHeaders.Authorization) return new Response(null, { status: 401 });
    return Response.json({ id: ownerId });
  });
}
