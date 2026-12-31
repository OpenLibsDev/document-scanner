<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import DocumentScanner from "@openlibsdev/document-scanner";

// Scans pages with the camera (each taken by itself once the sheet holds still) or from photos, and makes one PDF.
// The "pdf" event gives the file: { name, blob }, at most maxBytes (the pictures are made smaller only as far as needed).
const props = defineProps({ mode: { type: String, default: "bw" }, maxBytes: { type: Number, default: 2e6 } });
const emit = defineEmits(["pdf"]);
const video = ref(null);
const on = ref(false);
const pages = ref([]);       // the clean pages: [{ blob, mode, url }]
const note = ref("");
let live = null;             // { cam, watch } while the camera is on
let alive = false;

function stop() {
  live?.watch.stop();        // stops watching the frames
  live?.cam.stop();          // turns the camera off
  live = null;
  on.value = false;
}
// the camera goes off with the component
onMounted(() => { alive = true; });
onUnmounted(() => { alive = false; stop(); });

async function add(photo) {
  const blob = await DocumentScanner.scanPage(photo, { mode: props.mode });   // the sheet found, straightened and cleaned
  if (alive) pages.value.push({ blob, mode: props.mode, url: URL.createObjectURL(blob) });
}

async function start() {
  note.value = "";
  try {
    const cam = await DocumentScanner.camera(video.value);    // the back camera of a phone
    if (!alive) return cam.stop();
    const watch = DocumentScanner.track(video.value, {
      async onSteady() { add(await DocumentScanner.capture(cam)); }   // the sheet held still: its picture
    });
    live = { cam, watch };
    on.value = true;
  } catch (e) {
    note.value = e.name === "NotAllowedError" ? "The camera is not allowed." : e.name === "NotFoundError" ? "There is no camera." : e.message;
  }
}

async function openPhotos(e) {
  const files = [...e.target.files];
  e.target.value = "";                                        // the same photos can be chosen again
  for (const f of files) await add(f);
}

async function savePdf() {
  const out = await DocumentScanner.save(pages.value.map(({ blob, mode }) => ({ blob, mode })), { format: "pdf", maxBytes: props.maxBytes });
  const file = out.files[0];
  note.value = `${file.name}: ${Math.round(out.bytes / 1024)} KB` + (out.over ? ", still larger than asked" : "");
  emit("pdf", file);
}
</script>

<template>
  <video ref="video" muted playsinline v-show="on" style="width: 100%; max-width: 480px" />
  <p>
    <button v-if="on" @click="stop">Stop</button>
    <button v-else @click="start">Scan with the camera</button>
    <label> or open photos <input type="file" accept="image/*" multiple @change="openPhotos" /></label>
  </p>
  <div style="display: flex; flex-wrap: wrap; gap: 8px">
    <img v-for="(p, i) in pages" :key="p.url" :src="p.url" :alt="`Page ${i + 1}`" style="height: 120px; box-shadow: 0 0 3px #888" />
  </div>
  <p>
    <button :disabled="!pages.length" @click="savePdf">Save PDF ({{ pages.length }})</button> {{ note }}
  </p>
</template>
