import { decodeCloudWorkspace, encodeChanges, overlayWorkspace, workspaceChanges } from "./cloud-workspace.js";

const empty = () => ({ server: null, pending: [], retained: [], localDecision: null });
const retryLimit = 60000;
const workspaceKey = (project, account) => `gamify.cloud.v1:${project}:${account}`;

function rpcError(error, status) {
  const unavailable = !status || status === 408 || status === 429 || (status >= 500 && !error.code?.match(/^[0-9A-Z]{5}$/)) || status === 502 || status === 503 || status === 504;
  const conflict = ["40001", "23505"].includes(error.code);
  const migration = error.code === "PGRST202" || (error.code === "22023" && /migration and a profile/.test(error.message || ""));
  const failure = new Error(conflict ? "The cloud workspace changed. Your edit was kept for review."
    : migration ? "Apply the current Supabase workspace migrations to enable sync."
      : unavailable ? "The cloud workspace couldn’t be reached. Pending edits will retry."
        : status === 401 || error.code === "42501" ? "Your session couldn’t be verified. Sign in again to continue syncing."
          : "Supabase rejected the workspace change. Your edit was kept for review.");
  failure.status = conflict ? 409 : status;
  failure.retryable = !conflict && !migration && (unavailable || status === 401 || error.code === "42501");
  return failure;
}

export function createCloudWorkspace({
  client, account, project, storage = localStorage, locks = navigator.locks,
  online = () => navigator.onLine, uuid = () => crypto.randomUUID(), onChange, onIssue,
}) {
  const key = workspaceKey(project, account);
  let state = empty();
  let running;
  let stopped = false;
  let problem = "";
  let delay = 1500;
  let retryTimer;

  function load() {
    const raw = storage.getItem(key);
    if (raw === null) return empty();
    try {
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.pending) && Array.isArray(saved.retained)) return saved;
    } catch {
      // The original storage is kept for recovery.
    }
    throw new Error("The stored sync queue could not be opened. Existing device data was kept.");
  }

  function read() {
    if (!state.server) return null;
    const visible = state.pending.reduce((workspace, operation) => overlayWorkspace(workspace, operation.changes), state.server.workspace);
    return { ...visible, pendingSync: state.pending.map(({ id }) => id).join(",") };
  }

  function publish() {
    if (stopped) return;
    const offline = !online();
    onChange?.(read(), {
      label: offline ? "Offline" : problem || state.retained.length ? "Error" : running || !state.server || state.pending.length ? "Syncing" : "Synced",
      pending: state.pending.length, retained: state.retained, error: problem, decision: state.localDecision,
      importQueued: state.pending.some(({ kind }) => kind === "local-import"),
    });
  }

  function exclusive(suffix, callback) {
    return locks ? locks.request(`${key}:${suffix}`, callback) : Promise.resolve().then(callback);
  }

  function write(change) {
    return exclusive("storage", () => {
      if (stopped) throw new Error("The account workspace changed. Open the current workspace to continue.");
      const next = change(load());
      storage.setItem(key, JSON.stringify(next));
      state = next;
      publish();
      return next;
    });
  }

  async function rpc(name, args) {
    let response;
    try {
      const request = client.rpc(name, { account_id: account, ...args });
      response = await request.abortSignal(AbortSignal.timeout(12000));
    } catch {
      throw rpcError({}, 0);
    }
    if (response.error) throw rpcError(response.error, response.status);
    return decodeCloudWorkspace(response.data);
  }

  async function refresh() {
    const server = await rpc("gamify_read_workspace", {});
    if (!stopped) await write((latest) => ({ ...latest, server }));
  }

  async function send(head) {
    let request = head.request;
    if (!request) {
      request = {
        operation_id: head.id, changes: encodeChanges(state.server, head.changes, uuid),
        expected_revision: head.expectedRevision ?? null,
      };
      // Persist the exact request before sending it. The server receipt makes retries idempotent.
      await write((latest) => ({
        ...latest, pending: latest.pending.map((operation) => operation.id === head.id ? { ...operation, request } : operation),
      }));
    }
    if (stopped) return;
    const server = await rpc("gamify_apply_workspace", request);
    if (!stopped) await write((latest) => ({
      ...latest, server, pending: latest.pending.filter(({ id }) => id !== head.id),
      localDecision: head.kind === "local-import" ? "merged" : latest.localDecision,
    }));
  }

  async function flush(refreshOnly) {
    state = load();
    if (!state.server || (refreshOnly && !state.pending.length)) await refresh();
    while (!stopped && online()) {
      state = load();
      const head = state.pending[0];
      if (!head) break;
      try {
        await send(head);
      } catch (error) {
        if (stopped || error.retryable) throw error;
        // Fetch the current rows before rolling back an optimistic change.
        let server;
        try {
          server = await rpc("gamify_read_workspace", {});
        } catch {
          // The known server snapshot can still be used to roll back.
        }
        if (stopped) return;
        await write((latest) => ({
          ...latest, server: server ?? latest.server, pending: latest.pending.filter(({ id }) => id !== head.id),
          retained: [...latest.retained, { ...head, message: error.message, conflict: error.status === 409 }],
        }));
        onIssue?.(error.message + " The optimistic change was rolled back.");
      }
    }
  }

  function sync(refreshSnapshot = false) {
    if (stopped) return Promise.resolve();
    if (running) return running;
    clearTimeout(retryTimer);
    if (!online()) {
      publish();
      return Promise.resolve();
    }
    problem = "";
    running = exclusive("network", () => !stopped && flush(refreshSnapshot)).then(() => {
      delay = 1500;
    }).catch((error) => {
      if (stopped) return;
      problem = error.message;
      if (error.retryable && online()) {
        retryTimer = setTimeout(() => { void sync(true); }, delay);
        delay = Math.min(delay * 2, retryLimit);
      }
    }).finally(() => {
      running = undefined;
      publish();
      if (!stopped && !problem && online() && state.pending.length) queueMicrotask(() => { void sync(); });
    });
    publish();
    return running;
  }

  function begin() {
    try {
      state = load();
      publish();
      void sync(true);
    } catch (error) {
      problem = error.message;
      publish();
    }
  }

  async function transact(change, { kind = "edit", wait = false } = {}) {
    let id;
    await write((latest) => {
      state = latest;
      const current = read();
      if (!current) throw new Error("Connect to Supabase to load this account’s workspace first.");
      if (kind === "replace" && latest.pending.length) throw new Error("Let pending edits sync before replacing the workspace.");
      if (kind === "local-import" && latest.pending.some((operation) => operation.kind === kind)) return latest;
      if (kind === "local-import" && latest.pending.length) throw new Error("Let pending edits sync before importing this device’s workspace.");
      const next = change(current);
      const changes = workspaceChanges(current, next);
      if (!changes.length) return kind === "local-import" ? { ...latest, localDecision: "merged" } : latest;
      id = uuid();
      const expectedRevision = kind === "replace" ? current.revision : undefined;
      return { ...latest, pending: [...latest.pending, { id, changes, kind, expectedRevision }] };
    });
    if (id) {
      const syncResult = sync();
      if (wait) {
        await syncResult;
        const rejected = state.retained.find((item) => item.id === id);
        if (rejected) {
          const error = new Error(rejected.message);
          if (rejected.conflict) error.status = 409;
          throw error;
        }
      }
    }
    return read();
  }

  async function reapply(id) {
    if (!online()) throw new Error("Reconnect to review or reapply retained edits.");
    await sync(true);
    if (problem) throw new Error(problem);
    await write((latest) => {
      state = latest;
      const retained = latest.retained.find((operation) => operation.id === id);
      if (!retained || !latest.server) return latest;
      if (retained.kind === "replace") throw new Error("Open the backup again to review a workspace replacement.");
      const current = read();
      const changes = retained.changes.flatMap((change) => {
        const key = (change.after ?? change.before).id;
        const before = current[change.bucket].find((record) => record.id === key) ?? null;
        return before || change.after ? [{ ...change, before }] : [];
      });
      return { ...latest, pending: changes.length ? [...latest.pending, { id: uuid(), changes, kind: retained.kind }] : latest.pending,
        retained: latest.retained.filter((operation) => operation.id !== id) };
    });
    void sync();
  }

  async function exportData() {
    // Take the cloud snapshot and queue under the same sync lock to avoid omitting an edit
    // that finishes uploading during the export.
    return exclusive("network", () => exclusive("storage", async () => {
      const { workspace } = await rpc("gamify_read_workspace", {});
      const { pending, retained } = load();
      return {
        workspace,
        pendingEdits: pending.map(({ kind, changes }) => ({ kind, changes })),
        retainedEdits: retained.map(({ kind, changes, message }) => ({ kind, changes, message })),
      };
    }));
  }

  return {
    key, begin, read, transact, sync, reapply, exportData,
    skipImport: () => write((latest) => ({ ...latest, localDecision: "skipped" })),
    updateFromStorage() {
      try {
        state = load();
        publish();
      } catch (error) {
        problem = error.message;
        publish();
      }
    },
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
    },
  };
}

export async function removeCloudWorkspace(project, account, storage = localStorage, locks = navigator.locks) {
  const key = workspaceKey(project, account);
  const remove = () => {
    storage.removeItem(key + ":list-options");
    storage.removeItem(key);
  };
  if (locks) await locks.request(key + ":network", () => locks.request(key + ":storage", remove));
  else remove();
}
