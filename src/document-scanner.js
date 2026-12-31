/*!
 * Document-Scanner — turns a photo of a sheet of paper into a clean, straight page, right in the browser. It finds the
 * sheet's four corners (also shot at an angle, on a busy table), straightens the sheet to its true shape (A4, Letter…),
 * makes the paper white and the text dark — shadows and the color of the light taken away — and saves the pages as one
 * PDF, or as JPEG or PNG pictures, within a file size you set ("at most 2 MB"). With the camera it finds the sheet live
 * and can take the picture by itself once the sheet holds still. Nothing is uploaded: the pictures never leave the device.
 *
 *   import DocumentScanner from "@openlibsdev/document-scanner";
 *   const sheet = await DocumentScanner.detect(file);          // { found, corners: [tl, tr, br, bl], score, width, height }
 *   const page = await DocumentScanner.scanPage(file, { corners: sheet.corners, mode: "bw" });   // the clean page: a Blob
 *   const out = await DocumentScanner.save([page], { format: "pdf", maxBytes: 2e6 });          // { files: [{ name, blob }], … }
 *   const cam = await DocumentScanner.camera(video);           // the back camera in a <video>: cam.torch(true), cam.stop()
 *   const live = DocumentScanner.track(video, { onSheet: (s) => draw(s.corners), onSteady: () => take() });
 *   const photo = await DocumentScanner.capture(cam);          // the camera's sharpest still: a Blob for detect / scanPage
 *
 * Modes: "color" (the colors kept, the paper white), "gray", "bw" (black text on white: the smallest files), "original"
 * (only straightened). The work on pixels (finding the sheet, straightening, cleaning, making the files) runs in a worker
 * (document-scanner_worker.js, next to this file) when the page can start one, else in the page. No dependencies.
 * License: MIT.
 */

const APP = { name: "Document-Scanner", version: "1.0.0", created: "2026-12-31" };
const MODES = ["color", "gray", "bw", "original"];
/* paper sizes, portrait, in millimetres: "auto" takes the one the sheet's shape is (within 4 %) */
const PAPERS = { a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6] };
const FORMATS = ["pdf", "jpeg", "png"];
const DEFAULTS = { mode: "color", paper: "auto", dpi: 200, quality: 0.85, format: "pdf", maxBytes: 0 };
const MAX_PICTURE = 4096;     // a picture's longer side is scaled down to this (a phone photo of 12 MP stays as it is)
const WORK = 640;             // the size the sheet is looked for at
const FINE = 1600;            // ... and its edges are found precisely at
const MAX_PAGE = 4400;        // a page's longer side at most (A4 at 375 dpi)
const IN_WORKER = typeof WorkerGlobalScope !== "undefined" && typeof self !== "undefined" && self instanceof WorkerGlobalScope;

const err = (message, code) => Object.assign(new Error(message), { code: code });
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

/* ============================================================================================================
 * Pictures -> pixels
 * ============================================================================================================ */
/* a canvas to draw on, here (a page or a worker): { c, x } */
function surface(w, h) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    if (typeof OffscreenCanvas === "function") {
        try { const c = new OffscreenCanvas(w, h), x = c.getContext("2d", { willReadFrequently: true }); if (x) return { c: c, x: x }; } catch (_) { /* an old browser: no 2D in an OffscreenCanvas */ }
    }
    if (typeof document !== "undefined") {
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        return { c: c, x: c.getContext("2d", { willReadFrequently: true }) };
    }
    throw err("This browser cannot draw pictures here", "canvas");
}
function imageData(w, h, data) {
    data = data || new Uint8ClampedArray(w * h * 4);
    if (typeof ImageData === "function") { try { return new ImageData(data, w, h); } catch (_) { /* below */ } }
    return { width: w, height: h, data: data };
}
const isPixels = (s) => !!(s && typeof s.width === "number" && s.data && s.data.length === s.width * s.height * 4);
function loadImage(src) {
    return new Promise(function (resolve, reject) {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => resolve(img);
        img.onerror = () => reject(err("The picture could not be opened", "picture"));
        img.src = src;
    });
}
/* something that can be drawn, with its size: { source, width, height, done() } */
async function drawable(src) {
    if (!src) throw err("Nothing to read", "picture");
    if (typeof HTMLVideoElement !== "undefined" && src instanceof HTMLVideoElement) return { source: src, width: src.videoWidth, height: src.videoHeight, done() {} };
    if (typeof HTMLImageElement !== "undefined" && src instanceof HTMLImageElement) {
        if (!src.complete) await new Promise((ok, bad) => { src.addEventListener("load", ok, { once: true }); src.addEventListener("error", bad, { once: true }); });
        return { source: src, width: src.naturalWidth || src.width, height: src.naturalHeight || src.height, done() {} };
    }
    if ((typeof HTMLCanvasElement !== "undefined" && src instanceof HTMLCanvasElement) || (typeof OffscreenCanvas !== "undefined" && src instanceof OffscreenCanvas) ||
        (typeof ImageBitmap !== "undefined" && src instanceof ImageBitmap)) return { source: src, width: src.width, height: src.height, done() {} };
    if (typeof VideoFrame !== "undefined" && src instanceof VideoFrame) return { source: src, width: src.displayWidth, height: src.displayHeight, done() {} };
    if (typeof src === "string") {
        const r = await fetch(src);
        if (!r.ok) throw err("HTTP " + r.status, "picture");
        return drawable(await r.blob());
    }
    if (typeof Blob !== "undefined" && src instanceof Blob) {
        if (typeof createImageBitmap === "function") {
            try {
                const bmp = await createImageBitmap(src, { imageOrientation: "from-image" });   // a phone photo turned as it was taken
                return { source: bmp, width: bmp.width, height: bmp.height, done() { try { bmp.close(); } catch (_) {} } };
            } catch (_) { /* a format createImageBitmap does not take (an SVG): an <img> may */ }
        }
        if (typeof document === "undefined") throw err("The picture could not be opened", "picture");
        const url = URL.createObjectURL(src);
        try {
            const img = await loadImage(url);
            return { source: img, width: img.naturalWidth || 300, height: img.naturalHeight || 150, done() { URL.revokeObjectURL(url); } };
        } catch (e) { URL.revokeObjectURL(url); throw e; }
    }
    throw err("Nothing to read", "picture");
}
/* the pixels of a drawable, the longer side at most max (white where it is transparent) */
function pixelsOf(d, max) {
    const k = Math.min(1, max / Math.max(d.width, d.height));
    const w = Math.max(1, Math.round(d.width * k)), h = Math.max(1, Math.round(d.height * k));
    const s = surface(w, h);
    s.x.fillStyle = "#ffffff";
    s.x.fillRect(0, 0, w, h);
    s.x.imageSmoothingEnabled = true; s.x.imageSmoothingQuality = "high";
    s.x.drawImage(d.source, 0, 0, w, h);
    return s.x.getImageData(0, 0, w, h);
}
/** The pixels of a picture (Blob or File, <img>, <canvas>, <video>, ImageBitmap, an address): ImageData, the longer
 *  side at most max (4096). */
async function pixels(src, max) {
    if (isPixels(src)) return src;
    const d = await drawable(src);
    try { return pixelsOf(d, max || MAX_PICTURE); } finally { d.done(); }
}
/* pixels scaled down by a whole factor f (the mean of each f × f block): for pictures already in memory */
function shrink(img, f) {
    if (f <= 1) return img;
    const w = Math.max(1, Math.floor(img.width / f)), h = Math.max(1, Math.floor(img.height / f)), sw = img.width, s = img.data;
    const out = new Uint8ClampedArray(w * h * 4), n = f * f;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let r = 0, g = 0, b = 0;
            for (let j = 0; j < f; j++) {
                let i = ((y * f + j) * sw + x * f) * 4;
                for (let k = 0; k < f; k++, i += 4) { r += s[i]; g += s[i + 1]; b += s[i + 2]; }
            }
            const o = (y * w + x) * 4;
            out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
        }
    }
    return imageData(w, h, out);
}

/* ============================================================================================================
 * Numbers of a picture: brightness, blur, closing, gradients
 * ============================================================================================================ */
function luma(img) {
    const n = img.width * img.height, d = img.data, g = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    return g;
}
/* a light blur: the binomial kernel 1 4 6 4 1 across and down (about σ = 1) */
function blur(src, w, h) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
            const a = src[row + (x > 1 ? x - 2 : 0)], b = src[row + (x > 0 ? x - 1 : 0)], c = src[row + x];
            const d = src[row + (x < w - 1 ? x + 1 : w - 1)], e = src[row + (x < w - 2 ? x + 2 : w - 1)];
            tmp[row + x] = (a + 4 * b + 6 * c + 4 * d + e) / 16;
        }
    }
    for (let y = 0; y < h; y++) {
        const ra = (y > 1 ? y - 2 : 0) * w, rb = (y > 0 ? y - 1 : 0) * w, rc = y * w, rd = (y < h - 1 ? y + 1 : h - 1) * w, re = (y < h - 2 ? y + 2 : h - 1) * w;
        for (let x = 0; x < w; x++) out[rc + x] = (tmp[ra + x] + 4 * tmp[rb + x] + 6 * tmp[rc + x] + 4 * tmp[rd + x] + tmp[re + x]) / 16;
    }
    return out;
}
/* the brightest (max) or darkest (min) value around each pixel, in a (2r + 1) square: along the rows, then down the
   columns (van Herk / Gil-Werman: three comparisons a pixel, however large the square). The darkest: the brightest of
   the negative */
function rank(src, w, h, r, max) {
    const N = w * h, k = 2 * r + 1, a = new Float32Array(N);
    if (max) a.set(src); else for (let i = 0; i < N; i++) a[i] = -src[i];
    // along the rows
    const n = w + 2 * r, pad = new Float32Array(n), g = new Float32Array(n), hh = new Float32Array(n), mid = new Float32Array(N);
    for (let y = 0; y < h; y++) {
        const row = y * w, first = a[row], last = a[row + w - 1];
        for (let i = 0; i < r; i++) { pad[i] = first; pad[n - 1 - i] = last; }
        for (let x = 0; x < w; x++) pad[r + x] = a[row + x];
        for (let s = 0; s < n; s += k) {
            const e = s + k < n ? s + k : n;
            let m = pad[s]; g[s] = m;
            for (let i = s + 1; i < e; i++) { const v = pad[i]; if (v > m) m = v; g[i] = m; }
            m = pad[e - 1]; hh[e - 1] = m;
            for (let i = e - 2; i >= s; i--) { const v = pad[i]; if (v > m) m = v; hh[i] = m; }
        }
        for (let x = 0; x < w; x++) { const u = hh[x], v = g[x + 2 * r]; mid[row + x] = u > v ? u : v; }
    }
    // down the columns, whole rows at a time
    const M = h + 2 * r, G2 = new Float32Array(M * w), H2 = new Float32Array(M * w);
    for (let s = 0; s < M; s += k) {
        const e = s + k < M ? s + k : M;
        for (let i = s; i < e; i++) {
            const y = i - r, o = (y < 0 ? 0 : y >= h ? h - 1 : y) * w, at = i * w;
            if (i === s) { for (let x = 0; x < w; x++) G2[at + x] = mid[o + x]; }
            else { const b = at - w; for (let x = 0; x < w; x++) { const v = mid[o + x], p = G2[b + x]; G2[at + x] = v > p ? v : p; } }
        }
        for (let i = e - 1; i >= s; i--) {
            const y = i - r, o = (y < 0 ? 0 : y >= h ? h - 1 : y) * w, at = i * w;
            if (i === e - 1) { for (let x = 0; x < w; x++) H2[at + x] = mid[o + x]; }
            else { const b = at + w; for (let x = 0; x < w; x++) { const v = mid[o + x], p = H2[b + x]; H2[at + x] = v > p ? v : p; } }
        }
    }
    const out = new Float32Array(N);
    for (let y = 0; y < h; y++) {
        const at = y * w, b = (y + 2 * r) * w;
        if (max) { for (let x = 0; x < w; x++) { const u = H2[at + x], v = G2[b + x]; out[at + x] = u > v ? u : v; } }
        else { for (let x = 0; x < w; x++) { const u = H2[at + x], v = G2[b + x]; out[at + x] = -(u > v ? u : v); } }
    }
    return out;
}
/* closing: the dark lines thinner than 2r (text, printed lines, a thin shadow) are taken away, wide shapes and their
   edges stay where they are: what is left are the edges of the sheet and of other large things */
function closing(src, w, h, r) { return rank(rank(src, w, h, r, true), w, h, r, false); }
/* the gradient of each pixel (Sobel / 4: a sharp step of 100 levels gives about 100) */
function gradients(g, w, h) {
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], f = g[i + 1], p = g[i + w - 1], q = g[i + w], r = g[i + w + 1];
            const sx = (c + 2 * f + r - a - 2 * d - p) / 4, sy = (p + 2 * q + r - a - 2 * b - c) / 4;
            gx[i] = sx; gy[i] = sy; mag[i] = Math.sqrt(sx * sx + sy * sy);
        }
    }
    return { gx: gx, gy: gy, mag: mag, w: w, h: h, g: g };
}
/* the value of the p-th fraction of the numbers (a histogram: fast for many) */
function percentile(a, p, top) {
    const bins = 1024, hist = new Uint32Array(bins), k = (bins - 1) / top;
    for (let i = 0; i < a.length; i++) { const v = a[i]; hist[v >= top ? bins - 1 : (v * k) | 0]++; }
    let want = a.length * p, acc = 0;
    for (let i = 0; i < bins; i++) { acc += hist[i]; if (acc >= want) return i / k; }
    return top;
}
/* a pixel on an edge: thin (the largest gradient across the edge) and strong enough */
function edgePoints(G, T) {
    const w = G.w, h = G.h, gx = G.gx, gy = G.gy, mag = G.mag, pts = [];
    const TAN = 0.41421356;   // tan(22.5°)
    for (let y = 2; y < h - 2; y++) {
        for (let x = 2; x < w - 2; x++) {
            const i = y * w + x, m = mag[i];
            if (m < T) continue;
            const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]);
            let a, b;
            if (ay <= ax * TAN) { a = mag[i - 1]; b = mag[i + 1]; }
            else if (ax <= ay * TAN) { a = mag[i - w]; b = mag[i + w]; }
            else if ((gx[i] > 0) === (gy[i] > 0)) { a = mag[i - w - 1]; b = mag[i + w + 1]; }
            else { a = mag[i - w + 1]; b = mag[i + w - 1]; }
            if (m >= a && m > b) pts.push(i);
        }
    }
    return pts;
}

/* ============================================================================================================
 * Straight lines (Hough), the quadrilaterals they make, which one is the sheet
 * ============================================================================================================ */
const COS = new Float32Array(180), SIN = new Float32Array(180);
for (let t = 0; t < 180; t++) { COS[t] = Math.cos(t * Math.PI / 180); SIN[t] = Math.sin(t * Math.PI / 180); }

/* lines x·cosθ + y·sinθ = ρ: each edge pixel votes for the lines through it across its own gradient (± 4°: next to
   another edge, a corner of a tablecloth's check, a pixel's gradient leans) */
const SPREAD = 4;
function houghLines(G, pts, T, max) {
    const w = G.w, h = G.h, diag = Math.ceil(Math.hypot(w, h)), nr = 2 * diag + 1;
    const acc = new Float32Array(180 * nr);
    for (let n = 0; n < pts.length; n++) {
        const i = pts[n], x = i % w, y = (i / w) | 0;
        let a = Math.round(Math.atan2(G.gy[i], G.gx[i]) * 180 / Math.PI);
        a = ((a % 180) + 180) % 180;
        const wt = Math.min(1, G.mag[i] / (2.5 * T));
        for (let d = -SPREAD; d <= SPREAD; d++) {
            const t = (a + d + 180) % 180, r = Math.round(x * COS[t] + y * SIN[t]) + diag;
            acc[t * nr + r] += wt;
        }
    }
    const minVotes = Math.max(12, 0.07 * Math.min(w, h));
    const peaks = [];
    for (let t = 0; t < 180; t++) {
        for (let r = 1; r < nr - 1; r++) {
            const v = acc[t * nr + r];
            if (v < minVotes) continue;
            let best = true;
            for (let dt = -2; dt <= 2 && best; dt++) {
                let tt = t + dt, rr0 = r;
                if (tt < 0) { tt += 180; rr0 = nr - 1 - r; } else if (tt >= 180) { tt -= 180; rr0 = nr - 1 - r; }   // θ wraps: ρ changes sign
                for (let dr = -3; dr <= 3; dr++) {
                    if (!dt && !dr) continue;
                    const rr = rr0 + dr;
                    if (rr < 0 || rr >= nr) continue;
                    const u = acc[tt * nr + rr];
                    if (u > v || (u === v && (dt < 0 || (dt === 0 && dr < 0)))) { best = false; break; }
                }
            }
            if (best) peaks.push({ t: t, r: r - diag, v: v });
        }
    }
    peaks.sort((a, b) => b.v - a.v);
    const lines = [];
    for (const p of peaks) {
        if (lines.length >= max) break;
        // a line close to one already taken (2 bins apart, the same edge) is the same line
        if (lines.some((l) => near(l, p))) continue;
        // at most 5 lines of one direction: the lines of a tablecloth's checks, of a floor, would take every place
        if (lines.filter((l) => angleBetween(l, p) <= 3).length >= 5) continue;
        lines.push({ t: p.t, r: p.r, v: p.v, nx: COS[p.t], ny: SIN[p.t], border: false });
    }
    return lines;
}
function near(l, p) {
    let dt = Math.abs(l.t - p.t), r = p.r;
    if (dt > 90) { dt = 180 - dt; r = -r; }
    return dt <= 4 && Math.abs(l.r - r) <= 8;
}
/* the angle between two lines, 0..90° */
function angleBetween(a, b) { let d = Math.abs(a.t - b.t) % 180; if (d > 90) d = 180 - d; return d; }
function cross(a, b) {
    const det = a.nx * b.ny - a.ny * b.nx;
    if (Math.abs(det) < 1e-6) return null;
    return { x: (a.r * b.ny - a.ny * b.r) / det, y: (a.nx * b.r - a.r * b.nx) / det };
}
/* the distance between two near-parallel lines, at the middle of the picture */
function apart(a, b, w, h) {
    const cx = w / 2, cy = h / 2;
    const px = cx - (a.nx * cx + a.ny * cy - a.r) * a.nx, py = cy - (a.nx * cx + a.ny * cy - a.r) * a.ny;   // the middle, on line a
    return Math.abs(b.nx * px + b.ny * py - b.r);
}
function area(q) {
    let s = 0;
    for (let i = 0; i < 4; i++) { const p = q[i], n = q[(i + 1) % 4]; s += p.x * n.y - n.x * p.y; }
    return Math.abs(s) / 2;
}
/** Four points as the corners of a sheet: top-left, top-right, bottom-right, bottom-left (clockwise on the screen). */
function orderCorners(pts) {
    const c = pts.reduce((m, p) => ({ x: m.x + p.x / pts.length, y: m.y + p.y / pts.length }), { x: 0, y: 0 });
    const s = pts.map((p) => ({ x: p.x, y: p.y })).sort((p, q) => Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(q.y - c.y, q.x - c.x));
    let k = 0;
    for (let i = 1; i < s.length; i++) if (s[i].x + s[i].y < s[k].x + s[k].y) k = i;
    return [s[k], s[(k + 1) % 4], s[(k + 2) % 4], s[(k + 3) % 4]];
}
function convex(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
        const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if (Math.abs(z) < 1e-9) return false;
        if (!sign) sign = Math.sign(z); else if (Math.sign(z) !== sign) return false;
    }
    return true;
}
/* the corners' angles stay between 35° and 145°, opposite sides are of like lengths */
function plausible(q) {
    for (let i = 0; i < 4; i++) {
        const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
        const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
        const cos = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1);
        if (cos > 0.82 || cos < -0.82) return false;      // 35° .. 145°
    }
    const s = [dist(q[0], q[1]), dist(q[1], q[2]), dist(q[2], q[3]), dist(q[3], q[0])];
    return Math.max(s[0], s[2]) <= 2.8 * Math.min(s[0], s[2]) && Math.max(s[1], s[3]) <= 2.8 * Math.min(s[1], s[3]);
}
/* how much of a segment lies on an edge: samples along it, each looks `reach` px across for a gradient across it.
   The normal (−dy, dx) of a side of corners in clockwise order points inside: pos counts edges brighter inside */
function onEdge(px, py, qx, qy, G, T, n, reach) {
    const w = G.w, h = G.h, gx = G.gx, gy = G.gy, len = Math.hypot(qx - px, qy - py) || 1;
    const nx = -(qy - py) / len, ny = (qx - px) / len;
    let pos = 0, neg = 0, valid = 0;
    for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, x = px + t * (qx - px), y = py + t * (qy - py);
        if (x < 2 || y < 2 || x > w - 3 || y > h - 3) continue;
        valid++;
        let best = 0;
        for (let o = -reach; o <= reach; o++) {
            const xi = Math.round(x + o * nx), yi = Math.round(y + o * ny), i = yi * w + xi;
            const v = gx[i] * nx + gy[i] * ny;
            if (v > best ? v > -best : -v > best) best = v;   // the largest either way
        }
        if (best > T) pos++; else if (best < -T) neg++;
    }
    return { valid: valid, pos: pos, neg: neg, n: n };
}
/* how much of a side is brighter just inside than just outside it (or darker: the sign tells), at 3 and 6 px off at
   20 places along it: the part where it differs by 6 or more */
function contrast(p, e, G) {
    const w = G.w, h = G.h, g = G.g, len = dist(p, e) || 1, nx = -(e.y - p.y) / len, ny = (e.x - p.x) / len;
    let up = 0, down = 0, n = 0;
    for (let k = 0; k < 20; k++) {
        const t = 0.05 + 0.9 * (k + 0.5) / 20, x = p.x + t * (e.x - p.x), y = p.y + t * (e.y - p.y);
        let d = 0, m = 0;
        for (const o of [3, 6]) {
            const xi = Math.round(x + o * nx), yi = Math.round(y + o * ny), xo = Math.round(x - o * nx), yo = Math.round(y - o * ny);
            if (xi < 0 || yi < 0 || xi >= w || yi >= h || xo < 0 || yo < 0 || xo >= w || yo >= h) continue;
            d += g[yi * w + xi] - g[yo * w + xo]; m++;
        }
        if (!m) continue;
        n++; d /= m;
        if (d >= 6) up++; else if (d <= -6) down++;
    }
    if (n < 8) return 0;
    return up >= down ? up / n : -down / n;
}
/* the score of a quadrilateral (corners clockwise) as the sheet: its sides on edges, all of one kind (the paper brighter
   — or darker — than around it), the edges ending at its corners (a line of a tablecloth, a table's edge runs on), the
   larger the better (a photo or a table printed on the sheet is smaller). full: also how far each edge runs on */
function judge(q, border, G, T, w, h, full) {
    let sum = 0, min = 1, real = 0, strong = 0, pos = 0, neg = 0, cpos = 0, cneg = 0;
    const sides = [];
    for (let k = 0; k < 4; k++) {
        let frac = 0.5, pol = 0;
        if (!border[k]) {
            const p = q[k], e = q[(k + 1) % 4], len = dist(p, e);
            const ns = full ? Math.max(12, Math.min(90, Math.round(len / 3))) : 16;
            const s = onEdge(p.x, p.y, e.x, e.y, G, T, ns, full ? 2 : 1);
            if (s.valid >= 0.6 * s.n) {
                frac = Math.max(s.pos, s.neg) / s.valid;
                pol = s.pos >= s.neg ? 1 : -1;
                if (G.light && frac < 0.8) {
                    // a thin shadow between two white sheets: the closing took it away, the picture as it is has it
                    const l = onEdge(p.x, p.y, e.x, e.y, G.light, T, ns, full ? 2 : 1);
                    const fl = l.valid ? (pol > 0 ? l.pos : l.neg) / l.valid : 0;
                    if (0.9 * fl > frac) frac = 0.9 * fl;
                }
                real++;
                if (pol > 0) pos++; else neg++;
                // the sheet brighter (or darker) than what is around it, all along the side: a tablecloth's checks give
                // the side edges only in part, the brightness inside and outside still differs everywhere
                const c = contrast(p, e, G);
                frac = Math.max(frac, 0.5 * frac + 0.5 * Math.abs(c));
                if (Math.abs(c) >= 0.5) { if (c > 0) cpos++; else cneg++; }
                if (frac >= 0.55) strong++;
                if (full && frac > 0) {
                    // beyond the corners the sheet's edge ends: an edge running on there is not a corner
                    const ux = (e.x - p.x) / len, uy = (e.y - p.y) / len, ext = clamp(0.12 * len, 6, 40);
                    const a = onEdge(p.x - ux * ext, p.y - uy * ext, p.x - ux * 2, p.y - uy * 2, G, T, 10, 1);
                    const b = onEdge(e.x + ux * 2, e.y + uy * 2, e.x + ux * ext, e.y + uy * ext, G, T, 10, 1);
                    const on = (a.valid ? (pol > 0 ? a.pos : a.neg) / a.valid : 0) + (b.valid ? (pol > 0 ? b.pos : b.neg) / b.valid : 0);
                    frac *= 1 - 0.3 * on;   // on: 0..2
                }
            }
        }
        sides.push({ frac: frac, pol: pol });
        sum += frac; if (frac < min) min = frac;
    }
    let score = (sum / 4) * (0.55 + 0.45 * Math.min(1, min / 0.6));
    if (full) {
        // a corner of the sheet: the edges of its two sides reach it (a corner where the lines of two other things
        // cross, out in the table, has no edge near it); a corner out of the picture, or covered, counts half
        let cs = 0;
        for (let k = 0; k < 4; k++) {
            const c = q[k], a = q[(k + 3) % 4], b = q[(k + 1) % 4];
            if (c.x < 2 || c.y < 2 || c.x > w - 3 || c.y > h - 3) { cs += 0.5; continue; }
            let got = 0, n = 0;
            for (const [o, side] of [[a, (k + 3) % 4], [b, k]]) {
                if (border[side] || !sides[side].pol) continue;
                const len = dist(c, o), t = Math.min(0.2, 40 / len);
                const s = onEdge(c.x + (o.x - c.x) * 0.02, c.y + (o.y - c.y) * 0.02, c.x + (o.x - c.x) * t, c.y + (o.y - c.y) * t, G, T, 8, 1);
                if (s.valid >= 4) { got += (sides[side].pol > 0 ? s.pos : s.neg) / s.valid; n++; }
            }
            cs += n ? Math.min(1, got / n / 0.5) : 0.5;
        }
        score *= 0.8 + 0.2 * cs / 4;
    }
    if (real >= 2) { const agree = Math.max(pos, neg) / real; score *= agree === 1 ? 1 : agree >= 0.75 ? 0.88 : 0.7; }
    if (cpos && cneg) score *= 0.8;   // brighter than around it on one side, darker on another: not one sheet
    const a = area(q) / (w * h);
    score *= 0.72 + 0.28 * Math.min(1, a / 0.45);
    return { score: score, real: real, strong: strong, area: a, sides: sides, polarity: pos >= neg ? 1 : -1 };
}
/* every quadrilateral of two pairs of near-parallel lines (the picture's own edges may be sides: a sheet larger than
   the picture); a quick look at all, a careful one at the best 40 */
function bestQuad(lines, G, T, w, h) {
    const all = lines.concat([
        { t: 0, r: 0, nx: 1, ny: 0, border: true }, { t: 0, r: w - 1, nx: 1, ny: 0, border: true },
        { t: 90, r: 0, nx: 0, ny: 1, border: true }, { t: 90, r: h - 1, nx: 0, ny: 1, border: true }
    ]);
    const N = all.length, X = new Array(N * N);
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) X[i * N + j] = X[j * N + i] = cross(all[i], all[j]);
    const minApart = 0.15 * Math.min(w, h), pairs = [];
    for (let i = 0; i < N; i++) {
        for (let j = i + 1; j < N; j++) {
            const a = all[i], b = all[j];
            if (angleBetween(a, b) > 35 || apart(a, b, w, h) < minApart) continue;
            if (a.border && b.border && a.t !== b.t) continue;
            let mid = (a.t + b.t) / 2;
            if (Math.abs(a.t - b.t) > 90) mid = (mid + 90) % 180;   // 2° and 178° lie around 0°
            pairs.push([i, j, mid]);
        }
    }
    const mx = 0.08 * w, my = 0.08 * h, minArea = 0.05 * w * h, inside = (p) => p.x >= -mx && p.y >= -my && p.x <= w - 1 + mx && p.y <= h - 1 + my;
    const found = [];
    for (let i = 0; i < pairs.length; i++) {
        for (let j = i + 1; j < pairs.length; j++) {
            const P = pairs[i], Q = pairs[j];
            let d = Math.abs(P[2] - Q[2]) % 180; if (d > 90) d = 180 - d;
            if (d < 40) continue;
            const a = P[0], b = P[1], c = Q[0], e = Q[1];
            if (all[a].border && all[b].border && all[c].border && all[e].border) continue;   // the picture itself: the fall-back
            const p1 = X[a * N + c], p2 = X[a * N + e], p3 = X[b * N + e], p4 = X[b * N + c];
            if (!p1 || !p2 || !p3 || !p4 || !inside(p1) || !inside(p2) || !inside(p3) || !inside(p4)) continue;
            // the sides p1-p2 on a, p2-p3 on e, p3-p4 on b, p4-p1 on c: clockwise on the screen, from the top-left corner
            let q = [p1, p2, p3, p4], on = [a, e, b, c];
            const z = (p2.x - p1.x) * (p3.y - p2.y) - (p2.y - p1.y) * (p3.x - p2.x);
            if (z < 0) { q = [p1, p4, p3, p2]; on = [c, b, e, a]; }
            if (!convex(q) || area(q) < minArea || !plausible(q)) continue;
            let k = 0;
            for (let m = 1; m < 4; m++) if (q[m].x + q[m].y < q[k].x + q[k].y) k = m;
            q = [q[k], q[(k + 1) % 4], q[(k + 2) % 4], q[(k + 3) % 4]];
            on = [on[k], on[(k + 1) % 4], on[(k + 2) % 4], on[(k + 3) % 4]];
            const border = on.map((m) => !!all[m].border);
            found.push({ q: q, border: border, quick: judge(q, border, G, T, w, h, false).score });
        }
    }
    found.sort((x, y) => y.quick - x.quick);
    const judged = [];
    for (let i = 0; i < Math.min(40, found.length); i++) {
        const f = found[i];
        judged.push(Object.assign(judge(f.q, f.border, G, T, w, h, true), { corners: f.q, border: f.border }));
    }
    return judged;
}
/* the best few quadrilaterals, each unlike the ones before it (a corner 1.5 % of the picture away) */
function distinct(list, w, h, n) {
    const out = [], lim = 0.015 * Math.hypot(w, h);
    list.sort((a, b) => b.score - a.score);
    for (const c of list) {
        if (out.length >= n) break;
        if (out.some((o) => o.corners.every((p, i) => dist(p, c.corners[i]) < lim))) continue;
        out.push(c);
    }
    return out;
}

/* ----- the sheet as a bright (or dark) area: where its edges break up into a background's pattern (checks, tiles) ----- */
function otsu(g) {
    const hist = new Float64Array(256);
    for (let i = 0; i < g.length; i++) hist[g[i] < 0 ? 0 : g[i] > 255 ? 255 : g[i] | 0]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let wb = 0, sb = 0, best = 0, t = 128;
    for (let i = 0; i < 256; i++) {
        wb += hist[i]; if (!wb) continue;
        const wf = g.length - wb; if (!wf) break;
        sb += i * hist[i];
        const mb = sb / wb, mf = (sum - sb) / wf, v = wb * wf * (mb - mf) * (mb - mf);
        if (v > best) { best = v; t = i; }
    }
    return t;
}
/* the convex hull of points (Andrew's monotone chain), clockwise on the screen */
function hull(pts) {
    pts.sort((a, b) => a.x - b.x || a.y - b.y);
    const z = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [], upper = [];
    for (const p of pts) { while (lower.length >= 2 && z(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && z(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
}
/* the four corners of a convex polygon that hold the largest area */
function largestQuad(P) {
    const m = P.length;
    if (m < 4) return null;
    const tri = (a, b, c) => Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
    let best = 0, q = null;
    for (let i = 0; i < m; i++) {
        for (let k = i + 2; k < m && k < i + m - 1; k++) {
            let a1 = 0, bj = -1, a2 = 0, bl = -1;
            for (let j = i + 1; j < k; j++) { const a = tri(P[i], P[j], P[k]); if (a > a1) { a1 = a; bj = j; } }
            for (let l = k + 1; l < i + m; l++) { const a = tri(P[i], P[k], P[l % m]); if (a > a2) { a2 = a; bl = l % m; } }
            if (bj >= 0 && bl >= 0 && a1 + a2 > best) { best = a1 + a2; q = [P[i], P[bj], P[k], P[bl]]; }
        }
    }
    return q;
}
/* the largest bright area (or dark: a dark sheet on a light table) after the small ones and thin bits are taken away
   (an opening), as a quadrilateral: the largest one inside its hull */
function areaQuads(g0, w0, h0) {
    // at most 320 px across: enough for a candidate, the edges are found precisely later
    const f = Math.max(1, Math.round(Math.max(w0, h0) / 320)), w = Math.floor(w0 / f), h = Math.floor(h0 / f);
    let g = g0;
    if (f > 1) {
        g = new Float32Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            let s = 0;
            for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += g0[(y * f + j) * w0 + x * f + i];
            g[y * w + x] = s / (f * f);
        }
    }
    const t = otsu(g), out = [];
    const ro = Math.max(2, Math.round(Math.min(w, h) * 0.025));
    for (const bright of [true, false]) {
        const m = new Float32Array(w * h);
        for (let i = 0; i < m.length; i++) m[i] = (bright ? g[i] > t : g[i] <= t) ? 1 : 0;
        const o = rank(rank(m, w, h, ro, false), w, h, ro, true);   // opening
        // the parts (4-connected), the largest one
        const lab = new Int32Array(w * h), stack = [];
        let bestLab = 0, bestN = 0, n = 0;
        for (let i = 0; i < m.length; i++) {
            if (!o[i] || lab[i]) continue;
            n++; let cnt = 0; lab[i] = n; stack.push(i);
            while (stack.length) {
                const j = stack.pop(); cnt++;
                const x = j % w;
                if (x > 0 && o[j - 1] && !lab[j - 1]) { lab[j - 1] = n; stack.push(j - 1); }
                if (x < w - 1 && o[j + 1] && !lab[j + 1]) { lab[j + 1] = n; stack.push(j + 1); }
                if (j >= w && o[j - w] && !lab[j - w]) { lab[j - w] = n; stack.push(j - w); }
                if (j < m.length - w && o[j + w] && !lab[j + w]) { lab[j + w] = n; stack.push(j + w); }
            }
            if (cnt > bestN) { bestN = cnt; bestLab = n; }
        }
        if (bestN < 0.05 * w * h || bestN > 0.95 * w * h) continue;
        const edge = [];
        let touch = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (lab[i] !== bestLab) continue;
            if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { touch++; edge.push({ x: x, y: y }); continue; }
            if (lab[i - 1] !== bestLab || lab[i + 1] !== bestLab || lab[i - w] !== bestLab || lab[i + w] !== bestLab) edge.push({ x: x, y: y });
        }
        if (touch > 1.2 * (w + h)) continue;   // it runs along most of the picture's edge: the table, not a sheet
        let P = hull(edge);
        if (P.length > 90) { const k = Math.ceil(P.length / 90); P = P.filter((_, i) => i % k === 0); }
        const q = largestQuad(P);
        if (!q) continue;
        const qq = orderCorners(q);
        if (!convex(qq) || !plausible(qq)) continue;
        // a side along the picture's edge is the picture's edge (the sheet runs on past it)
        const on = (p, e) => (p.x <= 1 && e.x <= 1) || (p.y <= 1 && e.y <= 1) || (p.x >= w - 2 && e.x >= w - 2) || (p.y >= h - 2 && e.y >= h - 2);
        const border = qq.map((p, k) => on(p, qq[(k + 1) % 4]));
        // the corners of the area are rounded off: lines through the straight middle of each side, where they meet
        const sideLines = [];
        for (let k = 0; k < 4; k++) {
            const p = qq[k], e = qq[(k + 1) % 4], len = dist(p, e) || 1, ux = (e.x - p.x) / len, uy = (e.y - p.y) / len;
            const line0 = { nx: -uy, ny: ux, c: -(-uy * p.x + ux * p.y) };
            if (border[k]) { sideLines.push(line0); continue; }
            const near = edge.filter((q) => {
                const t = ((q.x - p.x) * ux + (q.y - p.y) * uy) / len;
                return t > 0.15 && t < 0.85 && Math.abs(line0.nx * q.x + line0.ny * q.y + line0.c) <= 3;
            });
            const fit = near.length >= 8 ? fitLine(near) : null;
            sideLines.push(fit && Math.abs(fit.nx * line0.nx + fit.ny * line0.ny) > 0.97 ? fit : line0);
        }
        for (let k = 0; k < 4; k++) {
            const c = meet(sideLines[(k + 3) % 4], sideLines[k]);
            if (c && dist(c, qq[k]) < 0.06 * Math.hypot(w, h)) qq[k] = c;
        }
        if (!convex(qq)) continue;
        // back to the size of the picture given (a pixel's middle: x f + (f − 1) / 2; on the picture's edge: its edge)
        const big = qq.map((p) => ({
            x: p.x <= 0 ? 0 : p.x >= w - 1 ? w0 - 1 : p.x * f + (f - 1) / 2,
            y: p.y <= 0 ? 0 : p.y >= h - 1 ? h0 - 1 : p.y * f + (f - 1) / 2
        }));
        out.push({ corners: big, border: border });
    }
    return out;
}

/* ----- the precise edges: at a larger size, each side's edge looked for across it, a line fitted through ----- */
/* the brightness at a place between pixels (bilinear), from RGBA */
function lumAt(img, x, y) {
    const w = img.width, h = img.height, d = img.data;
    if (x < 0) x = 0; else if (x > w - 1) x = w - 1;
    if (y < 0) y = 0; else if (y > h - 1) y = h - 1;
    const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
    const i = (y0 * w + x0) * 4, j = (y0 * w + x1) * 4, k = (y1 * w + x0) * 4, l = (y1 * w + x1) * 4;
    const L = (p) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    const a = L(i), b = L(j), c = L(k), e = L(l);
    return a + (b - a) * fx + (c - a + (e - c - b + a) * fx) * fy;
}
/* a line n·p + c = 0 through points (total least squares), the points far from it left out twice */
function fitLine(pts) {
    let use = pts, line = null;
    for (let round = 0; round < 3; round++) {
        if (use.length < 4) return line;
        let mx = 0, my = 0;
        for (const p of use) { mx += p.x; my += p.y; }
        mx /= use.length; my /= use.length;
        let sxx = 0, sxy = 0, syy = 0;
        for (const p of use) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
        const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), nx = -Math.sin(ang), ny = Math.cos(ang);
        line = { nx: nx, ny: ny, c: -(nx * mx + ny * my) };
        const d = use.map((p) => Math.abs(nx * p.x + ny * p.y + line.c));
        const med = d.slice().sort((a, b) => a - b)[d.length >> 1];
        const lim = Math.max(1, 2.5 * med);
        const keep = use.filter((p, i) => d[i] <= lim);
        if (keep.length === use.length) break;
        use = keep;
    }
    return line;
}
function meet(a, b) {
    const det = a.nx * b.ny - a.ny * b.nx;
    if (Math.abs(det) < 1e-9) return null;
    return { x: (-a.c * b.ny + a.ny * b.c) / det, y: (-a.nx * b.c + a.c * b.nx) / det };
}
/* each side: along 48 cuts across it, the place where the brightness changes most the way the sheet's edge does
   (brighter inside, or darker), between pixels; a line through them; the corners where the lines meet */
function refine(q, border, polarity, img) {
    const w = img.width, h = img.height, reach = Math.max(4, Math.round(0.012 * Math.hypot(w, h)));
    const sigma = Math.max(3, 0.005 * Math.hypot(w, h));
    const lines = [], quality = [];
    for (let k = 0; k < 4; k++) {
        const p = q[k], e = q[(k + 1) % 4], len = dist(p, e);
        const ux = (e.x - p.x) / len, uy = (e.y - p.y) / len, nx = -uy, ny = ux;   // along the side; across it, inside
        const line0 = { nx: nx, ny: ny, c: -(nx * p.x + ny * p.y) };
        if (border[k]) { lines.push(line0); continue; }
        const N = 48, pts = [], strength = [], prof = new Float32Array(2 * reach + 1), P = new Float32Array(2 * reach + 2);
        for (let i = 0; i < N; i++) {
            const t = 0.08 + 0.84 * i / (N - 1), bx = p.x + t * (e.x - p.x), by = p.y + t * (e.y - p.y);
            if (bx < 1 || by < 1 || bx > w - 2 || by > h - 2) continue;
            // the brightness across the side, half a pixel apart; at each place the brightest of 7 along the side: the
            // dark print of a newspaper, a book's page right next to the sheet does not count, the straight edge stays
            for (let j = 0; j < P.length; j++) {
                const o = j - reach - 0.5;
                let m = -1;
                for (let s = -3; s <= 3; s++) {
                    const v = lumAt(img, bx + s * 2 * ux + o * nx, by + s * 2 * uy + o * ny);
                    if (v > m) m = v;
                }
                P[j] = m;
            }
            for (let o = -reach; o <= reach; o++) prof[o + reach] = (P[o + reach + 1] - P[o + reach]) * polarity;
            // the strongest change, the ones far from where the sheet's edge was seen a little less (a pattern next to it)
            let best = 0, bo = 0, pick = 0;
            for (let j = 1; j < prof.length - 1; j++) {
                const v = (prof[j - 1] + 2 * prof[j] + prof[j + 1]) / 4, o = (j - reach) / sigma, wv = v / (1 + o * o);
                if (wv > pick) { pick = wv; best = v; bo = j; }
            }
            if (best <= 2.5) continue;
            const a = prof[bo - 1], b = prof[bo], c = prof[bo + 1], den = a - 2 * b + c;
            const off = bo - reach + (den < 0 ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0);
            pts.push({ x: bx + off * nx, y: by + off * ny });
            strength.push(best);
        }
        const fit = pts.length >= 0.4 * N ? fitLine(pts) : null;
        // the fitted line must be close to the coarse one (a nearby other edge is not the sheet's)
        if (fit) {
            const dev = Math.max(Math.abs(fit.nx * p.x + fit.ny * p.y + fit.c), Math.abs(fit.nx * e.x + fit.ny * e.y + fit.c));
            if (dev <= reach * 1.5 && Math.abs(fit.nx * nx + fit.ny * ny) > 0.97) {
                // how good the edge is: the cuts that found it on the line, and how sharp it is there
                let on = 0;
                for (let i = 0; i < pts.length; i++) if (Math.abs(fit.nx * pts[i].x + fit.ny * pts[i].y + fit.c) <= 1.5) on += Math.min(1, strength[i] / 10);
                quality.push(on / N);
                lines.push(fit); continue;
            }
        }
        quality.push(0.15);
        lines.push(line0);
    }
    const out = [];
    const sure = quality.length ? quality.reduce((a, b) => a + b, 0) / quality.length : 0.5;
    for (let k = 0; k < 4; k++) {
        const c = meet(lines[(k + 3) % 4], lines[k]);
        if (!c || dist(c, q[k]) > 0.04 * Math.hypot(w, h)) return { corners: q, quality: sure * 0.6 };
        out.push(c);
    }
    return convex(out) ? { corners: out, quality: sure } : { corners: q, quality: sure * 0.6 };
}

/* the whole picture as the sheet: a scan, a screenshot, a page of a PDF, or no sheet found */
function fullFrame(width, height) { return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }]; }

/**
 * Finds the sheet in pixels already in memory: small — the picture at most 640 px (WORK); fine — the same picture
 * larger (at most 1600 px), for precise edges (null: none); width, height — the picture's own size, the corners are
 * given in. Returns { found, corners: [tl, tr, br, bl], score (0..1), width, height }.
 */
function findSheet(small, fine, width, height) {
    width = width || small.width; height = height || small.height;
    const w = small.width, h = small.height;
    const r = Math.max(1, Math.round(Math.min(w, h) / 160));
    const g = blur(closing(luma(small), w, h, r), w, h);
    const G = gradients(g, w, h);
    const T = clamp(0.2 * percentile(G.mag, 0.98, 400), 5, 40);
    G.light = gradients(blur(luma(small), w, h), w, h);
    const pts = edgePoints(G, T);
    const lines = houghLines(G, pts, T, 24);
    const all = bestQuad(lines, G, T, w, h);
    for (const c of areaQuads(g, w, h)) all.push(Object.assign(judge(c.corners, c.border, G, T, w, h, true), c));
    const top = distinct(all.filter((c) => c.strong >= 2 && c.score >= 0.5), w, h, 4);
    if (!top.length) {
        const s0 = all.reduce((m, c) => Math.max(m, c.score), 0);
        return { found: false, corners: fullFrame(width, height), score: Math.round(s0 * 1000) / 1000, width: width, height: height };
    }
    // the best few at the larger size: where the edges really are, and how sharp (a stripe of wood is soft, the sheet's
    // edge is sharp all along)
    let best = top[0], q = best.corners;
    if (fine && fine.width > w) {
        const k = fine.width / w;
        let bestTotal = -1;
        for (const c of top) {
            const r2 = refine(c.corners.map((p) => ({ x: p.x * k, y: p.y * k })), c.border, c.polarity, fine);
            const total = c.score * (0.35 + 0.65 * Math.min(1, r2.quality));
            if (total > bestTotal) { bestTotal = total; best = c; q = r2.corners.map((p) => ({ x: p.x / k, y: p.y / k })); }
        }
    }
    const sx = width / w, sy = height / h;
    const corners = q.map((p) => ({ x: Math.round(clamp(p.x * sx, -0.08 * width, width * 1.08) * 10) / 10, y: Math.round(clamp(p.y * sy, -0.08 * height, height * 1.08) * 10) / 10 }));
    return { found: true, corners: corners, score: Math.round(best.score * 1000) / 1000, width: width, height: height };
}

/* ============================================================================================================
 * The sheet's true shape, straightening
 * ============================================================================================================ */
/**
 * The true width / height of the sheet in a photo, from its corners (perspective undone: Zhang & He, "Whiteboard
 * scanning and image enhancement", 2007). width, height: the photo's size (its middle is where the camera looked).
 */
function aspect(c, width, height) {
    const tl = c[0], tr = c[1], br = c[2], bl = c[3];
    const u0 = (width || 0) / 2, v0 = (height || 0) / 2;
    const m1 = [tl.x - u0, tl.y - v0, 1], m2 = [tr.x - u0, tr.y - v0, 1], m3 = [bl.x - u0, bl.y - v0, 1], m4 = [br.x - u0, br.y - v0, 1];
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const sides = (dist(tl, tr) + dist(bl, br)) / Math.max(1e-6, dist(tl, bl) + dist(tr, br));
    const d2 = dot(cr(m2, m4), m3), d3 = dot(cr(m3, m4), m2);
    if (!d2 || !d3) return sides;
    const k2 = dot(cr(m1, m4), m3) / d2, k3 = dot(cr(m1, m4), m2) / d3;
    const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 * m2[2] - m1[2]];
    const n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 * m3[2] - m1[2]];
    // the focal length (in pixels) the corners tell; a phone's is about 0.7 – 1.5 × the photo's longer side. Without a
    // telling perspective (a sheet seen from straight above) a usual one does: the result then hardly depends on it
    const big = Math.max(width || 0, height || 0) || Math.max(dist(tl, br), dist(tr, bl));
    let f2 = n2[2] * n3[2] ? -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]) : 0;
    if (!(f2 > (0.5 * big) ** 2 && f2 < (3 * big) ** 2)) f2 = (0.95 * big) ** 2;
    const a = (n2[0] * n2[0] + n2[1] * n2[1]) / f2 + n2[2] * n2[2];
    const b = (n3[0] * n3[0] + n3[1] * n3[1]) / f2 + n3[2] * n3[2];
    const ratio = Math.sqrt(a / b);
    return isFinite(ratio) && ratio > 0.15 && ratio < 7 ? ratio : sides;
}
/** The paper size a width / height is (portrait or landscape, within tol, 4 %): "a4" (any A size), "letter", "legal", or "". */
function paperOf(ratio, tol) {
    tol = tol == null ? 0.04 : tol;
    const r = ratio > 1 ? 1 / ratio : ratio;
    let best = "", bd = tol;
    for (const k of ["a4", "letter", "legal"]) {
        const p = PAPERS[k][0] / PAPERS[k][1], d = Math.abs(r - p) / p;
        if (d < bd) { bd = d; best = k; }
    }
    return best;
}
/* the width / height to straighten to: paper "auto" (the true shape; a paper size when it is close to one), a size
   ("a4"…: that shape, turned as the sheet is), "none" (the true shape as measured) or a number */
function ratioFor(corners, width, height, paper) {
    if (typeof paper === "number" && paper > 0) return paper;
    const r = aspect(corners, width, height);
    const name = PAPERS[paper] ? paper : paper === "none" || paper === "fit" ? "" : paperOf(r);
    if (!name) return r;
    const p = PAPERS[name][0] / PAPERS[name][1];
    return r > 1 ? 1 / p : p;
}
/* (u, v) in the unit square -> the quadrilateral tl, tr, br, bl (Heckbert, "Fundamentals of Texture Mapping") */
function squareToQuad(c) {
    const x0 = c[0].x, y0 = c[0].y, x1 = c[1].x, y1 = c[1].y, x2 = c[2].x, y2 = c[2].y, x3 = c[3].x, y3 = c[3].y;
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const den = dx1 * dy2 - dx2 * dy1;
    const g = den ? (sx * dy2 - dx2 * sy) / den : 0, h = den ? (dx1 * sy - sx * dy1) / den : 0;
    return { a: x1 - x0 + g * x1, b: x3 - x0 + h * x3, c: x0, d: y1 - y0 + g * y1, e: y3 - y0 + h * y3, f: y0, g: g, h: h };
}
/* the quadrilateral of src (corners in its pixels) drawn into a W × H rectangle, each pixel from the four around its
   place (bilinear) */
function warp(src, corners, W, H) {
    const out = new Uint8ClampedArray(W * H * 4), m = squareToQuad(corners);
    const sw = src.width, sh = src.height, s = src.data, ax = m.a / W, ay = m.d / W, ag = m.g / W;
    for (let Y = 0; Y < H; Y++) {
        const v = (Y + 0.5) / H, u = 0.5 / W;
        let nx = m.a * u + m.b * v + m.c, ny = m.d * u + m.e * v + m.f, dn = m.g * u + m.h * v + 1;
        let o = Y * W * 4;
        for (let X = 0; X < W; X++, o += 4) {
            let x = nx / dn - 0.5, y = ny / dn - 0.5;
            nx += ax; ny += ay; dn += ag;
            if (x < 0) x = 0; else if (x > sw - 1) x = sw - 1;
            if (y < 0) y = 0; else if (y > sh - 1) y = sh - 1;
            const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
            const i00 = (y0 * sw + x0) * 4, i10 = x0 + 1 < sw ? i00 + 4 : i00, i01 = y0 + 1 < sh ? i00 + sw * 4 : i00, i11 = x0 + 1 < sw ? i01 + 4 : i01;
            let t = s[i00] + (s[i10] - s[i00]) * fx, b = s[i01] + (s[i11] - s[i01]) * fx;
            out[o] = t + (b - t) * fy;
            t = s[i00 + 1] + (s[i10 + 1] - s[i00 + 1]) * fx; b = s[i01 + 1] + (s[i11 + 1] - s[i01 + 1]) * fx;
            out[o + 1] = t + (b - t) * fy;
            t = s[i00 + 2] + (s[i10 + 2] - s[i00 + 2]) * fx; b = s[i01 + 2] + (s[i11 + 2] - s[i01 + 2]) * fx;
            out[o + 2] = t + (b - t) * fy;
            out[o + 3] = 255;
        }
    }
    return imageData(W, H, out);
}
/* the size of the straightened page: the sheet's true shape at the resolution of its longer edges, at most maxSize;
   width (or height) asks for a size: kept, as long as the photo has that many pixels */
function pageSize(c, ratio, o) {
    const top = dist(c[0], c[1]), bottom = dist(c[3], c[2]), left = dist(c[0], c[3]), right = dist(c[1], c[2]);
    let H = Math.max(left, right), W = H * ratio;
    if (W < Math.max(top, bottom)) { W = Math.max(top, bottom); H = W / ratio; }
    const natural = Math.max(W, H);
    let want = o.maxSize || MAX_PAGE;
    if (o.width) want = Math.min(want, Math.max(o.width, o.width / ratio));
    if (o.height) want = Math.min(want, Math.max(o.height, o.height * ratio));
    const k = Math.min(1, want / natural);
    return { width: Math.max(1, Math.round(W * k)), height: Math.max(1, Math.round(H * k)), natural: natural };
}
/** The sheet of img (pixels in memory) straightened: o = { paper ("auto"), maxSize, width, height }. Returns ImageData. */
function straightenPixels(img, corners, o) {
    o = o || {};
    const ratio = ratioFor(corners, o.photoWidth || img.width, o.photoHeight || img.height, o.paper == null ? "auto" : o.paper);
    const size = pageSize(corners, ratio, o);
    // much smaller than the photo: the photo scaled down first, so its fine detail does not shimmer
    const f = Math.floor(size.natural / Math.max(size.width, size.height));
    const src = f >= 2 ? shrink(img, f) : img;
    const k = src.width / img.width;
    return warp(src, corners.map((p) => ({ x: p.x * k, y: p.y * k })), size.width, size.height);
}

/* ============================================================================================================
 * Cleaning: the paper made white (shadows and the color of the light away), the text dark
 * ============================================================================================================ */
/* the color of the paper over the page, on a grid of blocks: the bright pixels of each block, a block much darker
   than the blocks around it (a photo, a dark box) taken from its neighbours */
function paperColor(img) {
    const W = img.width, H = img.height, d = img.data;
    const bs = Math.max(8, Math.round(Math.min(W, H) / 40)), gw = Math.ceil(W / bs), gh = Math.ceil(H / bs), n = gw * gh;
    const hist = new Uint32Array(n * 32), count = new Uint32Array(n);
    for (let y = 0; y < H; y++) {
        const by = ((y / bs) | 0) * gw;
        for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
            const b = by + ((x / bs) | 0), L = (77 * d[i] + 150 * d[i + 1] + 29 * d[i + 2]) >> 8;
            hist[b * 32 + (L >> 3)]++; count[b]++;
        }
    }
    const thr = new Uint8Array(n);
    for (let b = 0; b < n; b++) {
        const want = count[b] * 0.82;
        let acc = 0, k = 0;
        for (; k < 32; k++) { acc += hist[b * 32 + k]; if (acc >= want) break; }
        thr[b] = Math.min(255, k << 3);
    }
    const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n), cnt = new Uint32Array(n);
    for (let y = 0; y < H; y++) {
        const by = ((y / bs) | 0) * gw;
        for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
            const b = by + ((x / bs) | 0), L = (77 * d[i] + 150 * d[i + 1] + 29 * d[i + 2]) >> 8;
            if (L >= thr[b]) { R[b] += d[i]; G[b] += d[i + 1]; B[b] += d[i + 2]; cnt[b]++; }
        }
    }
    const L = new Float32Array(n);
    for (let b = 0; b < n; b++) { const c = cnt[b] || 1; R[b] /= c; G[b] /= c; B[b] /= c; L[b] = 0.299 * R[b] + 0.587 * G[b] + 0.114 * B[b]; }
    // how bright the paper would be at each block, as light falls on a sheet (smoothly): a surface through the blocks,
    // the dark ones (a photo, a dark box: not paper) counting less and less at each round
    const P = lightSurface(L, gw, gh);
    // a block is paper when it is about as bright as the paper there, and not much darker than the blocks around it
    const ok = new Uint8Array(n), around = [];
    for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
            around.length = 0;
            for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
                const xx = x + i, yy = y + j;
                if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) around.push(L[yy * gw + xx]);
            }
            around.sort((a, b) => a - b);
            const top = around[Math.floor(around.length * 0.75)], b = y * gw + x;
            ok[b] = L[b] >= 0.72 * top && L[b] >= 0.7 * P[b] && L[b] > 35 ? 1 : 0;
        }
    }
    // what is not paper, one block wider (for black and white: pictures there are dotted, not traced)
    const picture = new Uint8Array(n);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        if (ok[y * gw + x]) continue;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
            const xx = x + i, yy = y + j;
            if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) picture[yy * gw + xx] = 1;
        }
    }
    const paper = ok.slice();
    // the blocks that are not paper get the color of the paper around them, ring by ring
    let left = 0;
    for (let b = 0; b < n; b++) if (!ok[b]) left++;
    for (let pass = 0; left && pass < gw + gh; pass++) {
        const now = ok.slice();
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
            const b = y * gw + x;
            if (ok[b]) continue;
            let r = 0, g = 0, bl = 0, c = 0;
            for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
                const xx = x + i, yy = y + j;
                if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
                const k = yy * gw + xx;
                if (ok[k]) { r += R[k]; g += G[k]; bl += B[k]; c++; }
            }
            if (c) { R[b] = r / c; G[b] = g / c; B[b] = bl / c; now[b] = 1; left--; }
        }
        ok.set(now);
    }
    // smooth, so the paper's color changes as gently as light does
    for (const A of [R, G, B]) {
        for (let pass = 0; pass < 2; pass++) {
            const t = A.slice();
            for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
                let s = 0, c = 0;
                for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
                    const xx = x + i, yy = y + j;
                    if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) { s += t[yy * gw + xx]; c++; }
                }
                A[y * gw + x] = s / c;
            }
        }
        for (let b = 0; b < n; b++) if (A[b] < 30) A[b] = 30;
    }
    return { bs: bs, gw: gw, gh: gh, R: R, G: G, B: B, picture: picture, ok: paper };
}
/* a smooth surface (x, y up to the third power) through the blocks' brightness, by least squares; at each of 6 rounds a
   block darker than the surface counts less (a photo, a table's dark cells: they are not the paper) */
function lightSurface(L, gw, gh) {
    const n = gw * gh, terms = 10, X = new Float64Array(n * terms), w = new Float64Array(n), P = new Float32Array(n);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const u = gw > 1 ? (2 * x) / (gw - 1) - 1 : 0, v = gh > 1 ? (2 * y) / (gh - 1) - 1 : 0, r = (y * gw + x) * terms;
        X[r] = 1; X[r + 1] = u; X[r + 2] = v; X[r + 3] = u * u; X[r + 4] = u * v; X[r + 5] = v * v;
        X[r + 6] = u * u * u; X[r + 7] = u * u * v; X[r + 8] = u * v * v; X[r + 9] = v * v * v;
    }
    // to start: the brighter half
    const sorted = Array.from(L).sort((a, b) => a - b), med = sorted[n >> 1];
    for (let b = 0; b < n; b++) w[b] = L[b] >= med ? 1 : 0.05;
    for (let round = 0; round < 6; round++) {
        const A = new Float64Array(terms * terms), z = new Float64Array(terms);
        for (let b = 0; b < n; b++) {
            const r = b * terms, wb = w[b];
            if (!wb) continue;
            for (let i = 0; i < terms; i++) {
                const xi = X[r + i] * wb;
                z[i] += xi * L[b];
                for (let j = i; j < terms; j++) A[i * terms + j] += xi * X[r + j];
            }
        }
        for (let i = 0; i < terms; i++) { A[i * terms + i] += 1e-6; for (let j = 0; j < i; j++) A[i * terms + j] = A[j * terms + i]; }
        const c = solve(A, z, terms);
        if (!c) break;
        for (let b = 0; b < n; b++) {
            let v = 0;
            for (let i = 0; i < terms; i++) v += c[i] * X[b * terms + i];
            P[b] = v;
            const q = v > 1 ? L[b] / v : 1;   // 1: as bright as the paper; much less: not paper
            w[b] = q >= 0.92 ? 1 : q <= 0.7 ? 0.02 : 0.02 + 0.98 * (q - 0.7) / 0.22;
        }
    }
    return P;
}
/* A x = z by Gaussian elimination (n × n): x, or null */
function solve(A, z, n) {
    const M = new Float64Array(n * (n + 1));
    for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) M[i * (n + 1) + j] = A[i * n + j]; M[i * (n + 1) + n] = z[i]; }
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r * (n + 1) + c]) > Math.abs(M[p * (n + 1) + c])) p = r;
        if (Math.abs(M[p * (n + 1) + c]) < 1e-12) return null;
        if (p !== c) for (let j = 0; j <= n; j++) { const t = M[c * (n + 1) + j]; M[c * (n + 1) + j] = M[p * (n + 1) + j]; M[p * (n + 1) + j] = t; }
        for (let r = 0; r < n; r++) {
            if (r === c) continue;
            const f = M[r * (n + 1) + c] / M[c * (n + 1) + c];
            if (!f) continue;
            for (let j = c; j <= n; j++) M[r * (n + 1) + j] -= f * M[c * (n + 1) + j];
        }
    }
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = M[i * (n + 1) + n] / M[i * (n + 1) + i];
    return x;
}
/* each pixel divided by the paper's color there: the paper becomes white (255), ink keeps how dark it is */
function flatten(img, P) {
    const W = img.width, H = img.height, d = img.data, out = new Uint8ClampedArray(W * H * 4);
    const bs = P.bs, gw = P.gw, gh = P.gh;
    const rowR = new Float32Array(gw), rowG = new Float32Array(gw), rowB = new Float32Array(gw);
    const x0s = new Int32Array(W), fxs = new Float32Array(W);
    for (let x = 0; x < W; x++) {
        const gx = clamp((x + 0.5) / bs - 0.5, 0, gw - 1), x0 = Math.min(gw - 2, gx | 0);
        x0s[x] = Math.max(0, x0); fxs[x] = gw > 1 ? gx - x0s[x] : 0;
    }
    for (let y = 0; y < H; y++) {
        const gy = clamp((y + 0.5) / bs - 0.5, 0, gh - 1), y0 = Math.max(0, Math.min(gh - 2, gy | 0)), fy = gh > 1 ? gy - y0 : 0, y1 = gh > 1 ? y0 + 1 : y0;
        for (let x = 0; x < gw; x++) {
            const a = y0 * gw + x, b = y1 * gw + x;
            rowR[x] = P.R[a] + (P.R[b] - P.R[a]) * fy; rowG[x] = P.G[a] + (P.G[b] - P.G[a]) * fy; rowB[x] = P.B[a] + (P.B[b] - P.B[a]) * fy;
        }
        for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
            const x0 = x0s[x], x1 = gw > 1 ? x0 + 1 : x0, fx = fxs[x];
            const pr = rowR[x0] + (rowR[x1] - rowR[x0]) * fx, pg = rowG[x0] + (rowG[x1] - rowG[x0]) * fx, pb = rowB[x0] + (rowB[x1] - rowB[x0]) * fx;
            out[i] = d[i] * 255 / pr; out[i + 1] = d[i + 1] * 255 / pg; out[i + 2] = d[i + 2] * 255 / pb; out[i + 3] = 255;
        }
    }
    return out;
}
/* the tone curve: white from `white` up (the paper's grain gone), black at `black`, the middle a little darker */
function curve(black, white, gamma) {
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = v >= white ? 255 : v <= black ? 0 : 255 * Math.pow((v - black) / (white - black), gamma);
    return lut;
}
/* how dark the darkest ink is: the 1st percentile of brightness on the paper (a photo's shadows are not ink), at most
   110 (a page with no black keeps its grays). P: the paper's blocks (paperColor); W: the page's width */
function blackPoint(f, n, P, W) {
    const hist = new Uint32Array(256);
    let total = 0;
    if (P && W) {
        const H = n / W, col = new Int32Array(W);
        for (let x = 0; x < W; x++) col[x] = (x / P.bs) | 0;
        for (let y = 0; y < H; y++) {
            const by = ((y / P.bs) | 0) * P.gw;
            for (let x = 0, j = y * W * 4; x < W; x++, j += 4) {
                if (!P.ok[by + col[x]]) continue;
                hist[(77 * f[j] + 150 * f[j + 1] + 29 * f[j + 2]) >> 8]++; total++;
            }
        }
    } else {
        for (let j = 0; j < n * 4; j += 4) hist[(77 * f[j] + 150 * f[j + 1] + 29 * f[j + 2]) >> 8]++;
        total = n;
    }
    if (total < n * 0.05) return blackPoint(f, n);
    let acc = 0, want = total * 0.01, v = 0;
    for (; v < 256; v++) { acc += hist[v]; if (acc >= want) break; }
    return Math.min(110, v * 0.85);
}
/* black and white: a threshold for each place from the brightness around it (Sauvola), found at a smaller size */
function threshold(f, W, H) {
    const k0 = Math.max(1, Math.round(Math.min(W, H) / 700)), w = Math.max(1, Math.floor(W / k0)), h = Math.max(1, Math.floor(H / k0));
    const g = new Float64Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let s = 0;
        for (let j = 0; j < k0; j++) for (let i = 0, p = ((y * k0 + j) * W + x * k0) * 4; i < k0; i++, p += 4) s += (77 * f[p] + 150 * f[p + 1] + 29 * f[p + 2]) >> 8;
        g[y * w + x] = s / (k0 * k0);
    }
    // sums for the mean and the spread of any square (integral images)
    const S = new Float64Array((w + 1) * (h + 1)), Q = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
        let rs = 0, rq = 0;
        for (let x = 0; x < w; x++) {
            const v = g[y * w + x]; rs += v; rq += v * v;
            S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + rs;
            Q[(y + 1) * (w + 1) + x + 1] = Q[y * (w + 1) + x + 1] + rq;
        }
    }
    const r = Math.max(4, Math.round(Math.min(w, h) / 50)), T = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        const a = Math.max(0, y - r), b = Math.min(h, y + r + 1);
        for (let x = 0; x < w; x++) {
            const c = Math.max(0, x - r), e = Math.min(w, x + r + 1), n = (b - a) * (e - c);
            const s = S[b * (w + 1) + e] - S[a * (w + 1) + e] - S[b * (w + 1) + c] + S[a * (w + 1) + c];
            const q = Q[b * (w + 1) + e] - Q[a * (w + 1) + e] - Q[b * (w + 1) + c] + Q[a * (w + 1) + c];
            const m = s / n, sd = Math.sqrt(Math.max(0, q / n - m * m));
            T[y * w + x] = m * (1 + 0.22 * (sd / 128 - 1));
        }
    }
    const out = new Uint8Array(W * H);   // 1: black
    for (let y = 0; y < H; y++) {
        const ty = clamp((y + 0.5) / k0 - 0.5, 0, h - 1), y0 = Math.min(h - 1, ty | 0), y1 = Math.min(h - 1, y0 + 1), fy = ty - y0;
        for (let x = 0; x < W; x++) {
            const tx = clamp((x + 0.5) / k0 - 0.5, 0, w - 1), x0 = Math.min(w - 1, tx | 0), x1 = Math.min(w - 1, x0 + 1), fx = tx - x0;
            const t0 = T[y0 * w + x0] + (T[y0 * w + x1] - T[y0 * w + x0]) * fx, t1 = T[y1 * w + x0] + (T[y1 * w + x1] - T[y1 * w + x0]) * fx;
            const t = Math.min(212, t0 + (t1 - t0) * fy), p = (y * W + x) * 4, v = (77 * f[p] + 150 * f[p + 1] + 29 * f[p + 2]) >> 8;
            out[y * W + x] = v < t || v < 64 ? 1 : 0;
        }
    }
    // single black specks (dust, the paper's grain) away
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (!out[i]) continue;
        const nb = out[i - W - 1] + out[i - W] + out[i - W + 1] + out[i - 1] + out[i + 1] + out[i + W - 1] + out[i + W] + out[i + W + 1];
        if (nb === 0) out[i] = 0;
    }
    return out;
}
/* black and white: a photo or a picture on the page (the blocks that are not paper) in dots (Floyd–Steinberg), as a
   newspaper prints it: its shapes and shades stay, where a threshold would leave only outlines */
function dotPictures(bits, f, W, H, P) {
    const bs = P.bs, gw = P.gw;
    let any = 0;
    for (let b = 0; b < P.picture.length; b++) if (P.picture[b] && !P.ok[b]) { any = 1; break; }
    if (!any) return;
    const lut = curve(blackPoint(f, W * H, P, W), 236, 1);
    const e = new Float32Array(W * 2);   // the error carried to this row and the next
    for (let y = 0; y < H; y++) {
        const cur = (y & 1) * W, nxt = ((y + 1) & 1) * W;
        for (let x = 0; x < W; x++) e[nxt + x] = 0;
        const by = ((y / bs) | 0) * gw;
        for (let x = 0; x < W; x++) {
            if (!P.picture[by + ((x / bs) | 0)]) { e[cur + x] = 0; continue; }
            const p = (y * W + x) * 4, v = lut[(77 * f[p] + 150 * f[p + 1] + 29 * f[p + 2]) >> 8] + e[cur + x];
            const black = v < 128, err0 = v - (black ? 0 : 255);
            bits[y * W + x] = black ? 1 : 0;
            if (x + 1 < W) e[cur + x + 1] += err0 * 7 / 16;
            if (y + 1 < H) {
                if (x > 0) e[nxt + x - 1] += err0 * 3 / 16;
                e[nxt + x] += err0 * 5 / 16;
                if (x + 1 < W) e[nxt + x + 1] += err0 / 16;
            }
        }
    }
}
/**
 * A straightened page made clean: mode "color" (the paper white, shadows and the light's color away, the colors kept
 * and a little brighter), "gray", "bw" (black on white) or "original" (as it is). Returns new ImageData.
 */
function enhance(img, mode) {
    const W = img.width, H = img.height;
    if (mode === "original" || MODES.indexOf(mode) < 0) return imageData(W, H, new Uint8ClampedArray(img.data));
    return whiteFrame(clean(img, mode));
}
/* the outermost line of pixels of a clean page white: a sliver of the table caught along the sheet's edge goes */
function whiteFrame(img) {
    const W = img.width, H = img.height, d = img.data, b = Math.max(2, Math.round(Math.min(W, H) * 0.004));
    for (let y = 0; y < H; y++) {
        const edge = y < b || y >= H - b;
        for (let x = 0; x < W; x++) {
            if (!edge && x >= b && x < W - b) { x = W - b - 1; continue; }
            const i = (y * W + x) * 4;
            d[i] = d[i + 1] = d[i + 2] = 255;
        }
    }
    return img;
}
function clean(img, mode) {
    const W = img.width, H = img.height, n = W * H;
    const P = paperColor(img), f = flatten(img, P);
    const out = new Uint8ClampedArray(n * 4);
    if (mode === "bw") {
        const bits = threshold(f, W, H);
        dotPictures(bits, f, W, H, P);
        for (let i = 0, j = 0; i < n; i++, j += 4) { const v = bits[i] ? 0 : 255; out[j] = out[j + 1] = out[j + 2] = v; out[j + 3] = 255; }
        return imageData(W, H, out);
    }
    // the paper and its print: white paper, dark ink, a little more color; a photo on the page: its own tones kept
    const black = blackPoint(f, n, P, W), doc = curve(black, 236, 1.12), pic = curve(Math.min(black, 16), 248, 1);
    const row = new Float32Array(P.gw), gw = P.gw, gh = P.gh, bs = P.bs;
    for (let y = 0; y < H; y++) {
        // how much each place is a picture: the blocks' marks, between their middles
        const gy = clamp((y + 0.5) / bs - 0.5, 0, gh - 1), y0 = Math.min(gh - 1, gy | 0), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0;
        for (let x = 0; x < gw; x++) row[x] = P.picture[y0 * gw + x] + (P.picture[y1 * gw + x] - P.picture[y0 * gw + x]) * fy;
        for (let x = 0, j = y * W * 4; x < W; x++, j += 4) {
            const gx = clamp((x + 0.5) / bs - 0.5, 0, gw - 1), x0 = Math.min(gw - 1, gx | 0), x1 = Math.min(gw - 1, x0 + 1);
            const w = row[x0] + (row[x1] - row[x0]) * (gx - x0), d = 1 - w;
            if (mode === "gray") {
                const v = (77 * f[j] + 150 * f[j + 1] + 29 * f[j + 2]) >> 8;
                out[j] = out[j + 1] = out[j + 2] = doc[v] * d + pic[v] * w; out[j + 3] = 255;
                continue;
            }
            const r = doc[f[j]] * d + pic[f[j]] * w, g = doc[f[j + 1]] * d + pic[f[j + 1]] * w, b = doc[f[j + 2]] * d + pic[f[j + 2]] * w;
            const L = 0.299 * r + 0.587 * g + 0.114 * b, k = 1.2 - 0.15 * w;
            out[j] = L + (r - L) * k; out[j + 1] = L + (g - L) * k; out[j + 2] = L + (b - L) * k; out[j + 3] = 255;
        }
    }
    return imageData(W, H, out);
}
/** img turned by quarter turns clockwise (1: 90°, 2: 180°, 3: 270°). Returns new ImageData. */
function rotate(img, turns) {
    turns = ((Math.round(turns || 0) % 4) + 4) % 4;
    const W = img.width, H = img.height, src = new Uint32Array(img.data.buffer, img.data.byteOffset, W * H);
    if (!turns) return imageData(W, H, new Uint8ClampedArray(img.data));
    const w = turns % 2 ? H : W, h = turns % 2 ? W : H, out = new Uint32Array(w * h);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const v = src[y * W + x];
        if (turns === 1) out[x * w + (H - 1 - y)] = v;
        else if (turns === 2) out[(H - 1 - y) * w + (W - 1 - x)] = v;
        else out[(W - 1 - x) * w + y] = v;
    }
    return imageData(w, h, new Uint8ClampedArray(out.buffer));
}

/* ============================================================================================================
 * Files: JPEG and PNG, PDF, ZIP, a size to stay within
 * ============================================================================================================ */
function toBlob(c, type, quality) {
    if (c.convertToBlob) return c.convertToBlob({ type: type, quality: quality });
    return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(err("The picture could not be made", "encode"))), type, quality));
}
/** ImageData as a file: type "image/jpeg" (quality 0..1) or "image/png". Returns a Blob. */
async function encode(img, type, quality) {
    const s = surface(img.width, img.height);
    s.x.putImageData(typeof ImageData === "function" && img instanceof ImageData ? img : new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    return toBlob(s.c, type || "image/jpeg", quality == null ? DEFAULTS.quality : quality);
}
const bytesOf = async (b) => new Uint8Array(await b.arrayBuffer());
async function deflate(bytes) {
    if (typeof CompressionStream !== "function") throw err("This browser cannot compress", "deflate");
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}
/* the number of color components of a JPEG (its frame header): 1 gray, 3 color, 4 CMYK */
function jpegComponents(b) {
    for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        const len = (b[i + 2] << 8) | b[i + 3];
        if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) return b[i + 9];
        i += 2 + len;
    }
    return 3;
}
/* a page of a PDF: its size in points for a picture of w × h pixels. paper: "auto" (A4 or Letter when the picture is that
   shape, else as wide as A4), a size ("a4"…, turned as the picture is), or "fit" (the picture's own size at dpi) */
function pageBox(w, h, paper, dpi) {
    const land = w > h, pt = (mm) => mm / 25.4 * 72;
    let name = PAPERS[paper] ? paper : "";
    if (paper === "fit") return { w: w / (dpi || 200) * 72, h: h / (dpi || 200) * 72 };
    if (paper === "none") { const pw = pt(land ? PAPERS.a4[1] : PAPERS.a4[0]); return { w: pw, h: pw * h / w }; }   // as measured: its own shape
    if (!name) {
        name = paperOf(w / h, 0.03);
        if (!name) { const pw = pt(land ? PAPERS.a4[1] : PAPERS.a4[0]); return { w: pw, h: pw * h / w }; }   // its own shape, as wide as A4
    }
    const s = PAPERS[name];
    return land ? { w: pt(s[1]), h: pt(s[0]) } : { w: pt(s[0]), h: pt(s[1]) };
}
function pdfString(s) {
    s = String(s || "");
    if (/^[\x20-\x7e]*$/.test(s)) return "(" + s.replace(/([\\()])/g, "\\$1") + ")";
    let hex = "FEFF";
    for (let i = 0; i < s.length; i++) hex += ("000" + s.charCodeAt(i).toString(16).toUpperCase()).slice(-4);
    return "<" + hex + ">";
}
/**
 * A PDF of pictures, one a page: pages = [{ jpeg: bytes } | { bits: deflated 1-bit rows (1 white), …,
 * width, height (pixels), box: { w, h } (points) }]; o = { title }. Returns a Blob.
 */
function pdfFile(pages, o) {
    o = o || {};
    const enc = new TextEncoder(), parts = [], offsets = [];
    let size = 0;
    const put = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); size += b.length; };
    const n = pages.length, total = 3 + n * 3;
    const obj = (id, body, stream) => {
        offsets[id] = size;
        put(id + " 0 obj\n" + body);
        if (stream) { put("\nstream\n"); put(stream); put("\nendstream"); }
        put("\nendobj\n");
    };
    put("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
    const kids = pages.map((p, i) => (4 + i * 3) + " 0 R").join(" ");
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, "<< /Type /Pages /Kids [" + kids + "] /Count " + n + " >>");
    const d = new Date(), z = (v) => ("0" + v).slice(-2);
    const date = "D:" + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds());
    obj(3, "<< /Producer " + pdfString("OpenLibs Document Scanner " + APP.version) + " /Creator " + pdfString("openlibs.dev") +
        (o.title ? " /Title " + pdfString(o.title) : "") + " /CreationDate (" + date + ") >>");
    pages.forEach((p, i) => {
        const id = 4 + i * 3, w = p.box.w, h = p.box.h;
        // the picture fills the page as large as it fits, in the middle
        const k = Math.min(w / p.width, h / p.height), iw = p.width * k, ih = p.height * k, x = (w - iw) / 2, y = (h - ih) / 2;
        const f = (v) => (Math.round(v * 100) / 100).toString();
        const content = enc.encode("q " + f(iw) + " 0 0 " + f(ih) + " " + f(x) + " " + f(y) + " cm /Im0 Do Q");
        obj(id, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + f(w) + " " + f(h) + "] /Resources << /XObject << /Im0 " + (id + 1) + " 0 R >> /ProcSet [/PDF /ImageB /ImageC] >> /Contents " + (id + 2) + " 0 R >>");
        if (p.jpeg) {
            const c = jpegComponents(p.jpeg), cs = c === 1 ? "/DeviceGray" : c === 4 ? "/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]" : "/DeviceRGB";
            obj(id + 1, "<< /Type /XObject /Subtype /Image /Width " + p.width + " /Height " + p.height + " /ColorSpace " + cs + " /BitsPerComponent 8 /Filter /DCTDecode /Length " + p.jpeg.length + " >>", p.jpeg);
        } else {
            obj(id + 1, "<< /Type /XObject /Subtype /Image /Width " + p.width + " /Height " + p.height + " /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode /Length " + p.bits.length + " >>", p.bits);
        }
        obj(id + 2, "<< /Length " + content.length + " >>", content);
    });
    const xref = size;
    let table = "xref\n0 " + (total + 1) + "\n0000000000 65535 f \n";
    for (let i = 1; i <= total; i++) table += ("000000000" + (offsets[i] || 0)).slice(-10) + " 00000 n \n";
    put(table + "trailer\n<< /Size " + (total + 1) + " /Root 1 0 R /Info 3 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
    return new Blob(parts, { type: "application/pdf" });
}
/* a black-and-white page as 1-bit rows (1: white), deflated: a page of text in tens of kilobytes */
async function bitsOf(img) {
    const W = img.width, H = img.height, d = img.data, row = (W + 7) >> 3, out = new Uint8Array(row * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        if ((77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2]) >> 8 >= 128) out[y * row + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return deflate(out);
}
const CRC = (function () { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/** Files in one ZIP (stored: pictures and PDFs are compressed already): files = [{ name, blob }]. Returns a Blob. */
async function zip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
        const name = enc.encode(f.name), data = f.data || (await bytesOf(f.blob)), crc = crc32(data);
        const head = new DataView(new ArrayBuffer(30));
        head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
        head.setUint16(10, time, true); head.setUint16(12, date, true); head.setUint32(14, crc, true);
        head.setUint32(18, data.length, true); head.setUint32(22, data.length, true); head.setUint16(26, name.length, true);
        parts.push(new Uint8Array(head.buffer), name, data);
        const c = new DataView(new ArrayBuffer(46));
        c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
        c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
        c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
        central.push(new Uint8Array(c.buffer), name);
        offset += 30 + name.length + data.length;
    }
    const size = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: "application/zip" });
}

/* ----- making the files, within a size ----- */
/* a page (a Blob of a clean page) at a scale: { width, height, jpeg | png | bits } for the format */
async function renderPage(page, format, scale, quality) {
    const d = await drawable(page.blob);
    try {
        const w = Math.max(1, Math.round(d.width * scale)), h = Math.max(1, Math.round(d.height * scale));
        const s = surface(w, h);
        s.x.fillStyle = "#ffffff"; s.x.fillRect(0, 0, w, h);
        s.x.imageSmoothingEnabled = true; s.x.imageSmoothingQuality = "high";
        s.x.drawImage(d.source, 0, 0, w, h);
        const out = { width: w, height: h, natural: { width: d.width, height: d.height } };
        // a browser that cannot compress (no CompressionStream) puts a black-and-white page in as a JPEG, like the others
        if (page.mode === "bw" && format === "pdf" && typeof CompressionStream === "function") out.bits = await bitsOf(s.x.getImageData(0, 0, w, h));
        else if (format === "png") out.png = await bytesOf(await toBlob(s.c, "image/png"));
        else out.jpeg = await bytesOf(await toBlob(s.c, "image/jpeg", quality));
        return out;
    } finally { d.done(); }
}
async function build(pages, o, scale, quality) {
    const done = [];
    for (let i = 0; i < pages.length; i++) {
        done.push(await renderPage(pages[i], o.format, scale, quality));
        if (o.onProgress) o.onProgress((i + 1) / pages.length);
    }
    if (o.format === "pdf") {
        const blob = pdfFile(done.map((p) => Object.assign(p, { box: pageBox(p.natural.width, p.natural.height, o.paper, o.dpi) })), { title: o.title });
        return { files: [{ name: o.name + ".pdf", blob: blob }], bytes: blob.size };
    }
    const ext = o.format === "png" ? "png" : "jpg", type = o.format === "png" ? "image/png" : "image/jpeg";
    const files = done.map((p, i) => ({ name: o.name + (done.length > 1 ? "-" + (i + 1) : "") + "." + ext, blob: new Blob([p.png || p.jpeg], { type: type }) }));
    return { files: files, bytes: files.reduce((s, f) => s + f.blob.size, 0) };
}
/* the largest result within max bytes: a lower JPEG quality first (down to 0.45), then fewer pixels */
async function within(make, max, quality, lossy, minScale) {
    let r = await make(1, quality);
    const out = (res, q, s) => Object.assign(res, { quality: q, scale: s, fitted: q !== quality || s !== 1, over: max > 0 && res.bytes > max });
    if (!max || r.bytes <= max) return out(r, quality, 1);
    let q = quality, s = 1, best = null;
    if (lossy && quality > 0.45) {
        let lo = 0.45, hi = quality;
        const low = await make(1, lo);
        if (low.bytes <= max) {
            best = { r: low, q: lo };
            for (let i = 0; i < 4; i++) {
                const mid = (lo + hi) / 2, m = await make(1, mid);
                if (m.bytes <= max) { best = { r: m, q: mid }; lo = mid; } else hi = mid;
            }
            return out(best.r, Math.round(best.q * 100) / 100, 1);
        }
        q = lo; r = low;
    }
    for (let round = 0; round < 6 && r.bytes > max && s > minScale; round++) {
        s = Math.max(minScale, s * Math.min(0.92, Math.sqrt(max / r.bytes) * 0.97));
        r = await make(s, q);
    }
    return out(r, q, Math.round(s * 1000) / 1000);
}
/**
 * Makes the files of clean pages: pages = [Blob | { blob, mode }] (what scanPage returns; mode "bw" pages go into a PDF
 * as 1-bit pictures: small and sharp); o = { format: "pdf" | "jpeg" | "png", name ("scan"), title, paper ("auto": the
 * PDF's page size), dpi, quality (0.85), maxBytes (0: no limit; a PDF as a whole, a picture each), onProgress(0..1) }.
 * Returns { files: [{ name, blob }], bytes, quality, scale, fitted (made smaller to fit), over (still larger) }.
 */
async function saveHere(pages, o) {
    o = Object.assign({}, DEFAULTS, { name: "scan" }, o || {});
    // the progress only grows: the first try up to 85 %, each further try (a smaller file) a step closer to the end
    const report = o.onProgress;
    let tries = 0, shown = 0;
    const tell = (p) => { if (report && p > shown) { shown = p; report(Math.min(1, p)); } };
    if (FORMATS.indexOf(o.format) < 0) o.format = "pdf";
    const list = (pages || []).map((p) => (typeof Blob !== "undefined" && p instanceof Blob ? { blob: p, mode: "" } : { blob: p.blob, mode: p.mode || "" }));
    if (!list.length) throw err("No pages", "pages");
    const max = Math.max(0, Number(o.maxBytes) || 0), minScale = 0.25;
    if (o.format === "pdf") {
        const lossy = list.some((p) => p.mode !== "bw");
        const r = await within((s, q) => {
            const t = tries++;
            const one = Object.assign({}, o, { onProgress: (p) => tell(t ? 0.85 + 0.15 * (1 - Math.pow(0.6, t - 1 + p)) : 0.85 * p) });
            return build(list, one, s, q);
        }, max, o.quality, lossy, minScale);
        tell(1);
        return r;
    }
    // pictures: each within the size
    const files = [];
    let worst = { quality: o.quality, scale: 1, fitted: false, over: false };
    for (let i = 0; i < list.length; i++) {
        const one = Object.assign({}, o, { name: o.name + (list.length > 1 ? "-" + (i + 1) : ""), onProgress: null });
        const r = await within((s, q) => build([list[i]], one, s, q), max, o.quality, o.format === "jpeg", minScale);
        files.push(r.files[0]);
        if (r.fitted) worst = { quality: Math.min(worst.quality, r.quality), scale: Math.min(worst.scale, r.scale), fitted: true, over: worst.over || r.over };
        tell((i + 1) / list.length);
    }
    return Object.assign({ files: files, bytes: files.reduce((s, f) => s + f.blob.size, 0) }, worst);
}

/* ============================================================================================================
 * The steps a page goes through, here (in the worker, or in the page without one)
 * ============================================================================================================ */
async function detectHere(src) {
    if (isPixels(src)) {
        const f = Math.ceil(Math.max(src.width, src.height) / WORK);
        const g = Math.ceil(Math.max(src.width, src.height) / FINE);
        return findSheet(shrink(src, f), g < f ? shrink(src, g) : null, src.width, src.height);
    }
    const d = await drawable(src);
    try {
        const small = pixelsOf(d, WORK), fine = Math.max(d.width, d.height) > WORK * 1.2 ? pixelsOf(d, FINE) : null;
        return findSheet(small, fine, d.width, d.height);
    } finally { d.done(); }
}
/* the pixels of the picture for a page, and the size of the picture its corners are given in */
async function source(src) {
    if (isPixels(src)) return { img: src, width: src.width, height: src.height };
    const d = await drawable(src);
    try { return { img: pixelsOf(d, MAX_PICTURE), width: d.width, height: d.height }; } finally { d.done(); }
}
/**
 * One page from a photo: o = { corners ([tl, tr, br, bl] in the photo's pixels; none: found by detect, or the whole
 * picture), paper ("auto"), mode ("color"), rotate (quarter turns), maxSize (the longer side, 4400), width / height,
 * type ("image/jpeg"; "image/png" for mode "bw"; "pixels"), quality (0.92) }. Returns a Blob (or ImageData for "pixels").
 */
async function scanHere(src, o) {
    o = Object.assign({ paper: "auto", mode: DEFAULTS.mode, rotate: 0, type: "", quality: 0.92 }, o || {});
    if (!o.type) o.type = o.mode === "bw" ? "image/png" : "image/jpeg";   // black and white: sharp and small as PNG
    const s = await source(src);
    let corners = o.corners;
    if (!corners || corners.length !== 4) corners = (await detectHere(s.img)).corners;
    const k = s.img.width / s.width;   // the picture may have been scaled down to MAX_PICTURE
    const c = corners.map((p) => ({ x: p.x * k, y: p.y * k }));
    let page = straightenPixels(s.img, c, { paper: o.paper, maxSize: o.maxSize, width: o.width, height: o.height, photoWidth: s.img.width, photoHeight: s.img.height });
    page = enhance(page, o.mode);
    if (o.rotate) page = rotate(page, o.rotate);
    if (o.type === "pixels") return page;
    return encode(page, o.type, o.quality);
}

/* ----- the worker: the same steps away from the page ----- */
/** The steps as they run in this thread (the worker runs these): { detect, scanPage, save, findSheet }. */
const here = { detect: detectHere, scanPage: scanHere, save: saveHere, findSheet: findSheet };
/* two workers: "work" for the pages (finding, straightening, cleaning, files) and "live" for the camera's frames, so
   the live outline of the sheet never waits behind a page being made */
const lanes = {};
let workerBroken = false, workerOff = false, jobId = 0;
const jobs = new Map();
function startWorker(lane) {
    lane = lane || "work";
    if (IN_WORKER || workerOff || workerBroken || typeof Worker !== "function") return null;
    if (lanes[lane]) return lanes[lane];
    let w;
    try { w = new Worker(new URL("./document-scanner_worker.js", import.meta.url), { type: "module" }); }
    catch (_) { workerBroken = true; return null; }   // e.g. this file comes from another site (a CDN)
    w.onmessage = function (e) {
        const d = e.data || {}, job = jobs.get(d.id);
        if (!job) return;
        if (d.progress != null) { if (job.progress) job.progress(d.progress); return; }
        jobs.delete(d.id);
        if (d.ok) job.resolve(d.result); else job.reject(err(d.error || "worker", d.code));
    };
    w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); dropWorker(); };
    lanes[lane] = w;
    return w;
}
function stopWorkers() { Object.keys(lanes).forEach((k) => { try { lanes[k].terminate(); } catch (_) {} delete lanes[k]; }); }
/* a worker could not start (its file is missing, the site forbids it): the jobs go to the page */
function dropWorker() {
    workerBroken = true;
    stopWorkers();
    const left = Array.from(jobs.values());
    jobs.clear();
    left.forEach((job) => job.again());
}
/** Whether the work runs in a worker (true: when the page can start one; false: in the page). */
function useWorker(on) { workerOff = on === false; if (workerOff) stopWorkers(); return !workerOff; }
/* a step in the worker of lane ("work"; "live": the camera's frames), or here; transfer: buffers moved to the worker
   (then not run again here: a camera frame) */
function run(op, args, transfer, progress, lane) {
    const w = startWorker(lane);
    if (!w) return here[op].apply(null, args);
    return new Promise(function (resolve, reject) {
        const id = ++jobId;
        jobs.set(id, {
            resolve: resolve, reject: reject, progress: progress,
            again: () => (transfer && transfer.length ? resolve(null) : Promise.resolve().then(() => here[op].apply(null, args)).then(resolve, reject))
        });
        try { w.postMessage({ id: id, op: op, args: args }, transfer || []); }
        catch (e) { jobs.delete(id); Promise.resolve().then(() => here[op].apply(null, args)).then(resolve, reject); }
    });
}
/* what the page can pass to the worker as it is (an element is read here first) */
async function portable(src) {
    if (isPixels(src) || (typeof Blob !== "undefined" && src instanceof Blob) || typeof src === "string") return src;
    if (typeof ImageBitmap !== "undefined" && src instanceof ImageBitmap) return src;
    return pixels(src, MAX_PICTURE);
}

/**
 * Finds the sheet of paper in a picture (Blob or File, <img>, <canvas>, <video>, ImageBitmap, ImageData, an address).
 * Returns { found, corners: [tl, tr, br, bl] (in the picture's pixels), score (0..1), width, height }; not found:
 * the corners of the whole picture (a scan or a screenshot is a page as it is).
 */
async function detect(src) { return run("detect", [await portable(src)]); }
/**
 * Straightens the sheet: corners in the picture's pixels; o = { paper ("auto"), maxSize, width, height }.
 * Returns ImageData (in the page).
 */
async function straighten(src, corners, o) {
    const s = await source(src), k = s.img.width / s.width;
    return straightenPixels(s.img, corners.map((p) => ({ x: p.x * k, y: p.y * k })), Object.assign({}, o, { photoWidth: s.img.width, photoHeight: s.img.height }));
}
/**
 * One clean page from a photo, in one step (in the worker): o = { corners (none: found here), paper, mode ("color"),
 * rotate (quarter turns), maxSize, width, height, type ("image/jpeg"; for mode "bw" "image/png"; "pixels": ImageData), quality }.
 */
async function scanPage(src, o) { return run("scanPage", [await portable(src), o || {}]); }
/** The files of clean pages (see saveHere for the options): { files: [{ name, blob }], bytes, quality, scale, fitted, over }. */
async function save(pages, o) {
    o = Object.assign({}, o || {});
    const progress = o.onProgress;
    delete o.onProgress;   // a function cannot go to the worker: its progress comes back as messages
    return run("save", [pages, o], null, progress);
}
/** What this browser can do: { camera, worker, still (the camera's own photos), pdf (CompressionStream for 1-bit pages) }. */
function support() {
    const m = typeof navigator !== "undefined" && navigator.mediaDevices;
    return {
        camera: !!(m && m.getUserMedia) && (typeof isSecureContext === "undefined" || isSecureContext),
        worker: typeof Worker === "function",
        still: typeof ImageCapture === "function",
        pdf: typeof CompressionStream === "function"
    };
}

/* ============================================================================================================
 * The camera
 * ============================================================================================================ */
function media() { return (typeof navigator !== "undefined" && navigator.mediaDevices) || null; }
/** The cameras of the device: [{ id, label, facing }] (their names show once the camera is allowed). */
async function cameras() {
    const m = media();
    if (!m || !m.enumerateDevices) return [];
    const list = await m.enumerateDevices();
    return list.filter((d) => d.kind === "videoinput").map((d) => ({
        id: d.deviceId, label: d.label || "",
        facing: /back|rear|environment|задн|тыл|трас|arri|hinten|arrière|trasera|traseira|posteriore/i.test(d.label) ? "environment" : /front|user|face|фронт|перед|vorn|avant|frontal|anteriore/i.test(d.label) ? "user" : ""
    }));
}
/**
 * Starts a camera in a <video> (muted, inline): o = { facing: "environment" | "user", deviceId, width, height }.
 * Resolves to { stream, track, video, deviceId, facing, mirrored, torchSupported, torch(on), zoomRange, zoom(v), stop() };
 * rejects with the browser's error (NotAllowedError — not allowed; NotFoundError — no camera; NotReadableError —
 * another app holds it; SecurityError — not a secure page).
 */
async function camera(video, o) {
    o = Object.assign({ facing: "environment", deviceId: "", width: 2560, height: 1440 }, o || {});
    const m = media();
    if (!m || !m.getUserMedia) throw Object.assign(new Error("This browser has no camera access"), { name: "NotSupportedError" });
    const size = { width: { ideal: o.width }, height: { ideal: o.height } };
    const want = o.deviceId ? Object.assign({ deviceId: { exact: o.deviceId } }, size) : Object.assign({ facingMode: { ideal: o.facing || "environment" } }, size);
    let stream;
    try { stream = await m.getUserMedia({ video: want, audio: false }); }
    catch (e) {
        if (e && (e.name === "OverconstrainedError" || e.name === "ConstraintNotSatisfiedError")) stream = await m.getUserMedia({ video: true, audio: false });
        else throw e;
    }
    const track = stream.getVideoTracks()[0];
    const caps = () => { try { return (track.getCapabilities && track.getCapabilities()) || {}; } catch (_) { return {}; } };
    const settings = () => { try { return (track.getSettings && track.getSettings()) || {}; } catch (_) { return {}; } };
    try { const f = caps().focusMode; if (f && f.indexOf("continuous") >= 0) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (_) {}
    if (video) {
        video.muted = true; video.playsInline = true; video.setAttribute("playsinline", ""); video.setAttribute("muted", "");
        video.srcObject = stream;
        try { await video.play(); } catch (_) {}
        if (!video.videoWidth) await new Promise((ok) => { const t = setTimeout(ok, 3000); video.addEventListener("loadedmetadata", () => { clearTimeout(t); ok(); }, { once: true }); });
    }
    let torchOn = false;
    return {
        stream: stream, track: track, video: video || null,
        get deviceId() { return settings().deviceId || ""; },
        get facing() { return settings().facingMode || ""; },
        get mirrored() { const f = settings().facingMode; return f === "user" || (!f && /front|user|face/i.test(track.label || "")); },
        get torchSupported() { return !!caps().torch; },
        get torchOn() { return torchOn; },
        async torch(on) { await track.applyConstraints({ advanced: [{ torch: !!on }] }); torchOn = !!on; return torchOn; },
        get zoomRange() { const z = caps().zoom; return z && z.max > z.min ? { min: z.min, max: z.max, step: z.step || 0.1, value: settings().zoom || z.min } : null; },
        async zoom(v) { await track.applyConstraints({ advanced: [{ zoom: Number(v) }] }); },
        stop() {
            stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
            if (video && video.srcObject === stream) video.srcObject = null;
        }
    };
}
/**
 * The camera's sharpest picture: its own still photo where the browser gives one (ImageCapture: the full sensor), else
 * the frame of the video. cam: what camera() returned (or a <video>). Returns a Blob (JPEG).
 */
async function capture(cam, o) {
    o = Object.assign({ still: true, quality: 0.95 }, o || {});
    const video = cam && cam.video !== undefined ? cam.video : cam;
    const track = cam && cam.track;
    if (o.still && track && typeof ImageCapture === "function" && track.readyState === "live") {
        try {
            const ic = new ImageCapture(track);
            let settings = {};
            try { const pc = await ic.getPhotoCapabilities(); if (pc && pc.imageWidth && pc.imageWidth.max) settings = { imageWidth: pc.imageWidth.max, imageHeight: pc.imageHeight.max }; } catch (_) {}
            const blob = await ic.takePhoto(settings);
            const vw = video && video.videoWidth || 0;
            // a still smaller than the video (some cameras): the video frame is the better picture
            if (blob && blob.size) {
                const d = await drawable(blob);
                const big = Math.max(d.width, d.height); d.done();
                if (big >= Math.max(vw, video && video.videoHeight || 0)) return blob;
            }
        } catch (_) { /* this camera gives no still: the video frame */ }
    }
    if (!video || !video.videoWidth) throw err("The camera shows nothing yet", "camera");
    const s = surface(video.videoWidth, video.videoHeight);
    s.x.drawImage(video, 0, 0);
    return toBlob(s.c, "image/jpeg", o.quality);
}
/**
 * Watches the frames of a <video> for the sheet until stop(): o = { onSheet({ found, corners, score, steady, hold (0..1:
 * how long the sheet has held still, of steadyMs), taken (onSteady came for this sheet), width, height }),
 * onSteady(sheet) (the sheet held still for steadyMs: take the picture), onError(e), interval (ms, 150), size (the
 * frame's longer side looked at, 480), steadyMs (900) }. Corners are in the video's pixels, smoothed between frames.
 * onSteady comes once until the sheet moves or goes away (or rearm()); took() tells that a picture was taken another
 * way (a button), so onSteady waits for the next sheet too. The frames are looked at in a worker of their own.
 * Returns { stop(), pause(), resume(), rearm(), took(), running }.
 */
function track(video, o) {
    o = Object.assign({ onSheet: null, onSteady: null, interval: 150, size: 480, steadyMs: 900 }, o || {});
    let running = true, paused = false, timer = 0, s = null, smooth = null, anchor = null, since = 0, fired = null, misses = 0;
    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    function next(ms) { if (running) { clearTimeout(timer); timer = setTimeout(tick, ms); } }
    const moved = (a, b) => (a && b ? Math.max.apply(null, a.map((p, i) => dist(p, b[i]))) : Infinity);
    async function tick() {
        if (!running) return;
        if (paused || video.readyState < 2 || !video.videoWidth || (typeof document !== "undefined" && document.hidden)) { next(250); return; }
        const t0 = now();
        try {
            const vw = video.videoWidth, vh = video.videoHeight, k = Math.min(1, o.size / Math.max(vw, vh));
            const w = Math.round(vw * k), h = Math.round(vh * k);
            if (!s || s.c.width !== w || s.c.height !== h) s = surface(w, h);
            s.x.drawImage(video, 0, 0, w, h);
            const img = s.x.getImageData(0, 0, w, h);
            const r = await run("findSheet", [img, null, vw, vh], [img.data.buffer], null, "live");
            if (!running || paused || !r) { next(o.interval); return; }
            const diag = Math.hypot(vw, vh);
            if (r.found) {
                misses = 0;
                // a small change: smoothed (the corners do not tremble); a jump: the new place as it is
                if (smooth && moved(smooth, r.corners) < 0.06 * diag) smooth = smooth.map((p, i) => ({ x: p.x * 0.45 + r.corners[i].x * 0.55, y: p.y * 0.45 + r.corners[i].y * 0.55 }));
                else smooth = r.corners;
                // still: no corner further than 2.5 % of the frame's diagonal from where the stillness began
                if (moved(anchor, smooth) > 0.025 * diag) { anchor = smooth; since = now(); }
                // taken once: again when the sheet has gone 8 % away from there (the next page laid down)
                if (fired && moved(fired, smooth) > 0.08 * diag) fired = null;
            } else if (++misses >= 3) { smooth = null; anchor = null; fired = null; }
            const hold = smooth ? Math.min(1, (now() - since) / o.steadyMs) : 0;
            const sheet = { found: !!smooth, corners: smooth || fullFrame(vw, vh), score: r.score, steady: hold >= 1, hold: fired ? 0 : hold, taken: !!fired, width: vw, height: vh };
            if (o.onSheet) o.onSheet(sheet);
            if (sheet.steady && !fired && o.onSteady) { fired = smooth; o.onSteady(sheet); }
        } catch (e) { if (o.onError) o.onError(e); }
        next(Math.max(o.interval, (lanes.live ? 0 : (now() - t0) * 1.2)));
    }
    next(0);
    return {
        stop() { running = false; clearTimeout(timer); },
        pause() { paused = true; },
        resume() { paused = false; since = now(); next(0); },
        rearm() { fired = null; since = now(); },
        took() { if (smooth) fired = smooth; since = now(); },
        get running() { return running && !paused; }
    };
}

const DocumentScanner = {
    APP, MODES, PAPERS, FORMATS, DEFAULTS, support, useWorker, pixels, detect, findSheet, orderCorners, fullFrame, aspect,
    paperOf, straighten, enhance, rotate, scanPage, encode, save, zip, cameras, camera, capture, track, here
};
export default DocumentScanner;
export {
    APP, MODES, PAPERS, FORMATS, DEFAULTS, support, useWorker, pixels, detect, findSheet, orderCorners, fullFrame, aspect,
    paperOf, straighten, enhance, rotate, scanPage, encode, save, zip, cameras, camera, capture, track, here
};
