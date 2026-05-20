import {
  FaceLandmarker,
  HandLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const video = document.getElementById("cam");
const fx = document.getElementById("fx");
const ctx = fx.getContext("2d");
const status = document.getElementById("status");

// --- Tuning ---
// Mouth open threshold. Vertical distance between upper/lower lip centers.
const MOUTH_OPEN = 0.035;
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

async function startMediaPipe() {
  const fileset = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
  );
  faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: false,
  });
  handLandmarker = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numHands: 2,
  });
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

function mouthOpen(lm) {
  const fh = faceHeight(lm);
  const dist =
    Math.abs(lm[FACE.mouth.upperLip].y - lm[FACE.mouth.lowerLip].y) / fh;
  return { open: dist > MOUTH_OPEN, value: dist };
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

function loop() {
  requestAnimationFrame(loop);

  if (!faceLandmarker || !handLandmarker || video.readyState < 2) return;

  const now = performance.now();
  if (now <= lastTime) return;
  lastTime = now;

  const faceRes = faceLandmarker.detectForVideo(video, now);
  const handRes = handLandmarker.detectForVideo(video, now);

  ctx.clearRect(0, 0, fx.width, fx.height);

  const hasFace = faceRes.faceLandmarks && faceRes.faceLandmarks.length > 0;
  const hasHand = handRes.landmarks && handRes.landmarks.length > 0;

  if (!hasFace) {
    updateAndDrawFire();
    return;
  }

  const lm = faceRes.faceLandmarks[0];
  const mouth = mouthOpen(lm);
  const brows = eyebrowRaise(lm);

  // Red glowing pupils when eyebrows are raised (independent of lasers)
  if (brows.raised) {
    drawPupilGlow(lm[FACE.iris.left]);
    drawPupilGlow(lm[FACE.iris.right]);
  }

  // Fire when mouth is open AND at least one hand is visible
  const handCount = hasHand ? handRes.landmarks.length : 0;
  const firing = mouth.open && hasHand;

  // Build a list of hands with their index (to pair with handedness)
  // MediaPipe handedness[i] corresponds to landmarks[i]
  const hands = [];
  for (let i = 0; i < handCount; i++) {
    const label = handRes.handednesses[i][0].categoryName; // "Left" or "Right"
    hands.push({ label, finger: handRes.landmarks[i][HAND.indexFingerTip] });
  }

  if (firing) {
    if (handCount === 1) {
      drawLaser(lm[FACE.iris.left], hands[0].finger);
      drawLaser(lm[FACE.iris.right], hands[0].finger);
      const fingerPx = toPx(hands[0].finger);
      spawnFire(fingerPx.x, fingerPx.y, FIRE_PER_FRAME);
    } else {
      // Sort by x so left eye aims at leftmost finger
      const sorted = [...hands].sort((a, b) => a.finger.x - b.finger.x);
      drawLaser(lm[468], sorted[0].finger);
      drawLaser(lm[473], sorted[1].finger);
      const f0 = toPx(sorted[0].finger);
      const f1 = toPx(sorted[1].finger);
      spawnFire(f0.x, f0.y, FIRE_PER_FRAME);
      spawnFire(f1.x, f1.y, FIRE_PER_FRAME);
    }
  }

  updateAndDrawFire();
}

// --- Boot ---
(async () => {
  try {
    status.textContent = "Loading models...";
    await startMediaPipe();
    status.textContent = "Starting camera...";
    await startCamera();
    status.textContent = "";
    status.remove();
    loop();
  } catch (err) {
    status.textContent = "Error: " + err.message;
    console.error(err);
  }
})();
