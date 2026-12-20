// Stand-in for @tauri-apps/api/core in the web build: `invoke` goes to the in-browser backend.
import { invoke as run } from "./backend.js";
export const invoke = (cmd, args) => run(cmd, args);
export const convertFileSrc = (p) => p;
