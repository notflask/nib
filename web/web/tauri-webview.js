// Stand-in for @tauri-apps/api/webview. Page zoom is a browser matter on the web.
const view = { setZoom: () => Promise.resolve(), onDragDropEvent: () => Promise.resolve(() => {}) };
export const getCurrentWebview = () => view;
