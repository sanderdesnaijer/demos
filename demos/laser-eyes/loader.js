// Loading UI for the Laser Eyes demo and the step-by-step tutorial.
//
// The slow part of starting MediaPipe is downloading the model files
// (about 3.6 MB for the face model and 7.5 MB for the hand model), so we
// fetch them ourselves to show real download progress, then hand the bytes
// to MediaPipe with `modelAssetBuffer`.

// Used for the progress bar when the server doesn't send a Content-Length
const FALLBACK_SIZE = 4_000_000;

const STYLE = `
  .loadbar {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: min(360px, calc(100vw - 48px));
    z-index: 20;
    padding: 18px 20px;
    border-radius: 10px;
    background: rgba(0, 0, 0, 0.8);
    border: 1px solid rgba(255, 255, 255, 0.15);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    color: #fff;
    text-align: left;
  }
  .loadbar[hidden] { display: none; }
  .loadbar-text { font-size: 14px; font-weight: 600; }
  .loadbar-track {
    position: relative;
    height: 6px;
    margin: 12px 0 8px;
    border-radius: 3px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.12);
  }
  .loadbar-fill {
    height: 100%;
    width: 0%;
    border-radius: 3px;
    background: linear-gradient(90deg, #ff8c32, #ff1e1e);
    box-shadow: 0 0 10px rgba(255, 40, 40, 0.8);
    transition: width 0.2s ease-out;
  }
  /* No known progress: a short segment sweeps back and forth */
  .loadbar--busy .loadbar-fill {
    width: 30%;
    transition: none;
    animation: loadbar-sweep 1.2s ease-in-out infinite alternate;
  }
  @keyframes loadbar-sweep {
    from { transform: translateX(-10%); }
    to   { transform: translateX(245%); }
  }
  .loadbar-detail { font-size: 12px; opacity: 0.65; min-height: 1em; }
  .loadbar--error .loadbar-fill { background: #ff1e1e; width: 100%; animation: none; }
  @media (prefers-reduced-motion: reduce) {
    .loadbar--busy .loadbar-fill { animation: none; width: 100%; opacity: 0.4; }
  }
`;

/**
 * Create the load bar and add it to the page. Returns a small controller.
 * `step(text)` shows a phase without known progress (sweeping bar),
 * `progress(text, loaded, total)` shows a filling bar with megabytes,
 * `error(text)` keeps the panel visible with the message, `done()` hides it.
 */
export function createLoadBar() {
  if (!document.getElementById("loadbar-style")) {
    const style = document.createElement("style");
    style.id = "loadbar-style";
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  const el = document.createElement("div");
  el.className = "loadbar loadbar--busy";
  el.setAttribute("role", "progressbar");
  el.setAttribute("aria-valuemin", "0");
  el.setAttribute("aria-valuemax", "100");
  el.hidden = true;
  el.innerHTML = `
    <div class="loadbar-text" aria-live="polite"></div>
    <div class="loadbar-track"><div class="loadbar-fill"></div></div>
    <div class="loadbar-detail"></div>
  `;
  document.body.appendChild(el);

  const text = el.querySelector(".loadbar-text");
  const fill = el.querySelector(".loadbar-fill");
  const detail = el.querySelector(".loadbar-detail");
  let slowTimer = null;

  function show(label) {
    el.hidden = false;
    el.classList.remove("loadbar--error");
    text.textContent = label;
    el.setAttribute("aria-valuetext", label);
  }

  return {
    step(label, hint = "") {
      show(label);
      el.classList.add("loadbar--busy");
      el.removeAttribute("aria-valuenow");
      fill.style.width = "";
      detail.textContent = hint;
    },
    progress(label, loaded, total) {
      show(label);
      el.classList.remove("loadbar--busy");
      const pct = total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
      fill.style.width = `${pct.toFixed(1)}%`;
      el.setAttribute("aria-valuenow", String(Math.round(pct)));
      detail.textContent = `${mb(loaded)} of ${mb(total)} MB`;
      // Tell people why it takes a while when the download is slow
      clearTimeout(slowTimer);
      if (pct < 100) {
        slowTimer = setTimeout(() => {
          detail.textContent = `${mb(loaded)} of ${mb(total)} MB, only needed on the first visit`;
        }, 6000);
      }
    },
    error(message) {
      clearTimeout(slowTimer);
      show("Something went wrong");
      el.classList.remove("loadbar--busy");
      el.classList.add("loadbar--error");
      detail.textContent = message;
    },
    done() {
      clearTimeout(slowTimer);
      el.hidden = true;
    },
  };
}

function mb(bytes) {
  return (bytes / 1_000_000).toFixed(1);
}

/**
 * Download several files in parallel and report the combined progress.
 * Resolves to an array of Uint8Array, in the same order as `urls`.
 */
export async function fetchAll(urls, onProgress) {
  const loaded = urls.map(() => 0);
  const totals = urls.map(() => FALLBACK_SIZE);
  const report = () =>
    onProgress(
      loaded.reduce((a, b) => a + b, 0),
      totals.reduce((a, b) => a + b, 0),
    );

  // Wait for every response's headers first, so the total size is known
  // before the bar starts moving and doesn't jump back halfway
  const responses = await Promise.all(urls.map((url) => fetch(url)));
  responses.forEach((res, i) => {
    if (!res.ok) throw new Error(`Download failed (${res.status}): ${urls[i]}`);
    const length = Number(res.headers.get("content-length"));
    if (length > 0) totals[i] = length;
  });
  report();

  return Promise.all(
    responses.map(async (res, i) => {

      // No stream support: fall back to a plain download
      if (!res.body) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        loaded[i] = totals[i] = bytes.length;
        report();
        return bytes;
      }

      const reader = res.body.getReader();
      const chunks = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded[i] += value.length;
        if (loaded[i] > totals[i]) totals[i] = loaded[i];
        report();
      }
      totals[i] = loaded[i];
      report();

      const bytes = new Uint8Array(loaded[i]);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return bytes;
    }),
  );
}

/** A friendlier message for the errors people actually run into. */
export function explainError(err) {
  if (err?.name === "NotAllowedError") {
    return "Camera access was blocked. Allow the camera in your browser's address bar and reload the page.";
  }
  if (err?.name === "NotFoundError") {
    return "No webcam was found. Connect a camera and reload the page.";
  }
  if (err?.name === "NotReadableError") {
    return "The webcam is in use by another app or tab. Close it there and reload the page.";
  }
  return err?.message || String(err);
}
