import { createLoadBar, fetchAll, explainError } from "./loader.js";

const video = document.getElementById("cam");
const fx = document.getElementById("fx");
const ctx = fx.getContext("2d");
const loadBar = createLoadBar();

// --- Tuning ---
// Mouth thresholds. Vertical distance between upper/lower lip centers.
// Two values (hysteresis): the mouth counts as open above MOUTH_OPEN and only
// counts as closed again below MOUTH_CLOSE, so it doesn't flicker at the edge.
const MOUTH_OPEN = 0.035;
const MOUTH_CLOSE = 0.022;
// How long (ms) to keep using the last known face and fingertips when the
// tracker misses a few frames, for example when a fast moving finger blurs.
const TRACKING_GRACE_MS = 250;
// Eyebrow raise threshold: 0.1 = clearly raised.
const EYEBROW_RAISE = 0.11;
// Fire particle settings.
const FIRE_PER_FRAME = 12;

// --- Camera ---
async function startCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: 1280, height: 720, facingMode: "user" },
  });
  video.srcObject = stream;
  await new Promise((res) => {
    video.addEventListener("loadeddata", res, { once: true });
  });
  fx.width = video.videoWidth;
  fx.height = video.videoHeight;
}

// --- MediaPipe ---
let faceLandmarker;
let handLandmarker;

const VISION_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const FACE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const HAND_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

async function startMediaPipe() {
  // The runtime and both models download at the same time. The library is
  // imported here instead of at the top, so the load bar shows right away.
  loadBar.step("Loading MediaPipe...");
  const filesetPromise = import(VISION_URL).then((vision) =>
    vision.FilesetResolver.forVisionTasks(WASM_URL).then((fileset) => ({
      vision,
      fileset,
    })),
  );
  const [faceModel, handModel] = await fetchAll(
    [FACE_MODEL_URL, HAND_MODEL_URL],
    (loaded, total) =>
      loadBar.progress("Downloading face and hand models...", loaded, total),
  );
  const { vision, fileset } = await filesetPromise;
  const { FaceLandmarker, HandLandmarker } = vision;

  loadBar.step("Starting face and hand tracking...");
  [faceLandmarker, handLandmarker] = await Promise.all([
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: faceModel, delegate: "GPU" },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: false,
    }),
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: handModel, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
    }),
  ]);
}

// --- Landmarks ---
// Named to match the Face Mesh Landmarks reference
// See: https://www.sanderdesnaijer.com/blog/mediapipe-face-mesh-landmarks
const FACE = {
  iris: { left: 468, right: 473 },
  mouth: { upperLip: 13, lowerLip: 14 },
  eyebrows: { left: 52, right: 282 },
  forehead: { top: 10 },
  jaw: { chin: 152 },
};

const HAND = {
  indexFingerTip: 8,
};

function faceHeight(lm) {
  return Math.abs(lm[FACE.jaw.chin].y - lm[FACE.forehead.top].y);
}

let mouthIsOpen = false;

function mouthOpen(lm) {
  const fh = faceHeight(lm);
  const dist =
    Math.abs(lm[FACE.mouth.upperLip].y - lm[FACE.mouth.lowerLip].y) / fh;
  // Open above MOUTH_OPEN, closed below MOUTH_CLOSE, otherwise keep the last state
  if (dist > MOUTH_OPEN) mouthIsOpen = true;
  else if (dist < MOUTH_CLOSE) mouthIsOpen = false;
  return { open: mouthIsOpen, value: dist };
}

function eyebrowRaise(lm) {
  const fh = faceHeight(lm);

  // Iris centers (already used for lasers)
  const leftEye = lm[FACE.iris.left];
  const rightEye = lm[FACE.iris.right];

  // Eyebrow “peak” points
  const leftBrow = lm[FACE.eyebrows.left];
  const rightBrow = lm[FACE.eyebrows.right];

  // y increases downward; eyebrow higher => smaller y
  const leftGap = (leftEye.y - leftBrow.y) / fh;
  const rightGap = (rightEye.y - rightBrow.y) / fh;

  const avg = (leftGap + rightGap) / 2;
  return { raised: avg > EYEBROW_RAISE, value: avg, leftGap, rightGap };
}

// --- Drawing ---
function toPx(p) {
  return { x: p.x * fx.width, y: p.y * fx.height };
}

function drawLaser(fromN, toN) {
  const from = toPx(fromN);
  const to = toPx(toN);

  // Outer red glow
  ctx.strokeStyle = "rgba(255, 30, 30, 0.55)";
  ctx.lineWidth = 28;
  ctx.shadowBlur = 35;
  ctx.shadowColor = "red";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();

  // Mid orange
  ctx.strokeStyle = "rgba(255, 140, 50, 0.85)";
  ctx.lineWidth = 12;
  ctx.shadowBlur = 18;
  ctx.shadowColor = "orange";
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();

  // Hot white core
  ctx.strokeStyle = "white";
  ctx.lineWidth = 3;
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

function drawPupilGlow(irisN) {
  const p = toPx(irisN);

  // Smaller, harder-edged "Terminator" style pupil with a subtle glow
  const outerR = 9;
  const innerR = 4;

  const prevComp = ctx.globalCompositeOperation;
  const prevShadowBlur = ctx.shadowBlur;
  const prevShadowColor = ctx.shadowColor;
  ctx.globalCompositeOperation = "source-over";

  // Soft outer glow
  ctx.shadowBlur = 10;
  ctx.shadowColor = "rgba(255, 0, 0, 0.5)";

  // Dark red outer disc
  ctx.fillStyle = "rgba(120, 0, 0, 0.95)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, outerR, 0, Math.PI * 2);
  ctx.fill();

  // Bright red inner disc
  ctx.shadowBlur = 6;
  ctx.shadowColor = "rgba(255, 40, 40, 0.8)";
  ctx.fillStyle = "rgba(255, 0, 0, 1)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, innerR, 0, Math.PI * 2);
  ctx.fill();

  // Small hot white core (no additional glow)
  ctx.shadowBlur = 0;
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalCompositeOperation = prevComp;
  ctx.shadowBlur = prevShadowBlur;
  ctx.shadowColor = prevShadowColor;
}

// --- Fire particles ---
const particles = [];

function spawnFire(x, y, count) {
  for (let i = 0; i < count; i++) {
    particles.push({
      x: x + (Math.random() - 0.5) * 30,
      y: y + (Math.random() - 0.5) * 30,
      vx: (Math.random() - 0.5) * 2.5,
      vy: -Math.random() * 1.5 - 0.5,
      life: 1,
      size: Math.random() * 14 + 10,
    });
  }
}

function updateAndDrawFire() {
  ctx.globalCompositeOperation = "lighter";
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy -= 0.03;
    p.vx *= 0.98;
    p.life -= 0.012;
    if (p.life <= 0) {
      particles.splice(i, 1);
      continue;
    }
    const hue = 15 + p.life * 45;
    ctx.fillStyle = `hsla(${hue}, 100%, 60%, ${p.life * 0.85})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
}

// --- Main loop ---
let lastTime = -1;

// Last good tracking results, reused for a short time when a frame misses
let lastFace = null;
let lastFaceSeen = -Infinity;
let trackedHands = []; // [{ finger, seen }], at most two

// Keep each hand on its own clock. When one of two hands is missed for a
// frame, only that hand is filled in from memory, so the beams don't both
// jump to the remaining finger and back.
function trackHands(fingers, now) {
  const previous = [...trackedHands];
  const next = [];
  for (const finger of fingers) {
    // This detection replaces the closest hand we were already tracking
    let best = -1;
    let bestDist = Infinity;
    previous.forEach((h, i) => {
      const d = Math.hypot(h.finger.x - finger.x, h.finger.y - finger.y);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    if (best !== -1) previous.splice(best, 1);
    next.push({ finger, seen: now });
  }
  // Hands missing from this frame stay for a short grace period
  for (const h of previous) {
    if (now - h.seen < TRACKING_GRACE_MS) next.push(h);
  }
  trackedHands = next.slice(0, 2);
  return trackedHands;
}

// The tracker sometimes reports one hand twice. Drop fingertips that sit
// almost on top of each other.
function uniqueFingers(fingers) {
  const out = [];
  for (const f of fingers) {
    if (!out.some((o) => Math.hypot(o.x - f.x, o.y - f.y) < 0.04)) out.push(f);
  }
  return out;
}

function loop() {
  requestAnimationFrame(loop);

  if (!faceLandmarker || !handLandmarker || video.readyState < 2) return;

  const now = performance.now();
  if (now <= lastTime) return;
  lastTime = now;

  const faceRes = faceLandmarker.detectForVideo(video, now);
  const handRes = handLandmarker.detectForVideo(video, now);

  ctx.clearRect(0, 0, fx.width, fx.height);

  // Face: use this frame's result, or the last one if it was lost only briefly
  if (faceRes.faceLandmarks && faceRes.faceLandmarks.length > 0) {
    lastFace = faceRes.faceLandmarks[0];
    lastFaceSeen = now;
  }
  const hasFace = lastFace && now - lastFaceSeen < TRACKING_GRACE_MS;

  // Hands: same idea, per hand, so a blurred finger doesn't switch its laser off
  const fingers = uniqueFingers(
    (handRes.landmarks || []).map((landmarks) => landmarks[HAND.indexFingerTip]),
  );
  const hands = trackHands(fingers, now);
  const hasHand = hands.length > 0;

  if (!hasFace) {
    updateAndDrawFire();
    return;
  }

  const lm = lastFace;
  const mouth = mouthOpen(lm);
  const brows = eyebrowRaise(lm);

  // Red glowing pupils when eyebrows are raised (independent of lasers)
  if (brows.raised) {
    drawPupilGlow(lm[FACE.iris.left]);
    drawPupilGlow(lm[FACE.iris.right]);
  }

  // Fire when mouth is open AND at least one hand is visible
  const firing = mouth.open && hasHand;

  if (firing) {
    // Pair by screen position: the eye on the left aims at the finger on the
    // left, so the two beams never cross. With one hand both eyes aim at it.
    const eyes = [lm[FACE.iris.left], lm[FACE.iris.right]].sort((a, b) => a.x - b.x);
    const targets = hands.map((h) => h.finger).sort((a, b) => a.x - b.x);
    eyes.forEach((eye, i) => drawLaser(eye, targets[Math.min(i, targets.length - 1)]));
    for (const target of targets) {
      const p = toPx(target);
      spawnFire(p.x, p.y, FIRE_PER_FRAME);
    }
  }

  updateAndDrawFire();
}

async function initialize() {
  try {
    await startMediaPipe();
    loadBar.step("Starting camera...", "Allow camera access if your browser asks");
    await startCamera();
    loadBar.done();
    loop();
  } catch (err) {
    loadBar.error(explainError(err));
    console.error(err);
  }
}

// --- Boot ---
initialize();
