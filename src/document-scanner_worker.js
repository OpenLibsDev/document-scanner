/*!
 * document-scanner_worker — the work on pixels away from the page (finding the sheet, straightening, cleaning, making
 * the files), so the camera's picture and the page never stutter. document-scanner.js starts it and falls back to the
 * page when it cannot. It runs the very same steps as the page would (document-scanner.js's `here`).
 *
 *   post { id, op: "detect" | "findSheet" | "scanPage" | "save", args }
 *   gets { id, ok: true, result } or { id, ok: false, error, code }; while saving also { id, progress: 0..1 }
 *
 * License: MIT.
 */
import { here } from "./document-scanner.js";

self.onmessage = async function (e) {
    const m = e.data || {};
    try {
        const args = Array.isArray(m.args) ? m.args : [];
        if (m.op === "save") args[1] = Object.assign({}, args[1], { onProgress: (p) => self.postMessage({ id: m.id, progress: p }) });
        if (!here[m.op]) throw new Error("No such step: " + m.op);
        const result = await here[m.op].apply(null, args);
        // pixels go back moved, not copied
        const moved = result && result.data && result.data.buffer instanceof ArrayBuffer ? [result.data.buffer] : [];
        self.postMessage({ id: m.id, ok: true, result: result }, moved);
    } catch (err) {
        self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err), code: err && err.code });
    }
};
