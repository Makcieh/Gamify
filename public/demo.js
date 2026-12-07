function upcomingDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return new Intl.DateTimeFormat("sv-SE").format(date);
}

export const demoEntries = [
  { id: "astral-divide", category: "games", title: "Astral Divide", platform: "PC", status: "playing", hours: 12.5, notes: "Explore the fractured frontier.", art: "astral" },
  { id: "ember-and-echo", category: "games", title: "Ember & Echo", platform: "PlayStation 5", status: "backlog", hours: 0, notes: "", art: "ember" },
  { id: "neon-runner", category: "games", title: "Neon Runner", platform: "PC", status: "completed", hours: 18, notes: "", art: "neon" },
  { id: "skybound-chronicles", category: "anime", title: "Skybound Chronicles", status: "watching", watched: 7, total: 12, notes: "", art: "skybound" },
  { id: "midnight-station", category: "anime", title: "Midnight Station", status: "watching", watched: 3, total: 10, notes: "", art: "midnight" },
  { id: "portfolio-redesign", category: "projects", title: "Portfolio redesign", status: "in_progress", dueDate: upcomingDate(7), progress: 65, nextAction: "Finish the project pages", notes: "" },
  { id: "javascript-mini-app", category: "projects", title: "JavaScript mini app", status: "planned", dueDate: upcomingDate(14), progress: 20, nextAction: "Sketch the first screen", notes: "" },
];
