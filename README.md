# Document scanner

[![npm](https://img.shields.io/npm/v/@openlibsdev/document-scanner?label=npm&color=0d6efd)](https://www.npmjs.com/package/@openlibsdev/document-scanner) [![CI](https://github.com/OpenLibsDev/document-scanner/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenLibsDev/document-scanner/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-198754)](https://github.com/OpenLibsDev/document-scanner/blob/main/LICENSE) [![Texts in 29 languages](https://img.shields.io/badge/texts-29_languages-6f42c1)](https://openlibs.dev/en/lib/document-scanner/)

**Turns a photo of a sheet of paper into a clean, straight page, right in the browser: finds the sheet's four corners (also shot at an angle, on a busy table), straightens it to its true shape (A4, Letter…), makes the paper white and the text dark with the shadows taken away, and saves the pages as one PDF or as JPEG or PNG pictures within a file size you set. With the camera it finds the sheet live and can take the picture by itself once the sheet holds still. No dependencies; the work runs in a worker; the pictures never leave the device.**

[Live app](https://openlibs.dev/en/app/document-scanner/) · [Documentation](https://openlibs.dev/en/lib/document-scanner/) · [Demo page](demo/index.html) · [npm](https://www.npmjs.com/package/@openlibsdev/document-scanner) · [All OpenLibs libraries](https://openlibs.dev/en/lib/)

<a href="https://openlibs.dev/en/app/document-scanner/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/OpenLibsDev/document-scanner/main/.github/screenshots/dark.png">
    <img src="https://raw.githubusercontent.com/OpenLibsDev/document-scanner/main/.github/screenshots/light.png" alt="Document scanner: the app" width="880">
  </picture>
</a>

`@openlibsdev/document-scanner` is the code of the free [Document scanner](https://openlibs.dev/en/app/document-scanner/) app on OpenLibs, in two parts:

- **the library** — `import DocumentScanner from "@openlibsdev/document-scanner"`: an ES module with no interface and no texts, for your own UI;
- **the app** — `import { init } from "@openlibsdev/document-scanner/ui"`: the same app as on openlibs.dev, with its HTML template, styles, texts in 29 languages and a light and a dark theme, built on [App-Kit](https://github.com/OpenLibsDev/app-kit).

It runs in the browser: files are processed on the device and are not uploaded anywhere. Free, no sign-up.

**Documentation in 29 languages:** [العربية](https://openlibs.dev/ar/lib/document-scanner/) · [བོད་ཡིག](https://openlibs.dev/bo/lib/document-scanner/) · [Català](https://openlibs.dev/ca/lib/document-scanner/) · [Čeština](https://openlibs.dev/cs/lib/document-scanner/) · [Deutsch](https://openlibs.dev/de/lib/document-scanner/) · [English](https://openlibs.dev/en/lib/document-scanner/) · [Español](https://openlibs.dev/es/lib/document-scanner/) · [Euskara](https://openlibs.dev/eu/lib/document-scanner/) · [فارسی](https://openlibs.dev/fa/lib/document-scanner/) · [Français](https://openlibs.dev/fr/lib/document-scanner/) · [עברית](https://openlibs.dev/he/lib/document-scanner/) · [हिन्दी](https://openlibs.dev/hi/lib/document-scanner/) · [Hrvatski](https://openlibs.dev/hr/lib/document-scanner/) · [Magyar](https://openlibs.dev/hu/lib/document-scanner/) · [Bahasa Indonesia](https://openlibs.dev/id/lib/document-scanner/) · [Íslenska](https://openlibs.dev/is/lib/document-scanner/) · [Italiano](https://openlibs.dev/it/lib/document-scanner/) · [日本語](https://openlibs.dev/ja/lib/document-scanner/) · [한국어](https://openlibs.dev/ko/lib/document-scanner/) · [Polski](https://openlibs.dev/pl/lib/document-scanner/) · [Português](https://openlibs.dev/pt/lib/document-scanner/) · [Português (Brasil)](https://openlibs.dev/pt-BR/lib/document-scanner/) · [Română](https://openlibs.dev/ro/lib/document-scanner/) · [Русский](https://openlibs.dev/ru/lib/document-scanner/) · [Shqip](https://openlibs.dev/sq/lib/document-scanner/) · [Türkçe](https://openlibs.dev/tr/lib/document-scanner/) · [Українська](https://openlibs.dev/uk/lib/document-scanner/) · [简体中文](https://openlibs.dev/zh-Hans/lib/document-scanner/) · [繁體中文](https://openlibs.dev/zh-Hant/lib/document-scanner/)

## Install

```sh
npm install @openlibsdev/document-scanner
```

The app also needs `@openlibsdev/app-kit`, `@openlibsdev/image-forge`, `@openlibsdev/pdf-editor` and `bootstrap`:

```sh
npm install @openlibsdev/app-kit @openlibsdev/image-forge @openlibsdev/pdf-editor bootstrap
```

Or install nothing: the import maps below load everything from jsDelivr.

## The library

```js
import DocumentScanner from "@openlibsdev/document-scanner";

// a photo: a File from <input type="file">, an <img>, a <canvas>…
const sheet = await DocumentScanner.detect(file);   // { found, corners: [tl, tr, br, bl], score, width, height }
// the clean page, a Blob: the sheet straightened, the paper white, the text black
const page = await DocumentScanner.scanPage(file, { corners: sheet.corners, mode: "bw" });

// the pages in one PDF of at most 2 MB ("bw" pages go in as sharp 1-bit pictures)
const out = await DocumentScanner.save([{ blob: page, mode: "bw" }], { format: "pdf", maxBytes: 2e6 });
// out.files: [{ name: "scan.pdf", blob }], out.bytes, out.fitted

// the camera: the sheet outlined live, the picture taken once it holds still
const video = document.querySelector("video");
const cam = await DocumentScanner.camera(video);   // cam.torch(true), cam.stop()
const live = DocumentScanner.track(video, {
  onSheet(s) { draw(s.corners, s.hold); },
  async onSteady() { pages.push(await DocumentScanner.scanPage(await DocumentScanner.capture(cam))); }
});
```

Without a build step:

```html
<script type="module">
  import DocumentScanner from "https://cdn.jsdelivr.net/npm/@openlibsdev/document-scanner@1.0.0/+esm";
</script>
```

### API

- `DocumentScanner.APP` — Name, version and release date of the library: {name, version, created}.
- `DocumentScanner.DEFAULTS` — Default settings: mode "color", paper "auto", dpi 200 (with paper "fit": the PDF page is the picture's own size at this resolution), quality 0.85, format "pdf", maxBytes 0 (no limit).
- `DocumentScanner.FORMATS` — The files save() makes: "pdf", "jpeg", "png".
- `DocumentScanner.MODES` — How a page can look: "color" (the colors kept, the paper white), "gray", "bw" (black text on white: the smallest files), "original" (only straightened).
- `DocumentScanner.PAPERS` — Paper sizes in millimetres, portrait: a4, a5, letter, legal; the paper option takes these names.
- `DocumentScanner.aspect(c, width, height)` — The true width / height of a sheet in a photo, from its corners, with the perspective undone; width, height: the photo's size.
- `DocumentScanner.camera(video, o)` — Starts a camera in a <video>: o = { facing ("environment": the back camera, or "user"), deviceId, width, height }. Resolves to { stream, track, video, deviceId, facing, mirrored, torchSupported, torchOn, torch(on), zoomRange, zoom(v), stop() }; rejects with the browser's error: NotAllowedError (not allowed), NotFoundError (no camera), NotReadableError (another app holds it), SecurityError (not a secure page), NotSupportedError (no camera access in this browser).
- `DocumentScanner.cameras()` — The cameras of the device: [{ id, label, facing }]; their names show once the camera is allowed.
- `DocumentScanner.capture(cam, o)` — The camera's sharpest picture: its own full-size photo where the browser gives one (ImageCapture), else the frame of the video. cam: what camera() returned, or a <video>; o = { still (true), quality (0.95) }. Returns a JPEG Blob for detect() and scanPage().
- `DocumentScanner.detect(src)` — Finds the sheet of paper in a picture (Blob or File, <img>, <canvas>, <video>, ImageBitmap, ImageData, an address): { found, corners: [tl, tr, br, bl], score (0..1), width, height }, corners in the picture's pixels. Not found: the corners of the whole picture (a scan or a screenshot is a page as it is).
- `DocumentScanner.encode(img, type, quality)` — ImageData as a file: type "image/jpeg" (quality 0..1) or "image/png". Returns a Blob.
- `DocumentScanner.enhance(img, mode)` — A straightened page made clean: mode "color" (the paper white, shadows and the color of the light away, the colors kept), "gray", "bw" (black on white) or "original". Returns new ImageData.
- `DocumentScanner.findSheet(small, fine, width, height)` — Finds the sheet in pixels already in memory: small — the picture at most 640 px; fine — the same picture at most 1600 px, for precise edges (null: none); width, height — the size the corners are given in. Returns what detect() returns.
- `DocumentScanner.fullFrame(width, height)` — The corners of a whole picture of width × height: [{x: 0, y: 0}, {x: width, y: 0}, {x: width, y: height}, {x: 0, y: height}].
- `DocumentScanner.here` — The same steps run in this thread, without a worker: here.detect, here.scanPage, here.save, here.findSheet (the worker file calls them).
- `DocumentScanner.orderCorners(pts)` — Four points in the order of a sheet's corners: top-left, top-right, bottom-right, bottom-left.
- `DocumentScanner.paperOf(ratio, tol)` — The paper size a width / height ratio is, portrait or landscape, within tol (0.04): "a4" (any A size), "letter", "legal", or "".
- `DocumentScanner.pixels(src, max)` — The pixels of a picture (Blob or File, <img>, <canvas>, <video>, ImageBitmap, an address) as ImageData, the longer side at most max (4096); a phone photo is turned as it was taken.
- `DocumentScanner.rotate(img, turns)` — ImageData turned by quarter turns clockwise (1: 90°, 2: 180°, 3: 270°). Returns new ImageData.
- `DocumentScanner.save(pages, o)` — Makes the files of clean pages: pages = [Blob | { blob, mode }] ("bw" pages go into a PDF as 1-bit pictures: small and sharp); o = { format ("pdf", "jpeg", "png"), name ("scan"), title, paper (the PDF's page size: "auto" — A4 or Letter when the page has that shape, else as wide as A4; a4, a5, letter, legal; "fit" — the picture's own size at dpi), dpi, quality, maxBytes (0: no limit; a PDF as a whole, a picture each), onProgress(0..1) }. When a file is too big, the quality and then the size of the pictures go down only as far as needed. Returns { files: [{ name, blob }], bytes, quality, scale, fitted (made smaller to fit), over (still larger) }.
- `DocumentScanner.scanPage(src, o)` — One clean page from a photo, in one step, in the worker: o = { corners (none: found here), paper, mode ("color"), rotate (quarter turns), maxSize, width, height, type ("image/jpeg"; for "bw" "image/png"; "pixels": ImageData), quality }. Returns a Blob.
- `DocumentScanner.straighten(src, corners, o)` — Straightens the sheet of a picture: corners in its pixels; o = { paper ("auto": the sheet's true shape, exactly a paper size's shape when it is close to one; a4, a5, letter, legal: that shape; "none": the shape as measured; a number: width / height), maxSize (the page's longer side at most, 4400), width, height (a size the page should have) }. Returns ImageData.
- `DocumentScanner.support()` — What this browser can do: { camera, worker, still, pdf }; camera: a camera API on a secure page; still: the camera's own full-size photos (ImageCapture); pdf: CompressionStream, for black and white pages as small 1-bit pictures.
- `DocumentScanner.track(video, o)` — Watches the frames of a <video> for the sheet until stop(): o = { onSheet(sheet), onSteady(sheet), onError(e), interval (150 ms), size (the frame's longer side looked at, 480), steadyMs (900) }. sheet = { found, corners (in the video's pixels, smoothed between frames), score, steady, hold (0..1: how long it has held still), taken, width, height }. onSteady comes once the sheet has held still for steadyMs, and again only for the next sheet. The frames are looked at in a worker of their own.
- `DocumentScanner.useWorker(on)` — useWorker(false) keeps the work in the page, useWorker(true) sends it to a worker again (where the browser can start one). Returns the setting.
- `DocumentScanner.zip(files)` — Files in one ZIP: files = [{ name, blob }] (stored as they are: pictures and PDFs are compressed already). Returns a Blob.

`DocumentScanner.track(video, options)` returns an object (`live`):

- `live.pause()` — Pauses: no frame is looked at until resume().
- `live.rearm()` — Lets onSteady come again for the sheet already taken (to take it once more).
- `live.resume()` — Goes on watching after a pause; the sheet has to hold still again.
- `live.running` — Whether it is watching now: not stopped and not paused.
- `live.stop()` — Stops watching the frames; the camera stays on (stop it with the camera's stop()).
- `live.took()` — Tells that a picture was taken another way (a button): onSteady then waits for the next sheet.

The full reference, in 29 languages: https://openlibs.dev/en/lib/document-scanner/ · TypeScript types: `index.d.ts`.

## React, Vue and Svelte

Ready components, one file each: they draw when they mount, follow new props and clean up when they unmount.

- React 18 and 19: [`examples/react/DocScanner.jsx`](https://github.com/OpenLibsDev/document-scanner/blob/main/examples/react/DocScanner.jsx)
- Vue 3 (`<script setup>`): [`examples/vue/DocScanner.vue`](https://github.com/OpenLibsDev/document-scanner/blob/main/examples/vue/DocScanner.vue)
- Svelte 5 (runes): [`examples/svelte/DocScanner.svelte`](https://github.com/OpenLibsDev/document-scanner/blob/main/examples/svelte/DocScanner.svelte)

Install the library with npm. With server rendering (Next.js, Nuxt, SvelteKit), show the component only in the browser. On the [documentation page](https://openlibs.dev/en/lib/document-scanner/#usage) each one opens as a ready Vite project on StackBlitz.

## The app

The whole app in a page of yours: Bootstrap 5.3 for the look, an import map for the modules, an element where the app goes.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Document scanner</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.9/dist/css/bootstrap.min.css">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css">
  <script type="importmap">
  {
    "imports": {
      "@openlibsdev/document-scanner": "https://cdn.jsdelivr.net/npm/@openlibsdev/document-scanner@1.0.0/src/document-scanner.js",
      "@openlibsdev/document-scanner/ui": "https://cdn.jsdelivr.net/npm/@openlibsdev/document-scanner@1.0.0/src/document-scanner_ui.js",
      "@openlibsdev/document-scanner/": "https://cdn.jsdelivr.net/npm/@openlibsdev/document-scanner@1.0.0/",
      "@openlibsdev/app-kit": "https://cdn.jsdelivr.net/npm/@openlibsdev/app-kit@1.1.0/src/app-kit/app-kit.js",
      "@openlibsdev/app-kit/shared/": "https://cdn.jsdelivr.net/npm/@openlibsdev/app-kit@1.1.0/src/shared/",
      "@openlibsdev/image-forge": "https://cdn.jsdelivr.net/npm/@openlibsdev/image-forge@1.1.0/src/image-forge.js",
      "@openlibsdev/image-forge/ui": "https://cdn.jsdelivr.net/npm/@openlibsdev/image-forge@1.1.0/src/image-forge_ui.js",
      "@openlibsdev/image-forge/": "https://cdn.jsdelivr.net/npm/@openlibsdev/image-forge@1.1.0/",
      "@openlibsdev/pdf-editor": "https://cdn.jsdelivr.net/npm/@openlibsdev/pdf-editor@1.1.0/src/pdf-editor.js",
      "@openlibsdev/pdf-editor/ui": "https://cdn.jsdelivr.net/npm/@openlibsdev/pdf-editor@1.1.0/src/pdf-editor_ui.js",
      "@openlibsdev/pdf-editor/": "https://cdn.jsdelivr.net/npm/@openlibsdev/pdf-editor@1.1.0/",
      "@openlibsdev/text-to-speech": "https://cdn.jsdelivr.net/npm/@openlibsdev/text-to-speech@1.0.0/src/text-to-speech.js",
      "@openlibsdev/text-to-speech/ui": "https://cdn.jsdelivr.net/npm/@openlibsdev/text-to-speech@1.0.0/src/text-to-speech_ui.js",
      "@openlibsdev/text-to-speech/": "https://cdn.jsdelivr.net/npm/@openlibsdev/text-to-speech@1.0.0/",
      "@openlibsdev/font-forge": "https://cdn.jsdelivr.net/npm/@openlibsdev/font-forge@1.1.0/src/font-forge.js",
      "@openlibsdev/font-forge/ui": "https://cdn.jsdelivr.net/npm/@openlibsdev/font-forge@1.1.0/src/font-forge_ui.js",
      "@openlibsdev/font-forge/": "https://cdn.jsdelivr.net/npm/@openlibsdev/font-forge@1.1.0/",
      "@embedpdf/pdfium": "https://cdn.jsdelivr.net/npm/@embedpdf/pdfium@2.15.1/dist/index.browser.js",
      "@embedpdf/pdfium/pdfium.wasm": "https://cdn.jsdelivr.net/npm/@embedpdf/pdfium@2.15.1/dist/pdfium.wasm",
      "@imagemagick/magick-wasm": "https://cdn.jsdelivr.net/npm/@imagemagick/magick-wasm@0.0.35/dist/index.js",
      "@imagemagick/magick-wasm/magick.wasm": "https://cdn.jsdelivr.net/npm/@imagemagick/magick-wasm@0.0.35/dist/magick.wasm",
      "@popperjs/core": "https://cdn.jsdelivr.net/npm/@popperjs/core@2.11.8/+esm",
      "@simonwep/pickr": "https://cdn.jsdelivr.net/npm/@simonwep/pickr@1.10.2/dist/pickr.min.mjs",
      "@simonwep/pickr/dist/themes/classic.min.css": "https://cdn.jsdelivr.net/npm/@simonwep/pickr@1.10.2/dist/themes/classic.min.css",
      "bootstrap": "https://cdn.jsdelivr.net/npm/bootstrap@5.3.9/dist/js/bootstrap.esm.min.js",
      "dejavu-fonts/": "https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/",
      "google-fonts/": "https://fonts.googleapis.com/",
      "harfbuzzjs": "https://cdn.jsdelivr.net/npm/harfbuzzjs@1.6.4/dist/index.mjs",
      "imagetracerjs": "https://cdn.jsdelivr.net/npm/imagetracerjs@1.2.6/+esm",
      "jspdf": "https://cdn.jsdelivr.net/npm/jspdf@4.2.1/+esm"
    }
  }
  </script>
</head>
<body>
  <main class="container py-3">
    <div data-ol-mount></div>
  </main>
  <script type="module">
    import { init } from "@openlibsdev/document-scanner/ui";
    const app = await init({ lang: "en" });
  </script>
</body>
</html>
```

`init(options)` builds the app and resolves with it (`App` in `ui.d.ts`):

- `lang` — the language of its texts, one of the 29 below; `"en"` by default;
- `mount` — where it goes: an element or a CSS selector; by default the element with `data-ol-mount`, else the end of `<body>`;
- `template` — the address of your own template (see below).

The running app: `app.setLang("de")`, `app.log("ok", "Done")`, `app.project()` (the project as an object), `app.exportProject()`, `app.openProject(data)`, `app.t(key)` …

### Language and theme

The texts come in 29 languages: `ar`, `bo`, `ca`, `cs`, `de`, `en`, `es`, `eu`, `fa`, `fr`, `he`, `hi`, `hr`, `hu`, `id`, `is`, `it`, `ja`, `ko`, `pl`, `pt`, `pt-BR`, `ro`, `ru`, `sq`, `tr`, `uk`, `zh-Hans`, `zh-Hant`. Switch without a reload with `app.setLang(code)` or with the event the OpenLibs apps listen to:

```js
document.dispatchEvent(new CustomEvent("app:lang", { detail: { code: "de" } }));
```

The app sets `<html lang dir>`: Arabic, Hebrew and Persian go right to left.

The light or dark look is Bootstrap's `data-bs-theme` on `<html>`. After you switch it, tell the app, so that what it draws itself (canvases, previews) follows:

```js
document.documentElement.setAttribute("data-bs-theme", "dark");
document.dispatchEvent(new CustomEvent("app:theme", { detail: { mode: "dark", dark: true } }));
```

### The template

The app's markup is `src/document-scanner_tpl.html`: blocks (`<template data-block="name">`) that go into App-Kit's frame — the title bar, the toolbar, the "Settings" and "Result" cards, the windows. Its texts are keys (`data-i18n="key"`), filled from `src/locales/<lang>.json`.

- **One block of your own**: put `<template data-block="name">…</template>` into your page; the app takes it instead of its own.
- **A template of your own**: copy `src/document-scanner_tpl.html`, change it, and pass its address: `init({ template: "/my/document-scanner_tpl.html" })`.
- **Only some blocks**: a template that builds on this one gives only the blocks it changes: `<template data-extends="@openlibsdev/document-scanner/src/document-scanner_tpl.html"></template>` and then its blocks (the address is found through the import map).

Keep the `id` and `data-*` attributes the code uses; the classes and the layout are yours. The common styles are `src/shared/layout.css` of App-Kit (linked by the app when the page does not), its own are in `src/document-scanner.css`.

### Working offline

The toolbar gets an **Offline** button: it keeps the app and everything it needs on the device, so the app opens and works without the network. It needs one file on your site, App-Kit's service worker: copy `src/app-kit/offline-worker.js` of `@openlibsdev/app-kit` next to your page as `sw.js` and register it there:

```html
<script>
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");
</script>
```

Without it there is no button, so a page never shows one that cannot work. The worker serves only the files the button kept (your site's files from the network first, so an update is never mixed with old code; the kept copy only without the network); every other request of your site goes to the network as before. The button's texts come in the 29 languages.

### Demo

`demo/index.html` is a page with the app, a light / dark switch and a language menu. Serve the package folder and open it:

```sh
npx serve .
# then http://localhost:3000/demo/
```

It loads the package's own files from `../src/` and the rest from jsDelivr. Its `sw.js` is App-Kit's worker: the Offline button works there too.

## Dependencies

| Package | Version | License |
|---|---|---|
| [@embedpdf/pdfium](https://v2.embedpdf.com/docs/pdfium/introduction) | 2.15.1 | MIT |
| [@imagemagick/magick-wasm](https://github.com/dlemstra/magick-wasm) | 0.0.35 | Apache-2.0 |
| [@popperjs/core](https://github.com/floating-ui/floating-ui) | 2.11.8 | MIT |
| [@simonwep/pickr](https://github.com/simonwep/pickr#readme) | 1.10.2 | MIT |
| [bootstrap](https://getbootstrap.com/) | 5.3.9 | MIT |
| [bootstrap-icons](https://icons.getbootstrap.com/) | 1.11.3 | MIT |
| [dejavu-fonts-ttf](https://dejavu-fonts.github.io/) | 2.37.3 | Bitstream-Vera |
| [Google Fonts](https://fonts.google.com/) |  | OFL-1.1 (each font its own) |
| [harfbuzzjs](https://harfbuzz.github.io/harfbuzzjs) | 1.6.4 | MIT |
| [imagetracerjs](https://github.com/jankovicsandras/imagetracerjs#readme) | 1.2.6 | Unlicense |
| [jspdf](https://github.com/parallax/jsPDF) | 4.2.1 | MIT |

Each is loaded from its own address (jsDelivr, esm.sh, unpkg or the import map you give); this package holds none of their files.

## Contributing

Bug reports, ideas and better translations are welcome: see [CONTRIBUTING.md](https://github.com/OpenLibsDev/document-scanner/blob/main/CONTRIBUTING.md). A security problem: please report it privately, as [SECURITY.md](https://github.com/OpenLibsDev/document-scanner/blob/main/SECURITY.md) says.

## License

MIT © 2026 OpenLibs team · [openlibs.dev](https://openlibs.dev)
