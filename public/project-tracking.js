export const projectStatuses = { in_progress: "In progress", planned: "Planned", blocked: "Blocked", completed: "Completed" };
export const projectPriorities = { low: "Low", medium: "Medium", high: "High" };
export const projectLinkTypes = { repo: "Repository", live: "Live site", design: "Design file", docs: "Documentation" };
export const projectTaskLimit = 80;
export const projectActivityLimit = 50;
export const staleProjectDays = 14;
export const projectDefaults = {
  tasks: [], manualProgress: true, priority: "medium", links: {}, blocker: "", archived: false, activity: [],
};

export function projectProgress(entry) {
  if (entry.manualProgress === false) {
    const tasks = entry.tasks ?? [];
    return tasks.length ? Math.round(tasks.filter(({ done }) => done).length * 100 / tasks.length) : 0;
  }
  return Number.isInteger(entry.progress) && entry.progress >= 0 && entry.progress <= 100 ? entry.progress : null;
}

export function projectLink(value) {
  if (typeof value !== "string" || value.length > 2000 || !/^https?:\/\//i.test(value)) return;
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return value;
  } catch {
    return;
  }
}

export function isStaleProject(entry, now) {
  if (entry.status !== "in_progress" || entry.archived) return false;
  const updated = Date.parse(entry.updatedAt ?? entry.createdAt);
  return Number.isFinite(updated) && now.getTime() - updated >= staleProjectDays * 86400000;
}

export function sameProjectVersion(entry, expected) {
  return expected === undefined || (entry.updatedAt ?? null) === expected;
}

export function recordProjectChange(previous, project, now, message) {
  const activity = previous?.activity ?? [];
  const messages = message ? [message] : [];
  if (!previous) messages.push("Project created");
  if (previous?.status !== undefined && previous.status !== project.status) {
    messages.push(`Status changed to ${projectStatuses[project.status]}`);
  }
  const progress = projectProgress(project);
  if (previous && projectProgress(previous) !== progress) {
    const from = projectProgress(previous);
    messages.push(`Progress ${from === null ? "unknown" : `${from}%`} → ${progress}%`);
  }
  if (previous && JSON.stringify(previous.tasks ?? []) !== JSON.stringify(project.tasks)) messages.push("Checklist updated");
  if (previous && !messages.length && Object.entries(project).some(([key, value]) =>
    !["createdAt", "updatedAt", "completedAt", "activity"].includes(key)
    && JSON.stringify(value) !== JSON.stringify(previous[key] ?? projectDefaults[key]))) {
    messages.push("Project details updated");
  }
  if (!messages.length) return previous;
  const previousTime = Date.parse(previous?.updatedAt);
  const at = new Date(Math.max(now.getTime(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString();
  const next = { ...project, activity: [...messages.map((text) => ({ at, text })), ...activity].slice(0, projectActivityLimit), updatedAt: at };
  if (!previous) next.createdAt = at;
  if (project.status === "completed" && previous?.status !== "completed") next.completedAt = at;
  if (project.status !== "completed") delete next.completedAt;
  return next;
}

export function projectBlocker(project) {
  return project.status === "blocked" && !project.blocker?.trim() ? "Explain what’s blocking this project." : "";
}

export function projectAction(previous, action, now) {
  switch (action.type) {
    case "move": {
      if (previous.archived) throw new Error("Restore this project before moving it.");
      if (!Object.hasOwn(projectStatuses, action.status)) throw new Error("Choose a project status.");
      if (previous.status !== action.from) throw new Error("This project already moved. Refresh the board and try again.");
      if (previous.status === action.status) return previous;
      const blocker = typeof action.blocker === "string" ? action.blocker.trim() : "";
      if (blocker.length > 300) throw new Error("Keep the blocker note to 300 characters.");
      const next = { ...previous, status: action.status, blocker: action.status === "blocked" ? blocker : previous.blocker };
      const error = projectBlocker(next);
      if (error) throw new Error(error);
      return recordProjectChange(previous, next, now);
    }
    case "archive":
      if (previous.status !== "completed") throw new Error("Complete this project before archiving it.");
      return previous.archived ? previous : recordProjectChange(previous, { ...previous, archived: true }, now, "Project archived");
    case "restore":
      return previous.archived ? recordProjectChange(previous, { ...previous, archived: false }, now, "Project restored") : previous;
    case "duplicate": {
      const { id, createdAt, updatedAt, completedAt, activity, ...data } = previous;
      const copy = {
        ...projectDefaults, ...data, title: previous.title.slice(0, 93).trimEnd() + " (copy)", status: "planned",
        archived: false, blocker: "", progress: 0, tasks: (previous.tasks ?? []).map((task) => ({ ...task, done: false })),
      };
      return recordProjectChange(null, copy, now, "Copied from an existing project");
    }
    default:
      throw new Error("Choose a project action.");
  }
}
