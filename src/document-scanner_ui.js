/*!
 * document-scanner_ui — the Document-Scanner PAGE: binds the markup of the page to document-scanner.js: the camera (the
 * sheet outlined live, the picture taken by itself once the sheet holds still, the flashlight, another camera), photos
 * and PDFs opened, dropped or pasted, the pages (their order by dragging, turned, their corners moved by a finger with a
 * magnifier, each its own mode if wanted) and the file: one PDF, or JPEG / PNG pictures, within a size. What every app
 * has (texts, intro, help, journal, undo/redo, autosave, shortcuts, footer, a file another app passes) comes from
 * App-Kit.
 *
 *   init({ lang, mount, template }) -> Promise<App-Kit app>      mount: where the app goes when the page does not hold it yet
 *
 * The state (the settings and the pages: which photo, its corners, turn and mode) is the single source of truth and
 * what undo / redo step through; the photos themselves and the clean pages made of them are kept beside it, by id, so a
 * step back costs nothing. Opening a PDF loads pdf-editor (the page's import map), a picture this browser cannot open
 * (HEIC on a computer, TIFF…) ImageMagick (image-forge), only then. License: MIT.
 */
import { Modal } from "bootstrap";
import { createApp } from "@openlibsdev/app-kit";
import { saveFile, decodeImage } from "@openlibsdev/image-forge";
import { offerFile } from "@openlibsdev/app-kit/shared/share.js";
import { saveWork, loadWork, clearWork } from "@openlibsdev/app-kit/shared/autosave.js";
import DocumentScanner, { APP } from "./document-scanner.js";

const DS = DocumentScanner;
const $ = (id) => document.getElementById(id);
const SLUG = "document-scanner";
const KEY = "ol-document-scanner";               // this browser: the settings and the camera chosen
const PHOTO = (id) => SLUG + "/photo/" + id;      // a photo of the pages, kept in this browser for "Restore unsaved work"
const MAX_PAGES = 200, MAX_PDF_PAGES = 100, THUMB = 360, KEEP_RENDERS = 24, HIT = 34;
const SIZES = [100e3, 200e3, 300e3, 500e3, 1e6, 2e6, 3e6, 5e6, 10e6, 20e6];
const PAPERS = ["auto", "a4", "a5", "letter", "legal", "none"];
const SETTINGS = ["mode", "paper", "auto", "sound", "format", "max", "quality"];
const MODE_ICON = { color: "bi-palette", gray: "bi-circle-half", bw: "bi-file-earmark-text", original: "bi-image" };
const MODE_NAME = { color: "modeColor", gray: "modeGray", bw: "modeBw", original: "modeOriginal" };
const CORNER_NAME = ["cornerTl", "cornerTr", "cornerBr", "cornerBl"];

let app = null, lang = "en";
let state = null;                  // set below, once the helpers it needs are there
let cameraId = "";                 // the camera chosen ("" = the back one)
const photos = new Map();          // photo id -> { blob, w, h, name, url }
const stored = new Set();          // the photos kept in this browser already (autosave)
let previous = [];                 // the photos of the work a visit before kept (they go once this visit's work is kept)
let restoreRec = null;             // that work, offered on the start screen
const renders = new Map();         // a page as made: keyOf(page) -> { blob, thumb, url, used }
const making = new Map();          // keyOf(page) -> the promise of the page being made
const fresh = new Set();           // pages just added (they flash once)
const t = (k, p) => (app ? app.t(k, p) : k);
const log = (level, msg) => { if (app) app.log(level, msg); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ----- the state ----- */
const okPage = (p) => p && typeof p.src === "string" && Array.isArray(p.corners) && p.corners.length === 4 &&
    p.corners.every((c) => c && isFinite(Number(c.x)) && isFinite(Number(c.y)));
function cleanPage(p) {
    return {
        id: String(p.id || uid()), src: String(p.src),
        corners: p.corners.map((c) => ({ x: Math.round(Number(c.x) * 10) / 10, y: Math.round(Number(c.y) * 10) / 10 })),
        rotate: ((Math.round(Number(p.rotate) || 0) % 4) + 4) % 4,
        mode: DS.MODES.indexOf(p.mode) >= 0 ? p.mode : "color",
        whole: !!p.whole      // no sheet was found in the photo: the whole picture is the page
    };
}
function norm(s) {
    s = s || {};
    return {
        mode: DS.MODES.indexOf(s.mode) >= 0 ? s.mode : "color",
        paper: PAPERS.indexOf(s.paper) >= 0 ? s.paper : "auto",
        auto: s.auto !== false, sound: s.sound !== false,
        format: DS.FORMATS.indexOf(s.format) >= 0 ? s.format : "pdf",
        max: clamp(Math.round(Number(s.max) || 0), 0, 2e9),
        quality: clamp(Math.round((Number(s.quality) || 85) / 5) * 5, 40, 100),
        name: typeof s.name === "string" ? s.name.slice(0, 120) : "",
        pages: Array.isArray(s.pages) ? s.pages.filter(okPage).slice(0, MAX_PAGES).map(cleanPage) : []
    };
}
state = norm({});
const pageIndex = (id) => state.pages.findIndex((p) => p.id === id);
const pageById = (id) => state.pages[pageIndex(id)] || null;

/* ----- this browser: the settings and the camera stay for the next visit (the pages: "Restore unsaved work") ----- */
function loadSaved() {
    try {
        const d = JSON.parse(localStorage.getItem(KEY) || "null");
        if (!d || typeof d !== "object") return;
        state = norm(Object.assign({}, d.settings || {}, { pages: [], name: "" }));
        cameraId = typeof d.camera === "string" ? d.camera : "";
    } catch (_) {}
}
function saveSettings() {
    try {
        const settings = {};
        SETTINGS.forEach((k) => { settings[k] = state[k]; });
        localStorage.setItem(KEY, JSON.stringify({ v: 1, settings: settings, camera: cameraId }));
    } catch (_) { /* full, or not allowed: the settings stay in this page */ }
}
/* one undo step after a finished change */
function done() { if (app) app.commit(); saveSettings(); }

/* ----- small helpers ----- */
function injectOwnCss() {
    if (document.querySelector('link[href$="document-scanner.css"]')) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL("./document-scanner.css", import.meta.url).href;
    document.head.appendChild(link);
}
const num = (n) => { try { return new Intl.NumberFormat(lang).format(n); } catch (_) { return String(n); } };
/* a size in bytes for people: KB below a million, MB above (1 MB = 1 000 000 bytes, as the limits of most sites) */
function sizeText(b) {
    const mb = b >= 1e6, v = mb ? b / 1e6 : Math.max(1, b / 1e3);
    let s;
    try { s = new Intl.NumberFormat(lang, { maximumFractionDigits: mb && v < 10 ? 1 : 0 }).format(v); } catch (_) { s = String(Math.round(v)); }
    return t(mb ? "sizeMB" : "sizeKB", { n: s });
}
function fmtTime(ms) {
    const d = new Date(ms);
    try {
        const today = new Date().toDateString() === d.toDateString();
        return new Intl.DateTimeFormat(lang, today ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" }).format(d);
    } catch (_) { return d.toLocaleString(); }
}
function part(root, f) { return root.querySelector('[data-f="' + f + '"]'); }
function setStatus(msg, level) {
    const s = $("dsStatus");
    if (!s) return;
    s.textContent = msg || "";
    s.className = "ds-status small" + (level === "error" ? " text-danger" : level === "warn" ? " text-warning-emphasis" : level === "ok" ? " text-success-emphasis" : " text-secondary");
}
function busy(on, text) {
    $("dsBusy").classList.toggle("d-none", !on);
    if (text) $("dsBusyText").textContent = text;
}
/* a file name without what a file name cannot hold */
function safeName(s, fallback) {
    const n = String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100).replace(/^[\s.]+|[\s.]+$/g, "");
    return n || fallback;
}
function stamp() {
    const d = new Date(), p = (n) => ("0" + n).slice(-2);
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + "-" + p(d.getMinutes());
}
const defaultName = () => t("defaultName", { date: stamp() });
const fileBase = () => safeName(state.name, safeName(defaultName(), "scan"));
const isPdf = (f) => /pdf/i.test(f.type || "") || /\.pdf$/i.test(f.name || "");
const isPicture = (f) => /^image\//i.test(f.type || "") || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(f.name || "");
function canvasBlob(c, type, q) { return new Promise((ok) => c.toBlob((b) => ok(b), type, q)); }

/* ----- the photos and the pages made of them ----- */
function addPhoto(blob, name, w, h) {
    const id = uid();
    photos.set(id, { blob: blob, w: w, h: h, name: name || "", url: "" });
    return id;
}
function newPage(src, corners, whole) {
    const p = cleanPage({ id: uid(), src: src, corners: corners, rotate: 0, mode: state.mode, whole: whole });
    state.pages.push(p);
    fresh.add(p.id);
    return p;
}
/* one job at a time in the worker; a job that is wanted at once (a page being looked at) goes first */
const queue = [];
let working = false;
function schedule(fn, first) {
    return new Promise((resolve, reject) => {
        const job = { fn: fn, resolve: resolve, reject: reject };
        if (first) queue.unshift(job); else queue.push(job);
        pump();
    });
}
async function pump() {
    if (working || !queue.length) return;
    working = true;
    const job = queue.shift();
    try { job.resolve(await job.fn()); } catch (e) { job.reject(e); }
    working = false;
    pump();
}
/* what a page looks like is made of these: the same key, the same page (it is made once) */
function keyOf(p) { return p.src + "|" + p.corners.map((c) => c.x + "," + c.y).join(";") + "|" + p.rotate + "|" + p.mode + "|" + state.paper; }
function wanted(key) { return (viewer && viewer.key === key) || state.pages.some((p) => keyOf(p) === key); }
/* the clean page: { blob, thumb } once made (null when it was changed again before its turn came) */
function make(p, first) {
    const key = keyOf(p), have = renders.get(key);
    if (have) { have.used = Date.now(); return Promise.resolve(have); }
    if (making.has(key)) return making.get(key);
    const page = { src: p.src, corners: p.corners, rotate: p.rotate, mode: p.mode }, paper = state.paper;
    const job = schedule(async () => {
        if (!wanted(key)) return null;
        const ph = photos.get(page.src);
        if (!ph) throw new Error("The photo of this page is gone");
        const blob = await DS.scanPage(ph.blob, { corners: page.corners, mode: page.mode, rotate: page.rotate, paper: paper });
        const r = { blob: blob, thumb: await thumbOf(blob), url: "", used: Date.now() };
        renders.set(key, r);
        prune();
        return r;
    }, first);
    making.set(key, job);
    job.then(() => { making.delete(key); }, () => { making.delete(key); });
    return job;
}
/* the pages made that no page shows any more: the latest few stay (undo), the rest go */
function prune() {
    const live = new Set(state.pages.map(keyOf));
    if (viewer && viewer.key) live.add(viewer.key);
    Array.from(renders.entries()).filter((e) => !live.has(e[0])).sort((a, b) => b[1].used - a[1].used).slice(KEEP_RENDERS).forEach((e) => {
        if (e[1].thumb) URL.revokeObjectURL(e[1].thumb);
        if (e[1].url) URL.revokeObjectURL(e[1].url);
        renders.delete(e[0]);
    });
}
/* a small picture of a page for the list (a large page decoded many times over would take the phone's memory) */
async function thumbOf(blob) {
    try {
        const bmp = await createImageBitmap(blob);
        const k = Math.min(1, THUMB / Math.max(bmp.width, bmp.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
        const x = c.getContext("2d");
        x.imageSmoothingQuality = "high";
        x.drawImage(bmp, 0, 0, c.width, c.height);
        if (bmp.close) bmp.close();
        const small = await canvasBlob(c, "image/jpeg", 0.85);
        return URL.createObjectURL(small || blob);
    } catch (_) { return URL.createObjectURL(blob); }
}

/* ----- adding pictures: photos, a PDF's pages, pasted, dropped, from another app ----- */
/* a picture this browser cannot open (HEIC on a computer, TIFF…): ImageMagick makes a PNG of it */
async function opened(blob) { return (await fetch(await decodeImage(blob))).blob(); }
async function addImage(file) {
    const name = file.name && !/^image\.\w+$/.test(file.name) ? file.name : t("srcPasted");
    try {
        let blob = file, sheet;
        try { sheet = await DS.detect(blob); }
        catch (e) {
            if (!e || e.code !== "picture") throw e;
            blob = await opened(file);
            sheet = await DS.detect(blob);
        }
        const id = addPhoto(blob, name, sheet.width, sheet.height);
        newPage(id, sheet.corners, !sheet.found);
        log(sheet.found ? "ok" : "warn", t(sheet.found ? "logAdded" : "logAddedWhole", { name: name }));
        return 1;
    } catch (e) {
        const msg = t("errPicture", { name: name });
        setStatus(msg, "error");
        log("error", msg + (e && e.message ? " (" + e.message + ")" : ""));
        return 0;
    }
}
/* the pages of a PDF: each drawn as a picture (a PDF page is flat already: the whole page, no sheet looked for) */
async function addPdf(file) {
    const name = file.name || "PDF";
    let doc = null, n = 0;
    try {
        const PE = await import("@openlibsdev/pdf-editor");
        doc = await PE.open(new Uint8Array(await file.arrayBuffer()));
        const count = Math.min(doc.pageCount, MAX_PDF_PAGES, MAX_PAGES - state.pages.length);
        for (let i = 0; i < count; i++) {
            busy(true, t("readingPage", { n: num(i + 1), count: num(count) }));
            const size = doc.pageSize(i), scale = Math.min(200 / 72, 3300 / Math.max(size.width, size.height));
            const pg = doc.render(i, scale);
            const c = document.createElement("canvas");
            c.width = pg.width; c.height = pg.height;
            c.getContext("2d").putImageData(new ImageData(pg.data, pg.width, pg.height), 0, 0);
            const blob = await canvasBlob(c, "image/jpeg", 0.95);
            const id = addPhoto(blob, name + " — " + (i + 1), pg.width, pg.height);
            newPage(id, DS.fullFrame(pg.width, pg.height), false);
            n++;
        }
        if (doc.pageCount > count) { const m = t("pdfMore", { n: num(count), count: num(doc.pageCount) }); setStatus(m, "warn"); log("warn", m); }
        log("ok", t("logPdf", { n: num(n), name: name }));
    } catch (e) {
        const msg = t("errPdf", { name: name });
        setStatus(msg, "error");
        log("error", msg + (e && e.message ? " (" + e.message + ")" : ""));
    } finally { if (doc) doc.close(); }
    return n;
}
let adding = false;
async function addFiles(files) {
    files = Array.from(files || []).filter(Boolean);
    if (!files.length || adding) return;
    adding = true;
    unlockAudio();
    stopCamera(true);
    setStatus("");
    let added = 0, skipped = 0;
    try {
        for (let i = 0; i < files.length; i++) {
            const f = files[i];
            if (state.pages.length >= MAX_PAGES) { skipped += files.length - i; break; }
            busy(true, files.length > 1 ? t("readingN", { n: num(i + 1), count: num(files.length) }) : t("reading"));
            if (isPdf(f)) added += await addPdf(f);
            else if (isPicture(f)) added += await addImage(f);
            else { const m = t("errType", { name: f.name || "?" }); setStatus(m, "warn"); log("warn", m); }
            if (added) renderPages();
        }
    } finally { busy(false); adding = false; }
    if (skipped) setStatus(t("errTooMany", { n: num(MAX_PAGES) }), "warn");
    if (added) {
        done();
        renderPages();
        if (!$("dsStatus").textContent) setStatus(added > 1 ? t("addedN", { n: num(added) }) : t("added1"), "ok");
    }
    showView(idleView());
}
async function pasteButton() {
    unlockAudio();
    try {
        if (navigator.clipboard && navigator.clipboard.read) {
            const items = await navigator.clipboard.read();
            for (const it of items) {
                const type = it.types.filter((x) => /^image\//.test(x))[0];
                if (type) { const blob = await it.getType(type); await addFiles([new File([blob], "image." + (type.split("/")[1] || "png"), { type: type })]); return; }
            }
        }
        setStatus(t("errPasteEmpty"), "warn");
    } catch (_) { setStatus(t("errPaste"), "warn"); }
}

/* ----- the views of the stage: how to start, the camera, or (once there are pages) none ----- */
function showView(v) {
    const stage = $("dsStage");
    stage.dataset.view = v;
    stage.classList.toggle("d-none", v === "pages");
    $("dsStart").classList.toggle("d-none", v !== "start");
    $("dsCam").classList.toggle("d-none", v !== "camera");
    $("dsTools").classList.toggle("d-none", v !== "pages");
}
const idleView = () => (state.pages.length ? "pages" : "start");

/* ----- sound and touch ----- */
let audio = null;
function unlockAudio() {
    try {
        if (!audio) { const A = window.AudioContext || window.webkitAudioContext; if (A) audio = new A(); }
        if (audio && audio.state === "suspended") audio.resume().catch(() => {});
    } catch (_) { audio = null; }
}
/* a camera's click: two short bursts of noise */
function shutterSound() {
    if (!state.sound || !audio) return;
    try {
        const rate = audio.sampleRate, n = Math.round(rate * 0.12), buf = audio.createBuffer(1, n, rate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) {
            const a = i / rate, b = a - 0.055;
            d[i] = (Math.random() * 2 - 1) * (Math.exp(-a * 90) * 0.9 + (b > 0 ? Math.exp(-b * 120) * 0.6 : 0));
        }
        const src = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
        src.buffer = buf; f.type = "bandpass"; f.frequency.value = 2600; f.Q.value = 0.7; g.gain.value = 0.5;
        src.connect(f); f.connect(g); g.connect(audio.destination); src.start();
    } catch (_) {}
}
function flash() {
    const f = $("dsFlash");
    f.classList.remove("ds-on"); void f.offsetWidth; f.classList.add("ds-on");
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (_) {}
}

/* ----- the camera ----- */
let cam = null, tracker = null, starting = false, taking = 0, wake = null, resumeCam = false, sheetNow = null;
function camErrorKey(e) {
    const n = (e && e.name) || "";
    if (n === "NotAllowedError" || n === "PermissionDeniedError") return "errCamDenied";
    if (n === "NotFoundError" || n === "DevicesNotFoundError" || n === "OverconstrainedError") return "errCamNotFound";
    if (n === "NotReadableError" || n === "TrackStartError" || n === "AbortError") return "errCamBusy";
    if (n === "SecurityError") return "errCamSecure";
    if (n === "NotSupportedError" || n === "TypeError") return "errCamNone";
    return "errCamOther";
}
function setCamState(key, params, kind) {
    $("dsCamStateText").textContent = t(key, params);
    $("dsCamState").dataset.state = kind || "";
}
async function keepAwake(on) {
    try {
        if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); }
        else if (!on && wake) { await wake.release(); wake = null; }
    } catch (_) { wake = null; }
}
async function listCameras() {
    let list = [];
    try { list = await DS.cameras(); } catch (_) { list = []; }
    const sel = $("dsCamSel");
    const items = list.map((c, i) => ({ value: c.id, text: c.label || t("camN", { n: i + 1 }) }));
    app.refill(sel, { cameras: items });
    if (cameraId && !items.some((i) => i.value === cameraId)) cameraId = "";
    sel.value = cameraId;
    sel.disabled = !DS.support().camera;
    $("dsSwitchBtn").classList.toggle("d-none", list.length < 2);
    return list;
}
function camControls() {
    const torch = $("dsTorchBtn");
    torch.classList.toggle("d-none", !(cam && cam.torchSupported));
    torch.setAttribute("aria-pressed", cam && cam.torchOn ? "true" : "false");
    $("dsAutoBtn").setAttribute("aria-pressed", state.auto ? "true" : "false");
}
/* the box of the camera takes the picture's own shape (on a phone held upright: a tall picture) */
function fitCam() {
    const v = $("dsVideo"), view = $("dsCamView");
    if (!v.videoWidth || !v.videoHeight) return;
    const r = (v.videoWidth / v.videoHeight).toFixed(4);
    view.style.aspectRatio = v.videoWidth + " / " + v.videoHeight;
    view.style.maxWidth = "calc((100svh - 9rem) * " + r + ")";   // a tall picture on a wide screen: narrower, not cut
    if (!CSS.supports || !CSS.supports("max-width", view.style.maxWidth)) view.style.maxWidth = "calc((100vh - 9rem) * " + r + ")";
}
async function startCamera() {
    if (starting) return;
    starting = true;
    unlockAudio();
    stopCamera(true);
    setStatus("");
    showView("camera");
    setCamState("camStarting", null, "busy");
    camCount();
    try {
        cam = await DS.camera($("dsVideo"), { deviceId: cameraId });
        fitCam();
        // the camera and its buttons in sight
        const box = $("dsCam");
        if (box.scrollIntoView) box.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        camControls();
        listCameras();
        keepAwake(true);
        tracker = DS.track($("dsVideo"), { onSheet: onSheet, onSteady: onSteady, onError: () => {} });
        setCamState("camLooking", null, "look");
        log("info", t("logCamOn"));
        $("dsShutterBtn").focus({ preventScroll: true });
    } catch (e) {
        cam = null;
        const key = camErrorKey(e);
        showView(idleView());
        setStatus(t(key), "error");
        log("error", t(key) + (e && e.message ? " (" + e.message + ")" : ""));
    } finally { starting = false; }
}
function stopCamera(quiet) {
    if (tracker) { tracker.stop(); tracker = null; }
    const was = !!cam;
    if (cam) { try { cam.stop(); } catch (_) {} cam = null; }
    keepAwake(false);
    sheetNow = null;
    drawMarks();
    if (was && !quiet) { log("info", t("logCamOff")); showView(idleView()); }
}
function camCount() {
    const n = state.pages.length, last = state.pages[n - 1], b = $("dsCamThumb"), img = $("dsCamThumbImg");
    $("dsCamCount").textContent = num(n);
    b.disabled = !n;
    const r = last && renders.get(keyOf(last));
    if (r) { img.src = r.thumb; img.hidden = false; } else { img.hidden = true; img.removeAttribute("src"); }
    $("dsCamThumbBusy").classList.toggle("d-none", !(taking || (last && !r)));
    if (last && !r) make(last).then(() => { if (cam) camCount(); }, () => {});
}
function onSheet(s) {
    sheetNow = s;
    drawMarks();
    if (taking) return;
    if (!s.found) setCamState("camLooking", null, "look");
    else if (s.taken) setCamState("camTaken", { n: num(state.pages.length) }, "taken");
    else if (state.auto) setCamState("camHold", null, "hold");
    else setCamState("camFound", null, "found");
}
function onSteady(s) { if (state.auto && !taking) take(s); }
function quadPath(x, pts) { x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))); x.closePath(); }
/* the sheet over the camera's picture: blue while found, its outline filling with green while it holds still */
function drawMarks() {
    const c = $("dsCamMarks"), v = $("dsVideo"), box = $("dsCamView");
    if (!c || !box) return;
    const W = box.clientWidth, H = box.clientHeight, dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const x = c.getContext("2d");
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    const s = sheetNow;
    if (!s || !s.found || !v.videoWidth) return;
    const k = Math.min(W / v.videoWidth, H / v.videoHeight), ox = (W - v.videoWidth * k) / 2, oy = (H - v.videoHeight * k) / 2;
    const pts = s.corners.map((p) => ({ x: ox + p.x * k, y: oy + p.y * k }));
    x.lineJoin = "round";
    quadPath(x, pts);
    x.fillStyle = s.taken ? "rgba(255, 193, 7, .14)" : "rgba(13, 110, 253, .2)";
    x.fill();
    x.lineWidth = 3;
    x.strokeStyle = s.taken ? "rgba(255, 193, 7, .95)" : "rgba(255, 255, 255, .95)";
    x.stroke();
    if (!s.taken && state.auto && s.hold > 0) {
        let len = 0;
        pts.forEach((p, i) => { const q = pts[(i + 1) % 4]; len += Math.hypot(q.x - p.x, q.y - p.y); });
        x.setLineDash([len * s.hold, len]);
        x.lineWidth = 6;
        x.strokeStyle = "#20c997";
        quadPath(x, pts);
        x.stroke();
        x.setLineDash([]);
    }
    x.fillStyle = "#fff";
    pts.forEach((p) => { x.beginPath(); x.arc(p.x, p.y, 4.5, 0, Math.PI * 2); x.fill(); });
}
/* a picture: the camera's sharpest still, the sheet found again in it at its full size */
async function take(s) {
    if (!cam || taking >= 2) return;
    if (state.pages.length >= MAX_PAGES) { setStatus(t("errTooMany", { n: num(MAX_PAGES) }), "warn"); return; }
    taking++;
    const sheet = s || sheetNow;
    if (tracker) tracker.took();
    flash();
    shutterSound();
    setCamState("camTaking", null, "busy");
    camCount();
    try {
        const blob = await DS.capture(cam);
        const r = await DS.detect(blob);
        let corners = r.corners, found = r.found;
        // not found in the still, but outlined in the video of the same shape: that outline, made larger
        if (!found && sheet && sheet.found && Math.abs(sheet.width / sheet.height - r.width / r.height) < 0.02) {
            const k = r.width / sheet.width;
            corners = sheet.corners.map((p) => ({ x: p.x * k, y: p.y * k }));
            found = true;
        }
        const id = addPhoto(blob, t("srcCamera"), r.width, r.height);
        newPage(id, corners, !found);
        done();
        renderPages();
        log(found ? "ok" : "warn", t(found ? "logShot" : "logShotWhole", { n: num(state.pages.length) }));
    } catch (e) {
        setStatus(t("errShot"), "error");
        log("error", t("errShot") + (e && e.message ? " (" + e.message + ")" : ""));
    } finally {
        taking--;
        if (cam) { camCount(); onSheet(sheetNow || { found: false }); }
    }
}

/* ----- the pages: the list ----- */
const cards = new Map();   // page id -> its card
function renderPages() {
    const list = $("dsPages"), n = state.pages.length;
    $("dsPageCount").textContent = num(n);
    $("dsPagesEmpty").classList.toggle("d-none", n > 0);
    $("dsPagesHint").classList.toggle("d-none", n === 0);
    $("dsSavePart").classList.toggle("d-none", n === 0);
    $("dsNewBtn").classList.toggle("d-none", n === 0);
    if (n) $("dsRestoreHint").classList.add("d-none");
    const keep = new Set();
    state.pages.forEach((p, i) => {
        let li = cards.get(p.id);
        if (!li) { li = app.piece("page-card"); li.dataset.id = p.id; cards.set(p.id, li); }
        keep.add(p.id);
        fillCard(li, p, i, n);
        if (list.children[i] !== li) list.insertBefore(li, list.children[i] || null);
        if (fresh.has(p.id)) { li.classList.remove("ds-new"); void li.offsetWidth; li.classList.add("ds-new"); }
    });
    fresh.clear();
    cards.forEach((li, id) => { if (!keep.has(id)) { li.remove(); cards.delete(id); } });
    if (!cam && !starting) showView(idleView());
    if (cam) camCount();
    $("dsModeAll").classList.toggle("d-none", !state.pages.some((p) => p.mode !== state.mode));
    saveLabel();
    refreshWindow();
}
/* the window of a page, when the pages changed under it (Undo, a key in the list): its number, or closed if it is gone */
function refreshWindow() {
    if (!viewer || !$("dsPageModal").classList.contains("show")) return;
    const i = pageIndex(viewer.id);
    if (i < 0) { pm().hide(); return; }
    if (viewer.view === "corners") $("dsPageTitle").textContent = t("pageOf", { n: num(i + 1), count: num(state.pages.length) });
    else showPage();
}
function fillCard(li, p, i, n) {
    part(li, "n").textContent = num(i + 1);
    const open = part(li, "open");
    open.setAttribute("aria-label", t("pageLabel", { n: num(i + 1), count: num(n), mode: t(MODE_NAME[p.mode]) }));
    open.title = t("btnOpenPage");
    part(li, "mode").className = "bi " + MODE_ICON[p.mode];
    const mb = part(li, "modeBox");
    mb.classList.toggle("ds-own", p.mode !== state.mode);
    mb.title = t(MODE_NAME[p.mode]);
    part(li, "whole").classList.toggle("d-none", !p.whole);
    const key = keyOf(p), r = renders.get(key), img = part(li, "img"), spin = part(li, "busy");
    li.dataset.key = key;
    if (r) {
        if (img.getAttribute("src") !== r.thumb) img.src = r.thumb;
        spin.classList.add("d-none");
        return;
    }
    // the page as it was stays under the spinner until the new one is made
    spin.classList.remove("d-none");
    make(p).then((rr) => {
        if (!rr || li.dataset.key !== key) return;
        img.src = rr.thumb;
        spin.classList.add("d-none");
        if (cam) camCount();
    }, (e) => {
        if (li.dataset.key !== key) return;
        spin.classList.add("d-none");
        log("error", t("errMake", { n: num(pageIndex(p.id) + 1) }) + (e && e.message ? " (" + e.message + ")" : ""));
    });
}
function focusCard(id) {
    const li = cards.get(id);
    if (li) part(li, "open").focus({ preventScroll: false });
}
function deletePage(id) {
    const i = pageIndex(id);
    if (i < 0) return;
    state.pages.splice(i, 1);
    done();
    renderPages();
    const m = t("deleted", { n: num(i + 1) });
    setStatus(m, "");
    log("info", m);
    const next = state.pages[Math.min(i, state.pages.length - 1)];
    if (next && !viewer) focusCard(next.id);
}
function turnPage(id, d) {
    const p = pageById(id);
    if (!p) return;
    p.rotate = (p.rotate + d + 4) % 4;
    done();
    renderPages();
    if (viewer && viewer.id === id) showPage();
}
function setPageMode(id, mode) {
    const p = pageById(id);
    if (!p || p.mode === mode || DS.MODES.indexOf(mode) < 0) return;
    p.mode = mode;
    done();
    renderPages();
    if (viewer && viewer.id === id) showPage();
}
function movePage(id, to) {
    const from = pageIndex(id);
    to = clamp(to, 0, state.pages.length - 1);
    if (from < 0 || from === to) return;
    const p = state.pages.splice(from, 1)[0];
    state.pages.splice(to, 0, p);
    done();
    renderPages();
    log("info", t("logMoved", { from: num(from + 1), to: num(to + 1) }));
    if (viewer && viewer.id === id) showPage();
}
/* moving a page: by its handle (a finger or the mouse), or the page itself with the mouse; a gap shows where it goes */
function wireDrag() {
    const list = $("dsPages");
    let drag = null, ghost = null, target = null, noClickUntil = 0;
    const clear = () => list.querySelectorAll(".ds-before, .ds-after").forEach((el) => el.classList.remove("ds-before", "ds-after"));
    function begin() {
        const r = drag.li.getBoundingClientRect();
        ghost = drag.li.cloneNode(true);
        ghost.classList.add("ds-ghost");
        ghost.style.width = r.width + "px"; ghost.style.height = r.height + "px";
        ghost.style.left = r.left + "px"; ghost.style.top = r.top + "px";
        document.body.appendChild(ghost);
        drag.dx = drag.x0 - r.left; drag.dy = drag.y0 - r.top;
        drag.li.classList.add("ds-dragging");
        drag.on = true;
    }
    function finish(apply) {
        if (!drag) return;
        if (ghost) ghost.remove();
        ghost = null;
        drag.li.classList.remove("ds-dragging");
        clear();
        if (apply && drag.on && target) {
            const from = pageIndex(drag.id);
            let to = pageIndex(target.id) + (target.after ? 1 : 0);
            if (from < to) to--;
            movePage(drag.id, to);
            focusCard(drag.id);
        }
        if (drag.on && drag.type !== "touch") noClickUntil = performance.now() + 350;   // the click a mouse sends right after the drag (a finger sends none)
        drag = null; target = null;
    }
    list.addEventListener("pointerdown", (e) => {
        const li = e.target.closest(".ds-page"), grip = e.target.closest('[data-f="grip"]');
        if (!li || e.button > 0 || state.pages.length < 2) return;
        if (!grip && (e.pointerType !== "mouse" || e.target.closest(".ds-page-bar"))) return;
        drag = { li: li, id: li.dataset.id, x0: e.clientX, y0: e.clientY, on: false, type: e.pointerType };
        if (grip) { e.preventDefault(); begin(); }
    });
    window.addEventListener("pointermove", (e) => {
        if (!drag) return;
        if (!drag.on) { if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return; begin(); }
        e.preventDefault();
        ghost.style.left = (e.clientX - drag.dx) + "px";
        ghost.style.top = (e.clientY - drag.dy) + "px";
        const over = document.elementFromPoint(e.clientX, e.clientY), li = over && over.closest && over.closest(".ds-page");
        clear();
        target = null;
        if (li && li !== drag.li && li.parentNode === list) {
            const r = li.getBoundingClientRect(), rtl = getComputedStyle(list).direction === "rtl";
            const after = rtl ? e.clientX < r.left + r.width / 2 : e.clientX > r.left + r.width / 2;
            li.classList.add(after ? "ds-after" : "ds-before");
            target = { id: li.dataset.id, after: after };
        }
        // near the top or the bottom of the window: the page scrolls
        if (e.clientY < 60) window.scrollBy(0, -12); else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
    }, { passive: false });
    window.addEventListener("pointerup", () => finish(true));
    window.addEventListener("pointercancel", () => finish(false));
    list.addEventListener("click", (e) => { if (performance.now() < noClickUntil) { noClickUntil = 0; e.stopPropagation(); e.preventDefault(); } }, true);
}

/* ----- the window of a page: the clean page large, its corners on the photo ----- */
let viewer = null;   // { id, view: "page" | "corners", key }
let editor = null;   // the corners being moved: { id, corners, w, h, drag }
const pm = () => Modal.getOrCreateInstance($("dsPageModal"));
function openPage(id, view) {
    if (!pageById(id)) return;
    viewer = { id: id, view: "page", key: "" };
    showPage();
    pm().show();
    if (view === "corners") startCorners();
}
function showPage() {
    if (!viewer) return;
    const i = pageIndex(viewer.id);
    if (i < 0) { pm().hide(); return; }
    const p = state.pages[i], n = state.pages.length;
    $("dsPageTitle").textContent = t("pageOf", { n: num(i + 1), count: num(n) });
    $("dsPrevBtn").disabled = i === 0;
    $("dsNextBtn").disabled = i === n - 1;
    $("dsMoveLBtn").disabled = i === 0;
    $("dsMoveRBtn").disabled = i === n - 1;
    document.querySelectorAll('input[name="dsPmMode"]').forEach((r) => { r.checked = r.value === p.mode; });
    const key = keyOf(p);
    viewer.key = key;
    const r = renders.get(key);
    if (r) { showRender(r); return; }
    $("dsPmBusy").classList.remove("d-none");
    make(p, true).then((rr) => { if (rr && viewer && viewer.key === key) showRender(rr); }, () => { $("dsPmBusy").classList.add("d-none"); });
}
function showRender(r) {
    if (!r.url) r.url = URL.createObjectURL(r.blob);
    const img = $("dsPmImg");
    if (img.getAttribute("src") !== r.url) img.src = r.url;
    $("dsPmBusy").classList.add("d-none");
}
function setView(v) {
    const corners = v === "corners";
    $("dsPmPage").classList.toggle("d-none", corners);
    $("dsPmCorners").classList.toggle("d-none", !corners);
    $("dsPmTools").classList.toggle("d-none", corners);
    $("dsCropTools").classList.toggle("d-none", !corners);
    $("dsViewPageBtn").classList.toggle("active", !corners);
    $("dsViewPageBtn").setAttribute("aria-pressed", corners ? "false" : "true");
    $("dsViewCornersBtn").classList.toggle("active", corners);
    $("dsViewCornersBtn").setAttribute("aria-pressed", corners ? "true" : "false");
    if (viewer) viewer.view = v;
}
function startCorners() {
    const p = viewer && pageById(viewer.id), ph = p && photos.get(p.src);
    if (!ph) return;
    editor = { id: p.id, corners: p.corners.map((c) => ({ x: c.x, y: c.y })), w: ph.w, h: ph.h, drag: null };
    if (!ph.url) ph.url = URL.createObjectURL(ph.blob);
    const img = $("dsCropImg"), svg = $("dsCropSvg");
    svg.setAttribute("viewBox", "0 0 " + ph.w + " " + ph.h);
    svg.setAttribute("preserveAspectRatio", "none");
    setView("corners");
    if (img.getAttribute("src") !== ph.url) { img.onload = drawCrop; img.src = ph.url; }
    drawCrop();
}
function endCorners() { editor = null; $("dsLoupe").classList.add("d-none"); setView("page"); showPage(); }
function cropScale() { const img = $("dsCropImg"); return editor && img.clientWidth ? img.clientWidth / editor.w : 1; }
function svgEl(name, cls) { const e = document.createElementNS("http://www.w3.org/2000/svg", name); if (cls) e.setAttribute("class", cls); return e; }
function drawCrop() {
    if (!editor) return;
    const c = editor.corners, w = editor.w, h = editor.h, k = cropScale(), f = (v) => v.toFixed(1);
    $("dsCropEdge").setAttribute("points", c.map((p) => f(p.x) + "," + f(p.y)).join(" "));
    $("dsCropShade").setAttribute("d", "M0 0H" + w + "V" + h + "H0Z M" + c.map((p) => f(p.x) + " " + f(p.y)).join(" L") + "Z");
    const dots = $("dsCropDots"), mids = $("dsCropMids");
    if (dots.children.length !== 4) {
        dots.replaceChildren(); mids.replaceChildren();
        for (let i = 0; i < 4; i++) {
            const m = svgEl("circle", "ds-mid-h");
            mids.appendChild(m);
            const d = svgEl("circle", "ds-dot-h");
            d.setAttribute("tabindex", "0");
            d.setAttribute("role", "button");
            d.dataset.i = String(i);
            dots.appendChild(d);
        }
    }
    for (let i = 0; i < 4; i++) {
        const d = dots.children[i], m = mids.children[i], a = c[i], b = c[(i + 1) % 4];
        d.setAttribute("cx", f(a.x)); d.setAttribute("cy", f(a.y)); d.setAttribute("r", f(13 / k));
        d.setAttribute("aria-label", t(CORNER_NAME[i]));
        m.setAttribute("cx", f((a.x + b.x) / 2)); m.setAttribute("cy", f((a.y + b.y) / 2)); m.setAttribute("r", f(7 / k));
    }
}
/* where a pointer is on the photo, in the photo's pixels */
function onPhoto(e) {
    const r = $("dsCropImg").getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * editor.w, y: (e.clientY - r.top) / r.height * editor.h };
}
const inPhoto = (p) => ({ x: clamp(p.x, 0, editor.w), y: clamp(p.y, 0, editor.h) });
/* the magnifier: the photo around the corner three times larger, over the finger (below it near the top) */
function loupe(pt) {
    const L = $("dsLoupe"), img = $("dsCropImg"), wrap = $("dsCrop");
    L.classList.remove("d-none");
    const size = L.clientWidth || 120, dpr = window.devicePixelRatio || 1, px = Math.round(size * dpr);
    if (L.width !== px) { L.width = px; L.height = px; }
    const ir = img.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    const sx = ir.left - wr.left + pt.x / editor.w * ir.width, sy = ir.top - wr.top + pt.y / editor.h * ir.height;
    let top = sy - size - 34;
    if (wr.top + top < 8) top = sy + 34;
    L.style.left = clamp(sx - size / 2, -size / 3, wr.width - size * 2 / 3) + "px";
    L.style.top = top + "px";
    const x = L.getContext("2d"), zoom = 3, k = ir.width / editor.w, half = size / 2 / (zoom * k);
    const nx = (img.naturalWidth || editor.w) / editor.w, ny = (img.naturalHeight || editor.h) / editor.h;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = "#000";
    x.fillRect(0, 0, px, px);
    try { x.drawImage(img, (pt.x - half) * nx, (pt.y - half) * ny, 2 * half * nx, 2 * half * ny, 0, 0, px, px); } catch (_) {}
    const f = px / (2 * half), map = (p) => ({ x: (p.x - pt.x + half) * f, y: (p.y - pt.y + half) * f });
    x.lineJoin = "round";
    x.lineWidth = 2 * dpr;
    x.strokeStyle = "#0d6efd";
    quadPath(x, editor.corners.map(map));
    x.stroke();
    const m = px / 2, a = 9 * dpr;
    x.strokeStyle = "#fff"; x.lineWidth = 3 * dpr;
    x.beginPath(); x.moveTo(m - a, m); x.lineTo(m + a, m); x.moveTo(m, m - a); x.lineTo(m, m + a); x.stroke();
    x.strokeStyle = "#ff3b30"; x.lineWidth = 1.2 * dpr;
    x.beginPath(); x.moveTo(m - a, m); x.lineTo(m + a, m); x.moveTo(m, m - a); x.lineTo(m, m + a); x.stroke();
}
function wireCrop() {
    const svg = $("dsCropSvg");
    svg.addEventListener("pointerdown", (e) => {
        if (!editor || e.button > 0) return;
        const pt = onPhoto(e), k = cropScale(), c = editor.corners;
        let best = -1, bd = Infinity, kind = "dot";
        c.forEach((p, i) => { const d = Math.hypot(p.x - pt.x, p.y - pt.y) * k; if (d < bd) { bd = d; best = i; } });
        if (bd > HIT) {
            let mb = -1, md = Infinity;
            c.forEach((p, i) => { const q = c[(i + 1) % 4], d = Math.hypot((p.x + q.x) / 2 - pt.x, (p.y + q.y) / 2 - pt.y) * k; if (d < md) { md = d; mb = i; } });
            if (md > HIT) return;
            best = mb; kind = "mid";
        }
        e.preventDefault();
        try { svg.setPointerCapture(e.pointerId); } catch (_) {}
        const a = c[best], b = c[(best + 1) % 4];
        editor.drag = { kind: kind, i: best, start: pt, orig: c.map((p) => ({ x: p.x, y: p.y })),
                        off: kind === "dot" ? { x: a.x - pt.x, y: a.y - pt.y } : { x: (a.x + b.x) / 2 - pt.x, y: (a.y + b.y) / 2 - pt.y } };
        const dot = $("dsCropDots").children[best];
        if (kind === "dot" && dot) dot.classList.add("ds-active");
        loupe(kind === "dot" ? a : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    });
    svg.addEventListener("pointermove", (e) => {
        const d = editor && editor.drag;
        if (!d) return;
        e.preventDefault();
        const pt = onPhoto(e), c = editor.corners;
        if (d.kind === "dot") {
            c[d.i] = inPhoto({ x: pt.x + d.off.x, y: pt.y + d.off.y });
            loupe(c[d.i]);
        } else {
            // a side: both its corners move together
            const j = (d.i + 1) % 4, a0 = d.orig[d.i], b0 = d.orig[j];
            let dx = pt.x - d.start.x, dy = pt.y - d.start.y;
            dx = clamp(dx, -Math.min(a0.x, b0.x), editor.w - Math.max(a0.x, b0.x));
            dy = clamp(dy, -Math.min(a0.y, b0.y), editor.h - Math.max(a0.y, b0.y));
            c[d.i] = { x: a0.x + dx, y: a0.y + dy };
            c[j] = { x: b0.x + dx, y: b0.y + dy };
            loupe({ x: (c[d.i].x + c[j].x) / 2, y: (c[d.i].y + c[j].y) / 2 });
        }
        drawCrop();
    });
    const end = () => {
        if (!editor || !editor.drag) return;
        editor.drag = null;
        $("dsLoupe").classList.add("d-none");
        $("dsCropDots").querySelectorAll(".ds-active").forEach((el) => el.classList.remove("ds-active"));
    };
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
    // the keyboard: a corner in focus moves by the arrow keys (a screen pixel; with Shift ten)
    svg.addEventListener("keydown", (e) => {
        const dot = e.target.closest && e.target.closest(".ds-dot-h");
        if (!editor || !dot) return;
        const step = (e.shiftKey ? 10 : 1) / cropScale(), i = Number(dot.dataset.i), c = editor.corners;
        const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (!mv) return;
        e.preventDefault();
        c[i] = inPhoto({ x: c[i].x + mv[0], y: c[i].y + mv[1] });
        drawCrop();
        loupe(c[i]);
    });
    svg.addEventListener("focusout", () => { if (editor && !editor.drag) $("dsLoupe").classList.add("d-none"); });
    $("dsFindBtn").addEventListener("click", async () => {
        const p = editor && pageById(editor.id), ph = p && photos.get(p.src), b = $("dsFindBtn");
        if (!ph) return;
        b.disabled = true;
        try {
            const r = await DS.detect(ph.blob);
            if (!editor) return;
            editor.corners = r.corners.map((q) => ({ x: q.x, y: q.y }));
            drawCrop();
            setStatus(r.found ? "" : t("notFound"), r.found ? "" : "warn");
            if (!r.found) log("warn", t("notFound"));
        } catch (e) { log("error", t("errFind") + (e && e.message ? " (" + e.message + ")" : "")); }
        finally { b.disabled = false; }
    });
    $("dsWholeBtn").addEventListener("click", () => { if (!editor) return; editor.corners = DS.fullFrame(editor.w, editor.h); drawCrop(); });
    $("dsCropCancel").addEventListener("click", endCorners);
    $("dsCropApply").addEventListener("click", () => {
        const p = editor && pageById(editor.id);
        if (!p) { endCorners(); return; }
        const c = DS.orderCorners(editor.corners), next = cleanPage(Object.assign({}, p, { corners: c, whole: false }));
        // a sheet of almost no area cannot be a page
        let area = 0;
        c.forEach((q, i) => { const r = c[(i + 1) % 4]; area += q.x * r.y - r.x * q.y; });
        if (Math.abs(area) / 2 < editor.w * editor.h * 0.002) { setStatus(t("errSmall"), "warn"); return; }
        if (keyOf(next) !== keyOf(p) || p.whole) {
            p.corners = next.corners;
            p.whole = false;
            done();
            renderPages();
            log("ok", t("logCorners", { n: num(pageIndex(p.id) + 1) }));
        }
        endCorners();
    });
    if (typeof ResizeObserver === "function") new ResizeObserver(() => drawCrop()).observe($("dsCropImg"));
}
function wirePageWindow() {
    const m = $("dsPageModal");
    m.addEventListener("hidden.bs.modal", () => {
        const id = viewer && viewer.id;
        viewer = null; editor = null;
        $("dsLoupe").classList.add("d-none");
        setView("page");
        $("dsPmImg").removeAttribute("src");
        if (id) focusCard(id);
    });
    const step = (d) => { const i = pageIndex(viewer.id) + d, p = state.pages[i]; if (p) { if (editor) endCorners(); viewer.id = p.id; showPage(); } };
    $("dsPrevBtn").addEventListener("click", () => step(-1));
    $("dsNextBtn").addEventListener("click", () => step(1));
    $("dsRotLBtn").addEventListener("click", () => turnPage(viewer.id, -1));
    $("dsRotRBtn").addEventListener("click", () => turnPage(viewer.id, 1));
    $("dsMoveLBtn").addEventListener("click", () => movePage(viewer.id, pageIndex(viewer.id) - 1));
    $("dsMoveRBtn").addEventListener("click", () => movePage(viewer.id, pageIndex(viewer.id) + 1));
    document.querySelectorAll('input[name="dsPmMode"]').forEach((r) => r.addEventListener("change", () => { if (r.checked && viewer) setPageMode(viewer.id, r.value); }));
    $("dsPmDelBtn").addEventListener("click", () => {
        // the window goes on to the next page (the one before, at the end) before this one goes
        const id = viewer.id, i = pageIndex(id), next = state.pages[i + 1] || state.pages[i - 1];
        if (next) viewer.id = next.id;
        deletePage(id);
        if (!next) pm().hide();
    });
    $("dsViewPageBtn").addEventListener("click", () => { if (editor) endCorners(); });
    $("dsViewCornersBtn").addEventListener("click", () => { if (!editor) startCorners(); });
    // keys of the window: ← → the pages, R turns (Shift+R the other way), Delete, C the corners
    m.addEventListener("keydown", (e) => {
        if (!viewer) return;
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" && e.target.type !== "radio") return;
        // Ctrl+Z / Ctrl+Y here too (App-Kit leaves the keys alone while a window is open): a page deleted here comes back
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !editor && (e.code === "KeyZ" || e.code === "KeyY")) {
            e.preventDefault();
            const b = $(e.code === "KeyY" || e.shiftKey ? "redoBtn" : "undoBtn");
            if (b && !b.disabled) b.click();
            return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (editor) { if (e.key === "Enter" && !(e.target.closest && e.target.closest("button"))) { e.preventDefault(); $("dsCropApply").click(); } return; }
        const rtl = document.documentElement.dir === "rtl";
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            if (tag === "INPUT") return;
            e.preventDefault();
            step((e.key === "ArrowRight") !== rtl ? 1 : -1);
        } else if (e.key === "r" || e.key === "R") { e.preventDefault(); turnPage(viewer.id, e.shiftKey ? -1 : 1); }
        else if (e.key === "Delete") { e.preventDefault(); $("dsPmDelBtn").click(); }
        else if (e.key === "c" || e.key === "C") { e.preventDefault(); startCorners(); }
    });
}

/* ----- the file ----- */
let saving = false;
function saveLabel() {
    const f = state.format;
    $("dsSaveLabel").textContent = t(f === "pdf" ? "btnSavePdf" : state.pages.length > 1 ? (f === "png" ? "btnSavePngZip" : "btnSaveJpegZip") : (f === "png" ? "btnSavePng" : "btnSaveJpeg"));
    $("dsMaxLbl").textContent = t(f === "pdf" ? "lblMaxPdf" : "lblMaxPic");
}
function progress(p) {
    const box = $("dsSaveProgress"), pct = Math.round(clamp(p, 0, 1) * 100);
    box.classList.remove("d-none");
    $("dsSaveBar").style.width = pct + "%";
    box.setAttribute("aria-valuenow", String(pct));
}
function result(html, level) {
    const r = $("dsSaveResult");
    r.className = "ds-save-result small" + (level === "error" ? " text-danger" : level === "warn" ? " text-warning-emphasis" : "");
    r.textContent = html;
}
/* the file(s) of the pages now: every page made first, then the PDF or the pictures (several pictures: one ZIP) */
async function buildFile(format) {
    for (let round = 0; round < 3; round++) {
        const pages = state.pages.slice(), list = [];
        for (let i = 0; i < pages.length; i++) {
            $("dsSaveResult").textContent = t("preparing", { n: num(i + 1), count: num(pages.length) });
            progress(0.3 * i / pages.length);
            const r = await make(pages[i], true);
            if (!r) break;   // the pages changed meanwhile: once more with the pages as they are
            list.push({ blob: r.blob, mode: pages[i].mode });
        }
        if (list.length !== pages.length) continue;
        $("dsSaveResult").textContent = t("saving");
        const name = fileBase();
        const res = await DS.save(list, { format: format, name: name, title: name, paper: state.paper, quality: state.quality / 100, maxBytes: state.max,
                                          onProgress: (p) => progress(0.3 + 0.7 * p) });
        progress(1);
        if (res.files.length === 1) return { file: res.files[0], res: res, count: pages.length };
        const zip = await DS.zip(res.files);
        return { file: { name: name + ".zip", blob: zip }, res: res, count: pages.length };
    }
    throw new Error("The pages kept changing");
}
async function saveNow(format, share) {
    if (saving) return;
    if (!state.pages.length) { setStatus(t("errNoPages"), "warn"); return; }
    format = DS.FORMATS.indexOf(format) >= 0 ? format : state.format;
    saving = true;
    ["dsSaveBtn", "dsShareBtn"].forEach((id) => { $(id).disabled = true; });
    result("", "");
    progress(0);
    try {
        const out = await buildFile(format), f = out.file, res = out.res;
        if (share) offerFile(f.blob, f.name, SLUG);
        else saveFile(f.blob, f.name);
        let msg = t(share ? "sharedAs" : "savedAs", { name: f.name, size: sizeText(f.blob.size), n: num(out.count) });
        let level = "";
        if (res.over) { msg += " " + t("overNote", { max: sizeText(state.max) }); level = "warn"; }
        else if (res.fitted) msg += " " + (res.scale < 1 ? t("fittedScale", { max: sizeText(state.max), pct: num(Math.round(res.scale * 100)) }) : t("fittedQuality", { max: sizeText(state.max), pct: num(Math.round(res.quality * 100)) }));
        result(msg, level);
        log(level ? "warn" : "ok", msg);
    } catch (e) {
        const msg = t("errSave");
        result(msg, "error");
        log("error", msg + (e && e.message ? " (" + e.message + ")" : ""));
    } finally {
        saving = false;
        ["dsSaveBtn", "dsShareBtn"].forEach((id) => { $(id).disabled = false; });
        setTimeout(() => { if (!saving) $("dsSaveProgress").classList.add("d-none"); }, 800);
    }
}
function exportInfo() {
    const n = state.pages.length;
    $("dsExportNone").classList.toggle("d-none", n > 0);
    $("dsExportDesc").classList.toggle("d-none", n === 0);
    ["dsExpPdf", "dsExpJpeg", "dsExpPng", "dsExpShare"].forEach((id) => { $(id).disabled = !n; });
    $("dsExportLimit").textContent = n ? t("exportLimit", { n: num(n), max: state.max ? sizeText(state.max) : t("maxAny"), name: fileBase() }) : "";
}

/* ----- the settings ----- */
function fillSizes() { app.refill($("dsMax"), { sizes: SIZES.map((b) => ({ value: String(b), text: sizeText(b) })) }); writeMax(); }
function writeMax() {
    const sel = $("dsMax"), own = state.max > 0 && SIZES.indexOf(state.max) < 0;
    sel.value = own ? "own" : String(state.max);
    $("dsMaxOwnBox").classList.toggle("d-none", !own);
    if (own) {
        const unit = state.max >= 1e6 ? 1e6 : 1000;
        $("dsMaxUnit").value = String(unit);
        $("dsMaxOwn").value = String(Math.round(state.max / unit * 100) / 100);
    }
}
function fields() { return document.querySelectorAll("[data-key]"); }
function writeFields() {
    fields().forEach((f) => {
        const k = f.dataset.key, v = state[k];
        if (f.type === "radio") f.checked = f.value === String(v);
        else if (f.type === "checkbox") f.checked = !!v;
        else if (k === "name") { if (document.activeElement !== f) f.value = v; f.placeholder = defaultName(); }
        else f.value = String(v);
    });
    writeMax();
    $("dsQualityOut").textContent = t("pct", { n: num(state.quality) });
    $("dsAutoBtn").setAttribute("aria-pressed", state.auto ? "true" : "false");
    saveLabel();
}
function readField(f) {
    const k = f.dataset.key;
    if (f.type === "radio") { if (f.checked) state[k] = f.value; }
    else if (f.type === "checkbox") state[k] = f.checked;
    else if (k === "quality") state[k] = clamp(Math.round(Number(f.value) / 5) * 5, 40, 100);
    else state[k] = f.value;
}
/* the mode of all pages: the pages that had the mode of all get the new one; a page with its own keeps it */
function setMode(mode, all) {
    const old = state.mode;
    state.mode = mode;
    state.pages.forEach((p) => { if (all || p.mode === old) p.mode = mode; });
}
function applyState(s) {
    state = norm(s);
    writeFields();
    renderPages();
    if (viewer) { if (pageIndex(viewer.id) < 0) pm().hide(); else if (!editor) showPage(); }
    saveSettings();
}

/* ----- the work kept in this browser ("Restore unsaved work"): the state, and each photo once, apart ----- */
async function getWork() {
    if (!state.pages.length) return null;   // nothing to keep: the work kept before stays
    const used = new Set(state.pages.map((p) => p.src));
    for (const id of used) {
        const ph = photos.get(id);
        if (stored.has(id) || !ph) continue;
        try { await saveWork(PHOTO(id), { blob: ph.blob, w: ph.w, h: ph.h, name: ph.name }); stored.add(id); } catch (_) { /* full: the state is kept all the same */ }
    }
    // the photos no page uses any more (deleted pages, the work of a visit before) are let go
    Array.from(stored).concat(previous).forEach((id) => { if (!used.has(id)) { stored.delete(id); clearWork(PHOTO(id)).catch(() => {}); } });
    previous = [];
    return { v: 1, state: JSON.parse(JSON.stringify(state)), photos: Array.from(used) };
}
async function restoreWork(saved) {
    if (!saved || !saved.state) return;
    stopCamera(true);
    for (const id of Array.isArray(saved.photos) ? saved.photos : []) {
        if (photos.has(id)) continue;
        let rec = null;
        try { rec = await loadWork(PHOTO(id)); } catch (_) { rec = null; }
        const d = rec && rec.data;
        if (d && d.blob) { photos.set(id, { blob: d.blob, w: d.w, h: d.h, name: d.name || "", url: "" }); stored.add(id); }
    }
    const s = norm(saved.state);
    s.pages = s.pages.filter((p) => photos.has(p.src));
    applyState(s);
    $("dsRestoreHint").classList.add("d-none");
    restoreRec = null;
}
/* the start screen tells about the pages a visit before left, with a button to bring them back */
async function checkRestore() {
    let rec = null;
    try { rec = await loadWork(SLUG); } catch (_) { rec = null; }
    const d = rec && rec.data;
    previous = d && Array.isArray(d.photos) ? d.photos.slice() : [];
    restoreRec = d && d.state && Array.isArray(d.state.pages) && d.state.pages.length ? rec : null;
    restoreText();
}
function restoreText() {
    const show = !!restoreRec && !state.pages.length;
    $("dsRestoreHint").classList.toggle("d-none", !show);
    if (show) $("dsRestoreText").textContent = t("restoreHint", { n: num(restoreRec.data.state.pages.length), when: fmtTime(restoreRec.savedAt) });
}

/* ----- wiring ----- */
function wire() {
    const stage = $("dsStage");
    document.querySelectorAll('[data-act="camera"]').forEach((b) => b.addEventListener("click", startCamera));
    document.querySelectorAll('[data-act="open"]').forEach((b) => b.addEventListener("click", () => $("fileInput").click()));
    document.querySelectorAll('[data-act="paste"]').forEach((b) => b.addEventListener("click", pasteButton));
    // a file chosen, or passed by another app of the site ("Open in another app": its "change" event)
    $("fileInput").addEventListener("change", function () { const f = Array.from(this.files || []); this.value = ""; addFiles(f); });
    // the camera
    $("dsStopBtn").addEventListener("click", () => stopCamera(false));
    $("dsShutterBtn").addEventListener("click", () => take(null));
    $("dsCamThumb").addEventListener("click", () => { stopCamera(false); const sec = $("dsPagesPart"); if (sec.scrollIntoView) sec.scrollIntoView({ block: "start", behavior: "smooth" }); });
    $("dsAutoBtn").addEventListener("click", () => {
        state.auto = !state.auto;
        writeFields();
        if (tracker) tracker.rearm();
        setStatus(t(state.auto ? "autoOn" : "autoOff"), "");
        done();
    });
    $("dsTorchBtn").addEventListener("click", async () => {
        if (!cam) return;
        try { await cam.torch(!cam.torchOn); } catch (_) { setStatus(t("errTorch"), "warn"); }
        $("dsTorchBtn").setAttribute("aria-pressed", cam && cam.torchOn ? "true" : "false");
    });
    $("dsSwitchBtn").addEventListener("click", async () => {
        const list = await listCameras();
        if (list.length < 2) return;
        const now = cam ? cam.deviceId : cameraId, i = list.findIndex((c) => c.id === now);
        cameraId = list[(i + 1) % list.length].id;
        $("dsCamSel").value = cameraId;
        saveSettings();
        startCamera();
    });
    $("dsCamSel").addEventListener("change", function () { cameraId = this.value; saveSettings(); if (cam) startCamera(); });
    $("dsVideo").addEventListener("loadedmetadata", fitCam);
    $("dsVideo").addEventListener("resize", fitCam);
    // drop photos or a PDF on the stage or on the pages
    [stage, $("dsPagesPart")].forEach((zone) => {
        ["dragenter", "dragover"].forEach((ev) => zone.addEventListener(ev, (e) => {
            if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf("Files") >= 0) { e.preventDefault(); stage.classList.add("ds-drop"); }
        }));
        ["dragleave", "drop"].forEach((ev) => zone.addEventListener(ev, () => stage.classList.remove("ds-drop")));
        zone.addEventListener("drop", (e) => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });
    });
    // Ctrl+V anywhere but in a field: a picture
    document.addEventListener("paste", (e) => {
        const a = document.activeElement;
        if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable) && a.type !== "checkbox" && a.type !== "radio") return;
        const files = Array.from((e.clipboardData && e.clipboardData.files) || []).filter((f) => isPicture(f) || isPdf(f));
        if (files.length) { e.preventDefault(); addFiles(files); }
    });
    // keys: Space or Enter takes the picture, Esc stops the camera, Ctrl+O opens photos
    document.addEventListener("keydown", (e) => {
        const a = document.activeElement, tag = (a && a.tagName) || "";
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === "KeyO" && !document.querySelector(".modal.show")) { e.preventDefault(); $("fileInput").click(); return; }
        const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (a && a.isContentEditable);
        if (inField || e.ctrlKey || e.metaKey || e.altKey || document.querySelector(".modal.show") || !cam) return;
        if ((e.key === " " || e.key === "Enter") && tag !== "BUTTON" && tag !== "A") { e.preventDefault(); take(null); }
        else if (e.key === "Escape") stopCamera(false);
    });
    // the pages
    const list = $("dsPages");
    list.addEventListener("click", (e) => {
        const li = e.target.closest(".ds-page");
        if (!li) return;
        const id = li.dataset.id, b = e.target.closest("[data-f]"), f = b && b.dataset.f;
        if (f === "rotate") turnPage(id, 1);
        else if (f === "corners") openPage(id, "corners");
        else if (f === "del") deletePage(id);
        else if (e.target.closest('[data-f="open"]')) openPage(id, "page");
    });
    list.addEventListener("keydown", (e) => {
        const li = e.target.closest(".ds-page");
        if (!li || !e.target.closest('[data-f="open"], [data-f="grip"]')) return;
        const id = li.dataset.id, i = pageIndex(id), rtl = getComputedStyle(list).direction === "rtl";
        const dir = e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
        if (e.key === "Delete") { e.preventDefault(); deletePage(id); }
        else if (dir && e.altKey) { e.preventDefault(); movePage(id, i + dir); focusCard(id); }
        else if (dir) { const p = state.pages[i + dir]; if (p) { e.preventDefault(); focusCard(p.id); } }
    });
    wireDrag();
    wireCrop();
    wirePageWindow();
    $("dsNewBtn").addEventListener("click", (() => {
        let armed = 0;
        return (e) => {
            // twice: the first press asks, the second clears (and undo brings the pages back)
            // on a narrow phone the button is an icon: its words show while it asks
            const btn = e.currentTarget, label = btn.querySelector("span");
            if (Date.now() - armed > 4000) {
                armed = Date.now(); label.textContent = t("btnNewSure"); btn.classList.add("ds-sure");
                setTimeout(() => { if (Date.now() - armed >= 3990) { label.textContent = t("btnNew"); btn.classList.remove("ds-sure"); } }, 4000);
                return;
            }
            armed = 0; label.textContent = t("btnNew"); btn.classList.remove("ds-sure");
            stopCamera(true);
            state.pages = []; state.name = "";
            done(); writeFields(); renderPages(); showView("start");
            result("", "");
            setStatus(t("newDone"), "");
            log("info", t("newDone"));
        };
    })());
    $("dsRestoreBtn").addEventListener("click", async () => {
        if (!restoreRec) return;
        await restoreWork(restoreRec.data);
        if (app) app.commit();
        log("ok", t("logRestored"));
    });
    // the settings
    fields().forEach((f) => f.addEventListener(f.type === "range" ? "input" : "change", () => {
        const before = { mode: state.mode, paper: state.paper, format: state.format };
        if (f.dataset.key === "mode") { if (f.checked) setMode(f.value, false); }
        else readField(f);
        if (f.type === "range") { $("dsQualityOut").textContent = t("pct", { n: num(state.quality) }); return; }
        if (before.mode !== state.mode || before.paper !== state.paper) renderPages();
        if (before.format !== state.format) saveLabel();
        writeFields();
        if (tracker && f.dataset.key === "auto") tracker.rearm();
        done();
    }));
    $("dsQuality").addEventListener("change", () => done());
    $("dsModeAll").addEventListener("click", () => { setMode(state.mode, true); done(); renderPages(); });
    $("dsMax").addEventListener("change", function () {
        if (this.value === "own") {
            // most limits are in megabytes ("at most 2 MB"): MB first, KB when the size chosen was smaller
            $("dsMaxUnit").value = state.max > 0 && state.max < 1e6 ? "1000" : "1000000";
            $("dsMaxOwnBox").classList.remove("d-none");
            $("dsMaxOwn").focus();
            return;
        }
        state.max = Number(this.value) || 0;
        writeMax();
        done();
    });
    const ownSize = () => {
        const v = Number(String($("dsMaxOwn").value).replace(",", "."));
        if (!(v > 0)) return;
        state.max = clamp(Math.round(v * Number($("dsMaxUnit").value)), 1000, 2e9);
        writeMax();
        done();
    };
    $("dsMaxOwn").addEventListener("change", ownSize);
    $("dsMaxUnit").addEventListener("change", ownSize);
    // the file
    $("dsSaveBtn").addEventListener("click", () => saveNow(state.format, false));
    $("dsShareBtn").addEventListener("click", () => saveNow(state.format, true));
    $("exportModal").addEventListener("show.bs.modal", exportInfo);
    $("dsExpPdf").addEventListener("click", () => saveNow("pdf", false));
    $("dsExpJpeg").addEventListener("click", () => saveNow("jpeg", false));
    $("dsExpPng").addEventListener("click", () => saveNow("png", false));
    $("dsExpShare").addEventListener("click", () => saveNow(state.format, true));
    // the outline follows the size of the camera's box
    if (typeof ResizeObserver === "function") new ResizeObserver(() => drawMarks()).observe($("dsCamView"));
    // another tab, or the phone's screen off: the camera is let go, and taken again on return
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) { if (cam) { resumeCam = true; stopCamera(true); } }
        else if (resumeCam) { resumeCam = false; startCamera(); }
    });
    // the OS (or a page) gets the app ready to work offline: the worker file is fetched too
    document.addEventListener("ol:offline", (e) => { e.detail.wait.push(DS.detect(new ImageData(8, 8)).catch(() => {})); });
    window.addEventListener("pagehide", () => { stopCamera(true); });
}

let started = null;
/** Starts the page (once): the template, the texts, the settings kept in this browser, the controls. */
function init(o) {
    o = o || {};
    if (started) return started;
    started = (async function () {
        lang = o.lang || "en";
        injectOwnCss();
        loadSaved();
        app = await createApp({
            slug: SLUG, name: APP.name, version: APP.version, base: new URL("./", import.meta.url), lang: lang,
            template: o.template || new URL("./document-scanner_tpl.html", import.meta.url), mount: o.mount,
            state: { get: () => state, set: (s) => applyState(s) },
            features: { project: false },                                  // the photos are too large for a project file
            work: { get: getWork, restore: restoreWork, startEmpty: true },   // the autosave keeps the photos, each once
            ownKeys: ["KeyO"],
            onText: () => {
                lang = document.documentElement.lang || lang;
                if (!app) return;
                fillSizes(); writeFields(); renderPages(); listCameras(); restoreText();
                if (viewer) showPage();
                if (editor) drawCrop();
                if (cam) onSheet(sheetNow || { found: false });
            }
        });
        const load = $("importSaveBtn");
        if (load) load.classList.add("d-none");   // no project file to load: photos are added with "Open photos or a PDF"
        fillSizes();
        writeFields();
        wire();
        renderPages();
        showView("start");
        listCameras();
        if (!DS.support().camera) document.querySelectorAll('[data-act="camera"]').forEach((b) => { b.disabled = true; b.title = t(typeof isSecureContext !== "undefined" && !isSecureContext ? "errCamSecure" : "errCamNone"); });
        checkRestore();
        app.reset();
        return app;
    })();
    return started;
}

const DocumentScannerUI = Object.assign({ init: init }, DocumentScanner);
export default DocumentScannerUI;
export { init };
export * from "./document-scanner.js";
