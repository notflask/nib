// Feature stylesheets are separate files (the main stylesheet has a size budget): loaded when the feature first opens.
const loaded = new Map();

export function loadStyle(name) {
  if (!loaded.has(name)) {
    loaded.set(name, new Promise((done) => {
      const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: name + ".css" });
      link.onload = () => done();
      link.onerror = () => { loaded.delete(name); link.remove(); done(); };
      document.head.append(link);
    }));
  }
  return loaded.get(name);
}
