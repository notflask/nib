// Vim needs a hardware keyboard. The desktop app always has one; in the browser a mouse or trackpad as the
// main pointer is the best sign of it (a phone or tablet without one has no Esc key and would be stuck).
export const vimAvailable = () => !(typeof __WEB__ !== "undefined" && __WEB__)
  || (typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches);
