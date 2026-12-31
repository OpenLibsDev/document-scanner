import { useEffect, useRef, useState } from "react";
import DocumentScanner from "@openlibsdev/document-scanner";

// Scans pages with the camera (each taken by itself once the sheet holds still) or from photos, and makes one PDF.
// onPdf gets the file: { name, blob }, at most maxBytes (the pictures are made smaller only as far as needed).
export default function DocScanner({ mode = "bw", maxBytes = 2e6, onPdf }) {
  const video = useRef(null);
  const live = useRef(null);                       // { cam, watch } while the camera is on
  const alive = useRef(false);
  const [on, setOn] = useState(false);
  const [pages, setPages] = useState([]);          // the clean pages: [{ blob, mode, url }]
  const [note, setNote] = useState("");

  function stop() {
    live.current?.watch.stop();                    // stops watching the frames
    live.current?.cam.stop();                      // turns the camera off
    live.current = null;
    setOn(false);
  }
  // the camera goes off with the component
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; stop(); };
  }, []);

  async function add(photo) {
    const blob = await DocumentScanner.scanPage(photo, { mode });  // the sheet found, straightened and cleaned
    if (alive.current) setPages((p) => [...p, { blob, mode, url: URL.createObjectURL(blob) }]);
  }

  async function start() {
    setNote("");
    try {
      const cam = await DocumentScanner.camera(video.current);     // the back camera of a phone
      if (!alive.current) return cam.stop();
      const watch = DocumentScanner.track(video.current, {
        async onSteady() { add(await DocumentScanner.capture(cam)); }   // the sheet held still: its picture
      });
      live.current = { cam, watch };
      setOn(true);
    } catch (e) {
      setNote(e.name === "NotAllowedError" ? "The camera is not allowed." : e.name === "NotFoundError" ? "There is no camera." : e.message);
    }
  }

  async function openPhotos(e) {
    const files = [...e.target.files];
    e.target.value = "";                                           // the same photos can be chosen again
    for (const f of files) await add(f);
  }

  async function savePdf() {
    const out = await DocumentScanner.save(pages.map(({ blob, mode }) => ({ blob, mode })), { format: "pdf", maxBytes });
    const file = out.files[0];
    setNote(`${file.name}: ${Math.round(out.bytes / 1024)} KB` + (out.over ? ", still larger than asked" : ""));
    onPdf?.(file);
  }

  return (
    <div>
      <video ref={video} muted playsInline hidden={!on} style={{ width: "100%", maxWidth: 480 }} />
      <p>
        {on ? <button onClick={stop}>Stop</button> : <button onClick={start}>Scan with the camera</button>}{" "}
        <label>or open photos <input type="file" accept="image/*" multiple onChange={openPhotos} /></label>
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {pages.map((p, i) => <img key={p.url} src={p.url} alt={`Page ${i + 1}`} style={{ height: 120, boxShadow: "0 0 3px #888" }} />)}
      </div>
      <p>
        <button disabled={!pages.length} onClick={savePdf}>Save PDF ({pages.length})</button> {note}
      </p>
    </div>
  );
}
