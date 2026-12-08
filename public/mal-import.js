import { validateEntry } from "./entries.js";

const maxSize = 10_000_000;
const statuses = new Map([
  ["watching", "watching"], ["plan to watch", "planned"], ["on-hold", "paused"], ["completed", "completed"], ["dropped", "paused"],
]);

function integer(text) {
  return /^\d+$/.test(text ?? "") ? Number(text) : NaN;
}

export async function readMalExport(file) {
  if (file.size > maxSize) throw new Error("Choose a MyAnimeList export smaller than 10 MB.");
  const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  let xml;
  if (signature[0] === 31 && signature[1] === 139) {
    const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const decoder = new TextDecoder();
    let size = 0;
    xml = "";
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        throw new Error("This MyAnimeList export could not be decompressed.");
      });
      if (done) break;
      size += value.byteLength;
      if (size > maxSize) {
        await reader.cancel();
        throw new Error("The extracted MyAnimeList export exceeds 10 MB.");
      }
      xml += decoder.decode(value, { stream: true });
    }
    xml += decoder.decode();
  } else {
    xml = await file.text();
  }
  if (/<!DOCTYPE/i.test(xml)) throw new Error("Choose a valid MyAnimeList anime list export.");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const root = doc.documentElement;
  if (doc.doctype || root?.tagName !== "myanimelist" || doc.querySelector("parsererror") || root.querySelector("manga")) {
    throw new Error("Choose a valid MyAnimeList anime list export.");
  }
  return [...root.children].filter(({ tagName }) => tagName === "anime").map((node) => {
    const read = (name) => node.querySelector(name)?.textContent.trim();
    const total = integer(read("series_episodes"));
    const score = integer(read("my_score"));
    return {
      id: read("series_animedb_id"),
      title: read("series_title")?.slice(0, 100),
      watched: integer(read("my_watched_episodes")),
      total: total > 0 ? total : null,
      rating: score === 0 ? null : score,
      status: statuses.get(read("my_status")?.toLowerCase()) || "planned",
    };
  });
}

function canonicalId(id) {
  if (typeof id !== "string" || !/^\d{1,10}$/.test(id) || Number(id) <= 0) return;
  return String(Number(id));
}

export function prepareMalImport(records, entries) {
  if (!Array.isArray(records)) throw new Error("Choose a MyAnimeList anime list export.");
  const saved = new Map(entries.filter((entry) => entry.category === "anime" && entry.external?.source === "mal")
    .map((entry) => [canonicalId(entry.external.id), entry]));
  const seen = new Set();
  const added = [];
  const updated = [];
  let unchanged = 0;
  let conflicts = 0;
  for (const [index, record] of records.entries()) {
    const id = canonicalId(record?.id);
    const { title, watched, total, rating, status } = record ?? {};
    if (!id || seen.has(id)) throw new Error(`MyAnimeList entry ${index + 1} has an invalid or duplicate catalog ID.`);
    seen.add(id);
    const { entry, error } = validateEntry({
      category: "anime", title, status, watched, total: total !== null && total < watched ? null : total, rating,
      external: { source: "mal", id },
    });
    if (error) throw new Error(`MyAnimeList entry ${index + 1}: ${error}`);
    const previous = saved.get(id);
    if (!previous) {
      added.push({ ...entry, id: `mal-${id}` });
      continue;
    }
    const compatible = previous.total == null || watched <= previous.total;
    if (!compatible) conflicts++;
    const next = { ...previous, watched: compatible ? watched : previous.watched, rating: rating ?? previous.rating ?? null };
    if (next.watched !== previous.watched || next.rating !== (previous.rating ?? null)) updated.push(next);
    else unchanged++;
  }
  return { added, updated, unchanged, conflicts };
}

export function applyMalImport(entries, { added, updated }) {
  const changes = new Map(updated.map((entry) => [entry.id, entry]));
  return [...added, ...entries.map((entry) => changes.get(entry.id) ?? entry)];
}
