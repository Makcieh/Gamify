import { demoEntries } from "./demo.js";
import { migrateWorkspace } from "./workspace-data.js";

export const browserWorkspaceKey = "gamify.entries.v1";

export function createBrowserWorkspace(storage = localStorage, locks = navigator.locks) {
  function read(demo = true) {
    const value = storage.getItem(browserWorkspaceKey);
    if (value === null) return demo ? migrateWorkspace(structuredClone(demoEntries)) : null;
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error("The saved workspace contains invalid JSON.");
    }
    return migrateWorkspace(parsed);
  }
  function transact(change) {
    const write = () => {
      const current = read();
      const next = { ...change(current), revision: current.revision + 1 };
      storage.setItem(browserWorkspaceKey, JSON.stringify(next));
      return next;
    };
    return locks ? locks.request(browserWorkspaceKey, write) : write();
  }
  return { read, transact, key: browserWorkspaceKey };
}
