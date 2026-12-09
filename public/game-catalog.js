const api = "https://www.wikidata.org/w/api.php?";
const imageParams = { piprop: "thumbnail|name", pithumbsize: "640", pilicense: "free", pilimit: "50" };
// The stable Wikidata ID travels with the entry. Thumbnail URLs can change independently.
const pictures = new Map();

function picture(page) {
  const src = page?.thumbnail?.source;
  if (typeof src !== "string" || !/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//.test(src)) return null;
  return { src, credit: page.pageimage ? "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(page.pageimage) : "" };
}

async function lookupPictures(ids) {
  const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*",
    titles: ids.map(id => "Q" + id).join("|"), prop: "pageimages", ...imageParams });
  const response = await fetch(api + params, { credentials: "omit", signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("Artwork lookup failed.");
  const data = await response.json();
  if (!Array.isArray(data.query?.pages)) throw new Error("Artwork is unavailable.");
  return new Map(data.query.pages.map(page => [page.title.slice(1), picture(page)]));
}

export function loadGameArtwork(root) {
  const images = [...root.querySelectorAll("img[data-wikidata-art]")];
  const missing = [...new Set(images.map(img => img.dataset.wikidataArt))]
    .filter(id => /^[1-9]\d{0,15}$/.test(id) && !pictures.has(id));
  for (let i = 0; i < missing.length; i += 50) {
    const ids = missing.slice(i, i + 50);
    const batch = lookupPictures(ids);
    for (const id of ids) {
      const pending = batch.then(found => found.get(id)).catch(() => {
        if (pictures.get(id) === pending) pictures.delete(id);
        return null;
      });
      pictures.set(id, pending);
    }
  }
  for (const img of images) {
    Promise.resolve(pictures.get(img.dataset.wikidataArt)).then(art => {
      if (!art || !img.isConnected) return;
      img.src = art.src;
      img.hidden = false;
      const credit = img.parentElement.querySelector("[data-art-credit]");
      if (credit && art.credit) {
        credit.href = art.credit;
        credit.hidden = false;
      }
    });
  }
}

export async function searchGames(query, fetcher = fetch) {
  const words = query.match(/[\p{L}\p{N}]+/gu)?.join(" ") || "";
  if (words.length < 2 || query.length > 100) throw new Error("Enter a game title between 2 and 100 characters.");
  const params = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", origin: "*", uselang: "en",
    generator: "search", gsrnamespace: "0", gsrlimit: "20", prop: "entityterms|pageimages", ...imageParams,
    gsrsearch: words + " haswbstatement:P31=Q7889",
  });
  let data;
  try {
    const response = await fetcher(api + params, {
      signal: AbortSignal.timeout(15000), credentials: "omit",
    });
    if (!response.ok) throw new Error();
    data = await response.json();
    if (data.error || (!data.query && !("batchcomplete" in data))) throw new Error();
  } catch {
    throw new Error("The game catalog is unavailable. Try again or enter the game manually.");
  }
  return (data.query?.pages || []).sort((a, b) => a.index - b.index).flatMap(page => {
    const title = page.entityterms?.label?.[0];
    if (!/^Q[1-9]\d{0,15}$/.test(page.title) || !title) return [];
    pictures.set(page.title.slice(1), picture(page));
    return [{ category: "games", title: title.slice(0, 100), platform: "", hours: 0, status: "backlog",
      external: { source: "wikidata", id: page.title.slice(1) }, description: page.entityterms?.description?.[0] || "" }];
  });
}
