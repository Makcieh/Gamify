import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import worker from "../worker/index.js";
import { readFileSync } from "node:fs";

try {
  process.loadEnvFile?.(".dev.vars");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const root = new URL("../public/", import.meta.url);
// The standalone preview uses the same quotas as Wrangler without a Cloudflare binding.
const { ratelimits } = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const env = { ...process.env };
for (const { name, simple } of ratelimits) {
  const counts = new Map();
  let window;
  env[name] = { limit({ key }) {
    const currentWindow = Math.floor(Date.now() / (simple.period * 1000));
    if (window !== currentWindow) {
      window = currentWindow;
      counts.clear();
    }
    const count = counts.get(key) ?? 0;
    if (count >= simple.limit) return { success: false };
    counts.set(key, count + 1);
    return { success: true };
  } };
}
const mime = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  woff2: "font/woff2",
};

const server = createServer(async (request, response) => {
  const port = server.address().port;
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host)) {
    response.writeHead(400).end("Unknown preview host");
    return;
  }
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const path = url.pathname;
  if (path.startsWith("/api/")) {
    try {
      const options = { method: request.method, headers: request.headers };
      if (request.method !== "GET" && request.method !== "HEAD") {
        options.body = Readable.toWeb(request);
        options.duplex = "half";
      }
      const result = await worker.fetch(new Request(url, options), env);
      const headers = Object.fromEntries(result.headers);
      if (headers["set-cookie"]) headers["set-cookie"] = result.headers.getSetCookie();
      response.writeHead(result.status, headers);
      response.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      response.writeHead(500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "The local preview could not complete this request." }));
    }
    return;
  }

  const file = new URL(`.${path === "/" ? "/index.html" : path}`, root);
  if (!file.href.startsWith(root.href)) {
    response.writeHead(404).end("Not found");
    return;
  }

  try {
    const body = await readFile(file);
    const extension = file.pathname.split(".").at(-1);
    response.writeHead(200, { "Content-Type": mime[extension] || "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404).end("Not found");
  }
});

const port = Number(process.env.PORT || 4173);
server.listen(port, "127.0.0.1", () => {
  console.log(`Gamify is running at http://127.0.0.1:${server.address().port}/`);
});
