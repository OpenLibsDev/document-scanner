// Type definitions for @openlibsdev/document-scanner 1.0.0: the library (src/document-scanner.js).
// Made from the library's own exports. Documentation: https://openlibs.dev/en/lib/document-scanner/

/** What track() returns (DocumentScanner.track(video, options)). */
export interface DocumentScannerInstance {
  /** Pauses: no frame is looked at until resume(). */
  pause: () => any;
  /** Lets onSteady come again for the sheet already taken (to take it once more). */
  rearm: () => any;
  /** Goes on watching after a pause; the sheet has to hold still again. */
  resume: () => any;
  /** Whether it is watching now: not stopped and not paused. */
  running: boolean;
  /** Stops watching the frames; the camera stays on (stop it with the camera's stop()). */
  stop: () => any;
  /** Tells that a picture was taken another way (a button): onSteady then waits for the next sheet. */
  took: () => any;
  [member: string]: any;
}

/** Turns a photo of a sheet of paper into a clean, straight page, right in the browser: finds the sheet's four corners (also shot at an angle, on a busy table), straightens it to its true shape (A4, Letter…), makes the paper white and the text dark with the shadows taken away, and saves the pages as one PDF or as JPEG or PNG pictures within a file size you set. With the camera it finds the sheet live and can take the picture by itself once the sheet holds still. No dependencies; the work runs in a worker; the pictures never leave the device. */
declare const DocumentScanner: {
  /** Name, version and release date of the library: {name, version, created}. */
  readonly APP: { readonly name: string; readonly version: string; readonly created?: string; readonly [key: string]: any };
  /** Default settings: mode "color", paper "auto", dpi 200 (with paper "fit": the PDF page is the picture's own size at this resolution), quality 0.85, format "pdf", maxBytes 0 (no limit). */
  readonly DEFAULTS: Record<string, any>;
  /** The files save() makes: "pdf", "jpeg", "png". */
  readonly FORMATS: readonly any[];
  /** How a page can look: "color" (the colors kept, the paper white), "gray", "bw" (black text on white: the smallest files), "original" (only straightened). */
  readonly MODES: readonly any[];
  /** Paper sizes in millimetres, portrait: a4, a5, letter, legal; the paper option takes these names. */
  readonly PAPERS: Record<string, any>;
  /** The true width / height of a sheet in a photo, from its corners, with the perspective undone; width, height: the photo's size. */
  readonly aspect: (c?: any, width?: any, height?: any) => any;
  /** Starts a camera in a <video>: o = { facing ("environment": the back camera, or "user"), deviceId, width, height }. Resolves to { stream, track, video, deviceId, facing, mirrored, torchSupported, torchOn, torch(on), zoomRange, zoom(v), stop() }; rejects with the browser's error: NotAllowedError (not allowed), NotFoundError (no camera), NotReadableError (another app holds it), SecurityError (not a secure page), NotSupportedError (no camera access in this browser). */
  readonly camera: (video?: any, o?: any) => Promise<any>;
  /** The cameras of the device: [{ id, label, facing }]; their names show once the camera is allowed. */
  readonly cameras: () => Promise<any>;
  /** The camera's sharpest picture: its own full-size photo where the browser gives one (ImageCapture), else the frame of the video. cam: what camera() returned, or a <video>; o = { still (true), quality (0.95) }. Returns a JPEG Blob for detect() and scanPage(). */
  readonly capture: (cam?: any, o?: any) => Promise<any>;
  /** Finds the sheet of paper in a picture (Blob or File, <img>, <canvas>, <video>, ImageBitmap, ImageData, an address): { found, corners: [tl, tr, br, bl], score (0..1), width, height }, corners in the picture's pixels. Not found: the corners of the whole picture (a scan or a screenshot is a page as it is). */
  readonly detect: (src?: any) => Promise<any>;
  /** ImageData as a file: type "image/jpeg" (quality 0..1) or "image/png". Returns a Blob. */
  readonly encode: (img?: any, type?: any, quality?: any) => Promise<any>;
  /** A straightened page made clean: mode "color" (the paper white, shadows and the color of the light away, the colors kept), "gray", "bw" (black on white) or "original". Returns new ImageData. */
  readonly enhance: (img?: any, mode?: any) => any;
  /** Finds the sheet in pixels already in memory: small — the picture at most 640 px; fine — the same picture at most 1600 px, for precise edges (null: none); width, height — the size the corners are given in. Returns what detect() returns. */
  readonly findSheet: (small?: any, fine?: any, width?: any, height?: any) => any;
  /** The corners of a whole picture of width × height: [{x: 0, y: 0}, {x: width, y: 0}, {x: width, y: height}, {x: 0, y: height}]. */
  readonly fullFrame: (width?: any, height?: any) => any;
  /** The same steps run in this thread, without a worker: here.detect, here.scanPage, here.save, here.findSheet (the worker file calls them). */
  readonly here: Record<string, any>;
  /** Four points in the order of a sheet's corners: top-left, top-right, bottom-right, bottom-left. */
  readonly orderCorners: (pts?: any) => any;
  /** The paper size a width / height ratio is, portrait or landscape, within tol (0.04): "a4" (any A size), "letter", "legal", or "". */
  readonly paperOf: (ratio?: any, tol?: any) => any;
  /** The pixels of a picture (Blob or File, <img>, <canvas>, <video>, ImageBitmap, an address) as ImageData, the longer side at most max (4096); a phone photo is turned as it was taken. */
  readonly pixels: (src?: any, max?: any) => Promise<any>;
  /** ImageData turned by quarter turns clockwise (1: 90°, 2: 180°, 3: 270°). Returns new ImageData. */
  readonly rotate: (img?: any, turns?: any) => any;
  /** Makes the files of clean pages: pages = [Blob | { blob, mode }] ("bw" pages go into a PDF as 1-bit pictures: small and sharp); o = { format ("pdf", "jpeg", "png"), name ("scan"), title, paper (the PDF's page size: "auto" — A4 or Letter when the page has that shape, else as wide as A4; a4, a5, letter, legal; "fit" — the picture's own size at dpi), dpi, quality, maxBytes (0: no limit; a PDF as a whole, a picture each), onProgress(0..1) }. When a file is too big, the quality and then the size of the pictures go down only as far as needed. Returns { files: [{ name, blob }], bytes, quality, scale, fitted (made smaller to fit), over (still larger) }. */
  readonly save: (pages?: any, o?: any) => Promise<any>;
  /** One clean page from a photo, in one step, in the worker: o = { corners (none: found here), paper, mode ("color"), rotate (quarter turns), maxSize, width, height, type ("image/jpeg"; for "bw" "image/png"; "pixels": ImageData), quality }. Returns a Blob. */
  readonly scanPage: (src?: any, o?: any) => Promise<any>;
  /** Straightens the sheet of a picture: corners in its pixels; o = { paper ("auto": the sheet's true shape, exactly a paper size's shape when it is close to one; a4, a5, letter, legal: that shape; "none": the shape as measured; a number: width / height), maxSize (the page's longer side at most, 4400), width, height (a size the page should have) }. Returns ImageData. */
  readonly straighten: (src?: any, corners?: any, o?: any) => Promise<any>;
  /** What this browser can do: { camera, worker, still, pdf }; camera: a camera API on a secure page; still: the camera's own full-size photos (ImageCapture); pdf: CompressionStream, for black and white pages as small 1-bit pictures. */
  readonly support: () => any;
  /** Watches the frames of a <video> for the sheet until stop(): o = { onSheet(sheet), onSteady(sheet), onError(e), interval (150 ms), size (the frame's longer side looked at, 480), steadyMs (900) }. sheet = { found, corners (in the video's pixels, smoothed between frames), score, steady, hold (0..1: how long it has held still), taken, width, height }. onSteady comes once the sheet has held still for steadyMs, and again only for the next sheet. The frames are looked at in a worker of their own. */
  readonly track: (video?: any, o?: any) => DocumentScannerInstance;
  /** useWorker(false) keeps the work in the page, useWorker(true) sends it to a worker again (where the browser can start one). Returns the setting. */
  readonly useWorker: (on?: any) => any;
  /** Files in one ZIP: files = [{ name, blob }] (stored as they are: pictures and PDFs are compressed already). Returns a Blob. */
  readonly zip: (files?: any) => Promise<any>;
};
export default DocumentScanner;

export declare const APP: typeof DocumentScanner["APP"];
export declare const DEFAULTS: typeof DocumentScanner["DEFAULTS"];
export declare const FORMATS: typeof DocumentScanner["FORMATS"];
export declare const MODES: typeof DocumentScanner["MODES"];
export declare const PAPERS: typeof DocumentScanner["PAPERS"];
export declare const aspect: typeof DocumentScanner["aspect"];
export declare const camera: typeof DocumentScanner["camera"];
export declare const cameras: typeof DocumentScanner["cameras"];
export declare const capture: typeof DocumentScanner["capture"];
export declare const detect: typeof DocumentScanner["detect"];
export declare const encode: typeof DocumentScanner["encode"];
export declare const enhance: typeof DocumentScanner["enhance"];
export declare const findSheet: typeof DocumentScanner["findSheet"];
export declare const fullFrame: typeof DocumentScanner["fullFrame"];
export declare const here: typeof DocumentScanner["here"];
export declare const orderCorners: typeof DocumentScanner["orderCorners"];
export declare const paperOf: typeof DocumentScanner["paperOf"];
export declare const pixels: typeof DocumentScanner["pixels"];
export declare const rotate: typeof DocumentScanner["rotate"];
export declare const save: typeof DocumentScanner["save"];
export declare const scanPage: typeof DocumentScanner["scanPage"];
export declare const straighten: typeof DocumentScanner["straighten"];
export declare const support: typeof DocumentScanner["support"];
export declare const track: typeof DocumentScanner["track"];
export declare const useWorker: typeof DocumentScanner["useWorker"];
export declare const zip: typeof DocumentScanner["zip"];
