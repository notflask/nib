// Settings rows for Vim mode (Editor page), shown while Vim keys are on.
import { N } from "../i18n.js";

const on = (c) => c.vim;
export const VIM_ROWS = [
  { cat: "editor", section: "Vim", when: on },
  { cat: "editor", key: "vimStatus", label: N("Status line"), hint: N("Mode, pending keys, search position and caret."), type: "switch", when: on },
  { cat: "editor", key: "vimLeap", label: N("Jump with s"), hint: N("s and two characters jump anywhere on screen. Off: g s does it and s stays as in Vim."), type: "switch", when: on },
  { cat: "editor", key: "vimrc", label: N(".vimrc"), hint: N("Your mappings and options. Nothing in it is ever executed as code."), type: "vimrc", when: on },
];
export const VIM_ROW_ICONS = { vimStatus: ["activeLine", 2], vimLeap: ["keyboard", 2], vimrc: ["code", 2] };
