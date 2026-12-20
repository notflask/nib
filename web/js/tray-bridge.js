// Main-window side of the menu-bar popup: it emits "tray-action" and we run the matching UI action.
import { listen } from "@tauri-apps/api/event";

export function initTrayBridge({ newNote, openSettings, openAgents }) {
  const run = { new: newNote, settings: openSettings, agents: openAgents };
  listen("tray-action", (e) => run[e.payload]?.()).catch(() => {});
}
