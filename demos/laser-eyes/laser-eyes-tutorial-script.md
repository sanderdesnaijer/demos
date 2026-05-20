# Laser Eyes Tutorial - YouTube Script

> Single HTML file. Each step builds on the last. Every step ends with something visible on screen.

## Intro (show finished result first)

[Screen recording of the finished laser eyes in action]

"In this tutorial, you're going to shoot lasers from your eyes using JavaScript and MediaPipe. Everything runs in the browser, no backend, no install. Just one HTML file."

"We'll use the FaceLandmarker to find your eyes and mouth, the HandLandmarker to track your fingertips, and plain Canvas 2D to draw the lasers and fire effects."

"If you want a full breakdown of all 478 face mesh landmarks, I have a reference guide linked in the description."

[Cut to code editor, empty file]

---

## Step 1: HTML + CSS skeleton

**What to show:** Type out the base HTML. Black page, centered video, canvas overlay on top.

**What to say:**
"Let's start with the page structure. We need a video element for the webcam and a canvas on top of it for all our effects. The canvas sits absolutely positioned over the video so we can draw on it without blocking the webcam feed."

"One thing to notice: both the video and canvas get `transform: scaleX(-1)`. This mirrors the image so it feels natural, like looking in a mirror. If you skip this, moving your left hand will move things on the right side of the screen and it feels completely wrong."

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Laser Eyes</title>
  <style>
    html, body {
      margin: 0; padding: 0;
      background: #000;
      overflow: hidden; height: 100%;
      font-family: monospace; color: #fff;
    }
    .stage { position: fixed; inset: 0; display: grid; place-items: center; }
    .wrap  { position: relative; max-width: 100vw; max-height: 100vh; }
    video, canvas {
      display: block; max-width: 100vw; max-height: 100vh;
      transform: scaleX(-1);
    }
    canvas { position: absolute; inset: 0; pointer-events: none; }
    #status {
      position: fixed; top: 50%; left: 50%;
      transform: translate(-50%, -50%);
      font-size: 14px; opacity: 0.8;
    }
  </style>
</head>
<body>
  <div id="status">Loading model...</div>
  <div class="stage">
    <div class="wrap">
      <video id="cam" autoplay muted playsinline></video>
      <canvas id="fx"></canvas>
    </div>
  </div>
</body>
</html>
```

**On screen:** Black page with "Loading model..." text centered.

---

## Step 2: Start the webcam

**What to show:** Add the script tag, grab DOM elements, write `startCamera()`.

**What to say:**
"Now let's get the webcam running. We request 1280x720 with `facingMode: user` for the front camera. Once the video fires `loadeddata`, we match the canvas size to the video so our drawing coordinates line up pixel for pixel."

```js
<script type="module">
  const video  = document.getElementById("cam");
  const fx     = document.getElementById("fx");
  const ctx    = fx.getContext("2d");
  const status = document.getElementById("status");

  async function startCamera() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 1280, height: 720, facingMode: "user" },
    });
    video.srcObject = stream;
    await new Promise(res => {
      video.addEventListener("loadeddata", res, { once: true });
    });
    fx.width  = video.videoWidth;
    fx.height = video.videoHeight;
  }

  (async () => {
    status.textContent = "Starting camera...";
    await startCamera();
    status.textContent = "";
    status.remove();
  })();
</script>
```

**On screen:** Webcam feed appears, mirrored. Status text disappears.

---

## Step 3: Load MediaPipe FaceLandmarker

**What to show:** Import from CDN, create FaceLandmarker.

**What to say:**
"We're importing directly from the MediaPipe CDN. No npm, no bundler. You can find all of this in the [MediaPipe FaceLandmarker documentation](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js). The import path, the model URL, all the options we're about to set."

"The `FilesetResolver` loads the WASM runtime, and then we create a FaceLandmarker configured for video mode. We set `delegate: GPU` for better performance and `numFaces: 1` since we only need to track one face. We don't need blendshapes for this project, so that stays off."

```js
import {
  FaceLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

let faceLandmarker;

async function startMediaPipe() {
  const fileset = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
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
}
```

**On screen:** Same webcam feed, but now model loads in background (show the loading status).

---

## Step 4: Detect face and draw iris dots

**What to show:** Add the animation loop. Draw circles on both irises to prove tracking works.

**What to say:**
"Now the fun part. We set up a `requestAnimationFrame` loop that feeds each video frame to the landmarker. It returns 478 landmark points on your face. We only need a handful of them."

"Before we write the loop, let's create a `FACE` object to store the landmark indices we care about. This way we never have to remember that 468 is the left iris or that 13 is the upper lip. We just write `FACE.iris.left` or `FACE.mouth.upperLip`. If you've seen my Face Mesh Landmarks guide, you'll recognize the region names like iris, mouth, eyebrows. Same naming here so you can cross-reference easily."

"Each landmark gives us x and y as values between 0 and 1, so we multiply by the canvas width and height to get pixel coordinates. Let's draw red circles on both irises to verify tracking works."

```js
// Landmark indices — named to match the Face Mesh Landmarks reference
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

function toPx(p) {
  return { x: p.x * fx.width, y: p.y * fx.height };
}

let lastTime = -1;

function loop() {
  requestAnimationFrame(loop);
  if (!faceLandmarker || video.readyState < 2) return;

  const now = performance.now();
  if (now <= lastTime) return;
  lastTime = now;

  const faceRes = faceLandmarker.detectForVideo(video, now);
  ctx.clearRect(0, 0, fx.width, fx.height);

  if (!faceRes.faceLandmarks?.length) return;
  const lm = faceRes.faceLandmarks[0];

  // Draw red dots on irises
  for (const idx of [FACE.iris.left, FACE.iris.right]) {
    const p = toPx(lm[idx]);
    ctx.fillStyle = "red";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
    ctx.fill();
  }
}
```

**On screen:** Two red dots tracking your irises in real time. Move your head around to show it follows.

---

## Step 5: Detect mouth open/close

**What to show:** Add mouth detection using landmarks 13 (upper lip) and 14 (lower lip). Log or show state.

**What to say:**
"Next we need a trigger for the lasers. We'll use mouth open as the trigger, you open your mouth and the lasers fire."

"We already have the indices in our `FACE` object. `FACE.mouth.upperLip` is the center of your upper lip and `FACE.mouth.lowerLip` is the center of your lower lip. We measure the distance between them and normalize it by the face height (`FACE.forehead.top` to `FACE.jaw.chin`) so it works at any distance from the camera."

"A threshold of about 0.035 works well. Below that your mouth is closed, above it you're open. Let's log the value to the console so you can see the numbers in real time and tweak the threshold for your own face."

```js
const MOUTH_OPEN = 0.035;

function faceHeight(lm) {
  return Math.abs(lm[FACE.jaw.chin].y - lm[FACE.forehead.top].y);
}

function mouthOpen(lm) {
  const fh = faceHeight(lm);
  const dist = Math.abs(lm[FACE.mouth.upperLip].y - lm[FACE.mouth.lowerLip].y) / fh;
  console.log(`mouth: ${dist.toFixed(3)} ${dist > MOUTH_OPEN ? "OPEN" : "closed"}`);
  return { open: dist > MOUTH_OPEN, value: dist };
}
```

[Show the browser console while opening/closing your mouth so viewers can see the values change]

**On screen:** Change the iris dots from red to green when mouth is open, red when closed. Console shows the live threshold value. Quick visual proof it works.

---

## Step 6: Add HandLandmarker

**What to show:** Import HandLandmarker, create it alongside FaceLandmarker. Detect hands in the loop.

**What to say:**
"The lasers need a target. We'll use hand tracking for that. We already defined `HAND.indexFingerTip` (landmark 8), which is the tip of your index finger."

"We create the HandLandmarker the same way as the face one. `numHands: 2` so both hands work. In the loop we now call both detectors on every frame."

```js
import {
  FaceLandmarker,
  HandLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

let handLandmarker;

// Inside startMediaPipe, add:
handLandmarker = await HandLandmarker.createFromOptions(fileset, {
  baseOptions: {
    modelAssetPath:
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    delegate: "GPU",
  },
  runningMode: "VIDEO",
  numHands: 2,
});

// In the loop, add:
const handRes = handLandmarker.detectForVideo(video, now);

// Draw white dots on fingertips to verify hand tracking
const handCount = handRes.landmarks?.length || 0;
for (let i = 0; i < handCount; i++) {
  const fingerTip = toPx(handRes.landmarks[i][HAND.indexFingerTip]);
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.arc(fingerTip.x, fingerTip.y, 8, 0, Math.PI * 2);
  ctx.fill();
}
```

**On screen:** Red dots on your irises plus white dots tracking your index fingertips. Move your hands around to show both trackers working together.

---

## Step 7: Draw the laser beams

**What to show:** Add laser lines from each iris to the fingertip. Keep the iris dots and fingertip dots visible alongside the lasers. Trigger on mouth open + hand visible.

**What to say:**
"Here's where it comes together. When your mouth is open AND at least one hand is visible, we fire lasers from both iris landmarks to the index fingertip. The iris dots and fingertip dots stay so you can see exactly where everything connects."

"The laser is three lines drawn on top of each other. A thick outer red glow, a medium orange layer, and a thin white core. The `shadowBlur` and `shadowColor` on the canvas context give us that bloom effect for free."

"If you have two hands up, we sort them by x position and send each eye's laser to the closest hand."

```js
function drawLaser(fromN, toN) {
  const from = toPx(fromN);
  const to   = toPx(toN);

  // Outer red glow
  ctx.strokeStyle = "rgba(255, 30, 30, 0.55)";
  ctx.lineWidth   = 28;
  ctx.shadowBlur  = 35;
  ctx.shadowColor = "red";
  ctx.lineCap     = "round";
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();

  // Mid orange
  ctx.strokeStyle = "rgba(255, 140, 50, 0.85)";
  ctx.lineWidth   = 12;
  ctx.shadowBlur  = 18;
  ctx.shadowColor = "orange";
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();

  // Hot white core
  ctx.strokeStyle = "white";
  ctx.lineWidth   = 3;
  ctx.shadowBlur  = 0;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}
```

**Firing logic in the loop:**

```js
const mouth = mouthOpen(lm);
const handCount = handRes.landmarks?.length || 0;
const firing = mouth.open && handCount > 0;

const hands = [];
for (let i = 0; i < handCount; i++) {
  const label = handRes.handednesses[i][0].categoryName;
  hands.push({ label, finger: handRes.landmarks[i][HAND.indexFingerTip] });
}

if (firing) {
  if (handCount === 1) {
    drawLaser(lm[FACE.iris.left], hands[0].finger);
    drawLaser(lm[FACE.iris.right], hands[0].finger);
  } else {
    const sorted = [...hands].sort((a, b) => a.finger.x - b.finger.x);
    drawLaser(lm[FACE.iris.left], sorted[0].finger);
    drawLaser(lm[FACE.iris.right], sorted[1].finger);
  }
}
```

**On screen:** Laser beams shoot from your eyes to your fingertips when you open your mouth. Iris dots and fingertip dots still visible alongside the lasers.

---

## Step 8: Eyebrow raise activates red glowing pupils

**What to show:** Add eyebrow detection and the pupil glow effect. The iris dots from earlier steps are gone now. The glow only appears when you raise your eyebrows.

**What to say:**
"Time to drop the debug dots and add something better. When you raise your eyebrows, your pupils glow red like the Terminator. No raised eyebrows, no glow, clean screen. This works independently from the lasers, so you can do the menacing red-eye look without firing."

"We measure the distance from each eyebrow peak (`FACE.eyebrows.left` and `FACE.eyebrows.right`) to the corresponding iris center (`FACE.iris.left`, `FACE.iris.right`). Normalize by face height, and if the average gap is above 0.11, eyebrows are raised. Same landmarks you'll find in the eyebrows region of the Face Mesh explorer."

"The pupil glow is three concentric circles: a dark red outer disc, a bright red inner disc, and a tiny white hot core. Simple but it reads well on camera."

```js
const EYEBROW_RAISE = 0.11;

function eyebrowRaise(lm) {
  const fh = faceHeight(lm);
  const leftGap  = (lm[FACE.iris.left].y - lm[FACE.eyebrows.left].y)   / fh;
  const rightGap = (lm[FACE.iris.right].y - lm[FACE.eyebrows.right].y) / fh;
  const avg = (leftGap + rightGap) / 2;
  return { raised: avg > EYEBROW_RAISE, value: avg };
}

function drawPupilGlow(irisN) {
  const p = toPx(irisN);

  // Dark red outer disc
  ctx.shadowBlur = 10;
  ctx.shadowColor = "rgba(255, 0, 0, 0.5)";
  ctx.fillStyle = "rgba(120, 0, 0, 0.95)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
  ctx.fill();

  // Bright red inner disc
  ctx.shadowBlur = 6;
  ctx.shadowColor = "rgba(255, 40, 40, 0.8)";
  ctx.fillStyle = "rgba(255, 0, 0, 1)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
  ctx.fill();

  // White hot core
  ctx.shadowBlur = 0;
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
  ctx.fill();
}
```

**In the loop, before the firing logic:**

```js
const brows = eyebrowRaise(lm);
if (brows.raised) {
  drawPupilGlow(lm[FACE.iris.left]);
  drawPupilGlow(lm[FACE.iris.right]);
}
```

**On screen:** Raise eyebrows and pupils glow red. Combined with the lasers this already looks great, but one thing is missing.

---

## Step 9: Fire particles at the impact point

**What to show:** Particle system that spawns fire where the lasers hit. Save the best for last.

**What to say:**
"Last step, and honestly the best part. The lasers need impact. Let's add fire particles where the beams hit your fingers."

"Each frame we spawn a bunch of small circles at the fingertip position. They drift upward, shrink, and fade out."

"For the color we're using HSL instead of RGB. HSL stands for Hue, Saturation, Lightness. The hue value is basically a position on the color wheel: 0 is red, 60 is yellow, 120 is green. By starting the hue at 60 (yellow/orange) when a particle is born and letting it drop toward 15 (deep red) as it dies, we get that natural fire color shift for free. Way easier than trying to mix RGB values by hand."

"And one more trick: `globalCompositeOperation: lighter` makes overlapping particles add their brightness together instead of covering each other. So where particles cluster, the fire glows hotter. That's what makes it look convincing."

```js
const FIRE_PER_FRAME = 12;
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
    p.vy -= 0.03;        // drift upward
    p.vx *= 0.98;        // slow down horizontally
    p.life -= 0.012;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    const hue = 15 + p.life * 45;  // starts ~60 (orange), fades to 15 (red)
    ctx.fillStyle = `hsla(${hue}, 100%, 60%, ${p.life * 0.85})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
}
```

**In the firing block, add after each drawLaser pair:**

```js
const fingerPx = toPx(hands[0].finger);
spawnFire(fingerPx.x, fingerPx.y, FIRE_PER_FRAME);
```

**On screen:** The full effect. Raise eyebrows for glowing red pupils. Open mouth + show hands and lasers fire with fiery explosions on your fingertips. This is the big finale.

---

## Outro

"That's it. One HTML file, no build tools, real-time laser eyes in the browser. The full source code is on GitHub and I'll link the live demo and the face mesh landmarks guide in the description."

"If you want to take this further, try adding sound effects, different beam colors, or use the mouth openness value to control the beam intensity. Let me know what you build with it."

---

## Description box links

- Live demo: https://demos.sanderdesnaijer.com/laser-eyes
- Source code: [GitHub link]
- Face Mesh Landmarks guide: https://www.sanderdesnaijer.com/blog/mediapipe-face-mesh-landmarks
- MediaPipe docs: https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker

## Key landmarks referenced

| Object key | Index | What it is |
|-----------|-------|-----------|
| `FACE.iris.left` | 468 | Left iris center |
| `FACE.iris.right` | 473 | Right iris center |
| `FACE.mouth.upperLip` | 13 | Upper lip center |
| `FACE.mouth.lowerLip` | 14 | Lower lip center |
| `FACE.forehead.top` | 10 | Forehead top |
| `FACE.jaw.chin` | 152 | Chin bottom |
| `FACE.eyebrows.left` | 52 | Left eyebrow peak |
| `FACE.eyebrows.right` | 282 | Right eyebrow peak |
| `HAND.indexFingerTip` | 8 | Index finger tip |
