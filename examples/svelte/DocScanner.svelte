<script>
  import DocumentScanner from "@openlibsdev/document-scanner";

  // Scans pages with the camera (each taken by itself once the sheet holds still) or from photos, and makes one PDF.
  // onpdf gets the file: { name, blob }, at most maxBytes (the pictures are made smaller only as far as needed).
  let { mode = "bw", maxBytes = 2e6, onpdf } = $props();
  let video;
  let on = $state(false);
  let pages = $state([]);        // the clean pages: [{ blob, mode, url }]
  let note = $state("");
  let live = null;               // { cam, watch } while the camera is on
  let alive = false;

  function stop() {
    live?.watch.stop();          // stops watching the frames
    live?.cam.stop();            // turns the camera off
    live = null;
    on = false;
  }
  // the camera goes off with the component
  $effect(() => {
    alive = true;
    return () => { alive = false; stop(); };
  });

  async function add(photo) {
    const blob = await DocumentScanner.scanPage(photo, { mode });   // the sheet found, straightened and cleaned
    if (alive) pages.push({ blob, mode, url: URL.createObjectURL(blob) });
  }

  async function start() {
    note = "";
    try {
      const cam = await DocumentScanner.camera(video);        // the back camera of a phone
      if (!alive) return cam.stop();
      const watch = DocumentScanner.track(video, {
        async onSteady() { add(await DocumentScanner.capture(cam)); }   // the sheet held still: its picture
      });
      live = { cam, watch };
      on = true;
    } catch (e) {
      note = e.name === "NotAllowedError" ? "The camera is not allowed." : e.name === "NotFoundError" ? "There is no camera." : e.message;
    }
  }

  async function openPhotos(e) {
    const files = [...e.currentTarget.files];
    e.currentTarget.value = "";                                // the same photos can be chosen again
    for (const f of files) await add(f);
  }

  async function savePdf() {
    const out = await DocumentScanner.save(pages.map(({ blob, mode }) => ({ blob, mode })), { format: "pdf", maxBytes });
    const file = out.files[0];
    note = `${file.name}: ${Math.round(out.bytes / 1024)} KB` + (out.over ? ", still larger than asked" : "");
    onpdf?.(file);
  }
</script>

<video bind:this={video} muted playsinline hidden={!on} style="width: 100%; max-width: 480px"></video>
<p>
  {#if on}<button onclick={stop}>Stop</button>{:else}<button onclick={start}>Scan with the camera</button>{/if}
  <label>or open photos <input type="file" accept="image/*" multiple onchange={openPhotos} /></label>
</p>
<div style="display: flex; flex-wrap: wrap; gap: 8px">
  {#each pages as p, i (p.url)}<img src={p.url} alt="Page {i + 1}" style="height: 120px; box-shadow: 0 0 3px #888" />{/each}
</div>
<p>
  <button disabled={!pages.length} onclick={savePdf}>Save PDF ({pages.length})</button> {note}
</p>
