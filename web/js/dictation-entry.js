// What the app needs of dictation before anyone uses it; the rest (dictation.js) loads on first use.
export const speechSupported = () => typeof window !== "undefined" && !!(window.SpeechRecognition || window.webkitSpeechRecognition);

let controller = null, loading = null;

export async function toggleDictation(host) {
  loading ??= import("./dictation.js");
  controller ??= (await loading).createDictation(host);
  controller.toggle();
}

/** The note, the mode or what may be edited changed: stop unless it is still the note being dictated into. */
export const checkDictation = () => controller?.check();
