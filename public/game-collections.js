export function isCollection(list) {
  return list?.kind === "collection" && list.category === "games" && Array.isArray(list.gameIds);
}

export function changeCollection(workspace, { id, previous, next }) {
  if (typeof id !== "string" || !/^[a-z0-9-]{1,64}$/.test(id)) throw new Error("Invalid collection ID.");
  const current = workspace.savedLists.find(list => list.id === id);
  if (current && !isCollection(current)) throw new Error("This ID belongs to another saved list.");
  if (current ? !previous || current.name !== previous.name || JSON.stringify(current.gameIds) !== JSON.stringify(previous.gameIds) : previous !== null) {
    throw new Error("This collection changed. Close and reopen it to see the latest version.");
  }
  if (next === null) return workspace.savedLists.filter(list => list.id !== id);
  const name = typeof next?.name === "string" ? next.name.trim() : "";
  if (!name || name.length > 80) throw new Error("Enter a collection name of up to 80 characters.");
  if (workspace.savedLists.some(list => isCollection(list) && list.id !== id && list.name.toLowerCase() === name.toLowerCase())) {
    throw new Error("A collection already uses that name.");
  }
  if (!Array.isArray(next.gameIds)) throw new Error("Select games from your library.");
  const games = new Set(workspace.entries.filter(entry => entry.category === "games").map(entry => entry.id));
  const list = { ...current, id, category: "games", kind: "collection", name, gameIds: [...new Set(next.gameIds.filter(key => games.has(key)))] };
  return current ? workspace.savedLists.map(item => item.id === id ? list : item) : [...workspace.savedLists, list];
}
