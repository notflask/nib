// Stand-in for @tauri-apps/api/core in the web build: `invoke` goes to the in-browser backend.
import { invoke as run } from "./backend.js";
export const invoke = (cmd, args, options) => run(cmd, args, options);
export const convertFileSrc = (p) => p;
