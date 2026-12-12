// The CADrs page's link to the Theorem canvas that opened it (lib/patch/cadrs-session.ts):
// the part comes from there, and every save of its document goes back there.
//
// The app keeps its files in `cadrs_fs`'s tree, handed to it as `globalThis.cadrsFiles`
// (tools/web/files.js). Everything but the documents stays in this browser as it would on
// cadrs.net (preferences, libraries, the identity's key). A document's folder,
// /cadrs/documents/<id>/, is the part's: it comes from the canvas, and what the app writes
// there goes back to the canvas, never into this browser's storage.

const ORIGIN = location.origin;
const token = new URLSearchParams(location.search).get("part");
const DOCUMENTS = "/cadrs/documents/";
const isDocumentFolder = (path) => /^\/cadrs\/documents\/[0-9a-f-]{36}(\/|$)/i.test(path);
/** A save waits this long for the writes after it (a document, then its blobs). */
const SETTLE_MS = 300;

const canvas = () => window.opener ?? (window.parent !== window ? window.parent : null);

/** The part from the canvas: `{ name, step, cadrs: { document, blobs } | null }`. */
export function receivePart() {
  return new Promise((resolve, reject) => {
    const from = canvas();
    if (!from || !token) {
      reject(new Error("Open CADrs from a part on the Theorem canvas."));
      return;
    }
    addEventListener("message", function hear(e) {
      if (e.origin !== ORIGIN || e.source !== from || e.data?.token !== token) return;
      if (e.data.type === "theorem-cadrs:part") {
        removeEventListener("message", hear);
        resolve(e.data);
      } else if (e.data.type === "theorem-cadrs:problem") {
        removeEventListener("message", hear);
        reject(new Error(e.data.message));
      }
    });
    from.postMessage({ type: "theorem-cadrs:ready", token }, ORIGIN);
  });
}

/** cadrs-app/bridge, in its worker: `call(name, ...args)` resolves with what it returns. */
export function bridge() {
  const worker = new Worker(new URL("bridge.worker.js?v=dev", import.meta.url), { type: "module" });
  const waiting = new Map();
  let next = 1;
  worker.onmessage = ({ data }) => {
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) w?.reject(new Error(data.error));
    else w?.resolve(data.value);
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || "the bridge stopped"));
    waiting.clear();
  };
  return (call, ...args) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, call, args });
    });
}

/** The part's document, opened from what the canvas handed over. */
export async function partDocument(call, part) {
  if (part.cadrs) return call("rebase", part.cadrs.document, part.cadrs.blobs, part.step);
  return call("new_document", part.name, part.step);
}

/**
 * `files` (from files.js's `openFiles`) with the part's document in place of any stored
 * document, and the app's writes to it sent to the canvas. The app opens at start the
 * document modified last (`?quick-start`): here, the only one.
 */
export function withPartDocument(files, doc, call) {
  const folder = `${DOCUMENTS}${doc.id}/`;
  const now = Date.now();
  const mine = new Map([
    [`${folder}document.ron`, new TextEncoder().encode(doc.document)],
    ...doc.blobs.map(([name, data]) => [`${folder}blobs/${name}`, data]),
  ]);
  files.loaded = [
    ...files.loaded.filter(([path]) => !isDocumentFolder(path)),
    ...[...mine].map(([path, data]) => [path, data, now]),
  ];

  let timer = 0;
  let saving = null;
  let again = false;
  async function save() {
    if (saving) {
      again = true;
      return;
    }
    const text = mine.get(`${folder}document.ron`);
    if (!text) return;
    const document = new TextDecoder().decode(text);
    const blobs = [...mine]
      .filter(([path, data]) => path.startsWith(`${folder}blobs/`) && data)
      .map(([path, data]) => [path.slice(folder.length + "blobs/".length), data]);
    saving = (async () => {
      let step = null;
      let problem = null;
      try {
        step = await call("export_step", document, blobs);
      } catch (e) {
        problem = e.message;
      }
      canvas()?.postMessage({ type: "theorem-cadrs:saved", token, document, blobs, step, problem }, ORIGIN);
    })();
    await saving;
    saving = null;
    if (again) {
      again = false;
      save();
    }
  }
  const changed = (path) => {
    if (path !== `${folder}document.ron` && !path.startsWith(`${folder}blobs/`)) return;
    clearTimeout(timer);
    timer = setTimeout(save, SETTLE_MS);
  };

  const { put, remove } = files;
  files.put = (path, data, mtime) => {
    if (!isDocumentFolder(path)) return put(path, data, mtime);
    if (!path.startsWith(folder)) return;
    mine.set(path, data);
    changed(path);
  };
  files.remove = (path) => {
    if (!isDocumentFolder(path)) return remove(path);
    if (!path.startsWith(folder)) return;
    mine.delete(path);
  };
  return files;
}
