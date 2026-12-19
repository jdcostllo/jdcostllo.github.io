// Visualizer for the speeds and feeds calculator (speeds-feeds.html)
//
// Loaded after speeds-feeds.js, and uses what it sets up: `latest` (the last
// calculation, with the inputs in mm as latest.geo), `mode`, `units` and the
// helpers clamp, trimmed and formatted. It is told about new results by the
// "calc:update" event.
//
// Each scene is drawn to scale in millimeters from the inputs: the real cutter
// or drill diameter, depth and width of cut, and length of cut. The tool turns
// at the calculated RPM and moves at the calculated feed rate, both times the
// playback speed. The view can be panned and zoomed, with rulers along the
// bottom and left in inches or mm.
//
// The file is laid out top to bottom as:
//   1. The view: pan, zoom, Home, Real Scale and screen calibration
//   2. Playback speed: the slider, its scale bar and the percent box
//   3. Chips and motion blur
//   4. The three scenes: milling, turning and drilling
//   5. Rulers, the animation loop and start-up

const canvas = document.getElementById("calc-canvas");
const ctx = canvas.getContext("2d");

let width = 0; // canvas size in CSS pixels
let height = 0;
let ratio = 1; // device pixels per CSS pixel
let paused = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let onScreen = true;

const sim = {
  angle: 0, // total rotation, radians
  travel: 0, // mm moved along the tool path
  step: 0, // rotation in the last frame, for motion blur
  retract: 0, // drilling: seconds left in the retract after each hole
  chips: [],
};

// ---------- 1. The view ----------
//
// view.scale is screen pixels per mm, and (view.x, view.y) is where the
// scene's origin lands on the canvas. World y points down, like the screen;
// the rulers flip it so up reads as positive.

const RULER_LEFT = 30; // width of the left ruler, px
const RULER_BOTTOM = 22; // height of the bottom ruler, px
const MIN_SCALE = 0.02;
const MAX_SCALE = 400;

const view = { scale: 4, x: 0, y: 0 };
const zoomText = document.getElementById("viz-zoom");

// Pixels to mm, so lines stay the same width on screen at any zoom
function px(pixels) {
  return pixels / view.scale;
}

// The middle of the drawing area (the canvas, less the rulers)
function plotCenter() {
  return { x: RULER_LEFT + (width - RULER_LEFT) / 2, y: (height - RULER_BOTTOM) / 2 };
}

// Zoom by a factor, keeping the point under (sx, sy) still
function zoomAt(factor, sx, sy) {
  const worldX = (sx - view.x) / view.scale;
  const worldY = (sy - view.y) / view.scale;
  view.scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  view.x = sx - worldX * view.scale;
  view.y = sy - worldY * view.scale;
  updateZoomText();
}

// Home: fit the whole scene, with a little room around it
function home() {
  if (!latest || !width) return;
  const b = scenes[mode].bounds();
  const w = width - RULER_LEFT;
  const h = height - RULER_BOTTOM;
  view.scale = clamp(
    Math.min((w * 0.88) / (b.x2 - b.x1), (h * 0.88) / (b.y2 - b.y1)),
    MIN_SCALE,
    MAX_SCALE
  );
  view.x = RULER_LEFT + w / 2 - ((b.x1 + b.x2) / 2) * view.scale;
  view.y = h / 2 - ((b.y1 + b.y2) / 2) * view.scale;
  updateZoomText();
}

// Real Scale: 1 mm in the scene is 1 mm on the screen, zooming about the middle
function realScale() {
  const c = plotCenter();
  zoomAt(pxPerMm() / view.scale, c.x, c.y);
}

function updateZoomText() {
  const percent = (view.scale / pxPerMm()) * 100;
  zoomText.textContent =
    (percent < 10 ? trimmed(percent, 1) : formatted(percent, 0)) + "% of real size";
}

// ----- Screen calibration -----
//
// A browser can't tell how big its pixels really are, so Real Scale starts
// from a guess for the kind of screen, and Calibrate lets you fix it by
// matching a box to a credit card. The calibration is saved in this browser.

const PPI_KEY = "speedsFeedsPixelsPerInch";
const CARD_LONG = 3.370; // an ID-1 card (credit card, driver's license), inches
const CARD_SHORT = 2.125;

// CSS pixels per real inch, by kind of screen. These are typical values, not
// measurements: phones run about 160, iPads 132, Mac laptops about 127 and
// Mac external Retina screens about 109. Other computers use 96, the size
// the CSS pixel is defined as.
function estimatePpi() {
  const shortSide = Math.min(screen.width, screen.height);
  const longSide = Math.max(screen.width, screen.height);
  if (window.matchMedia("(pointer: coarse)").matches) return shortSide < 600 ? 160 : 132;
  if (/Mac/.test(navigator.platform) && window.devicePixelRatio >= 2) {
    return longSide <= 1800 ? 127 : 109;
  }
  return 96;
}

let ppi = loadPpi();

function loadPpi() {
  try {
    const saved = parseFloat(localStorage.getItem(PPI_KEY));
    if (saved >= 40 && saved <= 400) return { value: saved, calibrated: true };
  } catch (error) {
    // Storage can be turned off; fall back to the estimate
  }
  return { value: estimatePpi(), calibrated: false };
}

function pxPerMm() {
  return ppi.value / 25.4;
}

const calibrateButton = document.getElementById("viz-calibrate");
const calibration = document.getElementById("viz-calibration");
const card = document.getElementById("viz-card");
const ppiSlider = document.getElementById("viz-ppi");
const ppiText = document.getElementById("viz-ppi-text");

// Size the card outline; it stands on end if it's too wide for the screen
function drawCard() {
  const long = CARD_LONG * ppi.value;
  const short = CARD_SHORT * ppi.value;
  const standing = long > calibration.clientWidth - 24;
  card.style.width = (standing ? short : long) + "px";
  card.style.height = (standing ? long : short) + "px";
  ppiSlider.value = ppi.value;
  ppiText.textContent =
    trimmed(ppi.value, 1) + " pixels per inch" + (ppi.calibrated ? " (calibrated)" : " (estimated)");
}

calibrateButton.addEventListener("click", function () {
  calibration.hidden = !calibration.hidden;
  calibrateButton.setAttribute("aria-expanded", String(!calibration.hidden));
  if (!calibration.hidden) drawCard();
});

ppiSlider.addEventListener("input", function () {
  ppi = { value: Number(ppiSlider.value), calibrated: true };
  try {
    localStorage.setItem(PPI_KEY, String(ppi.value));
  } catch (error) {
    // Not saved; it still works until the page closes
  }
  drawCard();
  realScale(); // show the scene at the new real size while you adjust
});

document.getElementById("viz-ppi-reset").addEventListener("click", function () {
  try {
    localStorage.removeItem(PPI_KEY);
  } catch (error) {
    // Nothing saved to remove
  }
  ppi = { value: estimatePpi(), calibrated: false };
  drawCard();
  realScale();
});

document.getElementById("viz-ppi-done").addEventListener("click", function () {
  calibration.hidden = true;
  calibrateButton.setAttribute("aria-expanded", "false");
  calibrateButton.focus();
});

// ----- Buttons, dragging, scrolling and pinching -----

document.getElementById("viz-home").addEventListener("click", home);
document.getElementById("viz-real").addEventListener("click", realScale);
document.getElementById("viz-zoom-in").addEventListener("click", function () {
  const c = plotCenter();
  zoomAt(1.5, c.x, c.y);
});
document.getElementById("viz-zoom-out").addEventListener("click", function () {
  const c = plotCenter();
  zoomAt(1 / 1.5, c.x, c.y);
});

// Drag with one finger or the mouse to pan; pinch with two fingers to zoom
const pointers = new Map();

function pointerAt(event) {
  const box = canvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

canvas.addEventListener("pointerdown", function (event) {
  canvas.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, pointerAt(event));
  canvas.classList.add("dragging");
});

canvas.addEventListener("pointermove", function (event) {
  const before = pointers.get(event.pointerId);
  if (!before) return;
  const now = pointerAt(event);
  if (pointers.size === 1) {
    view.x += now.x - before.x;
    view.y += now.y - before.y;
  } else if (pointers.size === 2) {
    let other = null;
    pointers.forEach(function (point, id) {
      if (id !== event.pointerId) other = point;
    });
    const spreadBefore = Math.hypot(before.x - other.x, before.y - other.y);
    const spreadNow = Math.hypot(now.x - other.x, now.y - other.y);
    const middle = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    view.x += (now.x - before.x) / 2;
    view.y += (now.y - before.y) / 2;
    if (spreadBefore > 0) zoomAt(spreadNow / spreadBefore, middle.x, middle.y);
  }
  pointers.set(event.pointerId, now);
});

function endPointer(event) {
  pointers.delete(event.pointerId);
  if (pointers.size === 0) canvas.classList.remove("dragging");
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);

// Scrolling pans the view. Pinching a trackpad, or Ctrl (or Cmd) and scroll,
// zooms in on the pointer.
canvas.addEventListener(
  "wheel",
  function (event) {
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
    if (event.ctrlKey || event.metaKey) {
      const at = pointerAt(event);
      zoomAt(Math.exp(-event.deltaY * lines * 0.01), at.x, at.y);
    } else {
      view.x -= event.deltaX * lines;
      view.y -= event.deltaY * lines;
    }
  },
  { passive: false }
);

// With the canvas focused: arrow keys pan, + and - zoom, 0 or Home fits it
canvas.addEventListener("keydown", function (event) {
  const c = plotCenter();
  const pan = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[event.key];
  if (pan) {
    view.x += pan[0];
    view.y += pan[1];
  } else if (event.key === "+" || event.key === "=") {
    zoomAt(1.5, c.x, c.y);
  } else if (event.key === "-") {
    zoomAt(1 / 1.5, c.x, c.y);
  } else if (event.key === "0" || event.key === "Home") {
    home();
  } else {
    return;
  }
  event.preventDefault();
});

// ---------- 2. Playback speed ----------
//
// The slider is logarithmic, from 1/10,000 of real speed (0.01%) on the left
// to real speed (100%) on the right: each quarter of it is 10 times faster
// than the one before. Speed can also be typed in as a percent, which sets
// it exactly and moves the slider to match.

const speedSlider = document.getElementById("viz-speed");
const pauseButton = document.getElementById("viz-pause");
const readout = document.getElementById("viz-readout");
const percentField = document.getElementById("viz-percent");
const scaleBar = document.getElementById("viz-scale");

const MIN_PERCENT = 0.01;
let playback = 0; // fraction of real speed, set at start-up

function sliderToFactor(position) {
  return Math.pow(10, -4 + (4 * position) / 1000);
}

function factorToSlider(factor) {
  return ((Math.log10(factor) + 4) / 4) * 1000;
}

// Fewer decimals as the percent grows: 0.063, 0.63, 6.3, 63
function percentText(percent) {
  const decimals = percent >= 10 ? 0 : percent >= 1 ? 1 : percent >= 0.1 ? 2 : 3;
  return trimmed(percent, decimals);
}

function setPlayback(factor, from) {
  playback = clamp(factor, MIN_PERCENT / 100, 1);
  if (from !== "slider") speedSlider.value = factorToSlider(playback);
  if (from !== "field") percentField.value = percentText(playback * 100);
  drawScale();
  updateReadout();
}

// The scale bar: the playback speed at each point along the slider, drawn on
// an ordinary (not logarithmic) scale, so it hugs the bottom for most of the
// way and shoots up at the end. Decade ticks label it, and a red line marks
// where the slider is.
function drawScale() {
  const w = scaleBar.clientWidth;
  const h = scaleBar.clientHeight;
  if (!w) return;
  scaleBar.width = Math.round(w * ratio);
  scaleBar.height = Math.round(h * ratio);
  const g = scaleBar.getContext("2d");
  g.setTransform(ratio, 0, 0, ratio, 0, 0);

  // Leave half a slider knob at each end, so the scale lines up with its travel
  const pad = 8;
  const top = 14;
  const base = h - 1;
  const xAt = function (position) {
    return pad + ((w - 2 * pad) * position) / 1000;
  };

  // The filled curve, shaded light to dark as the speed grows
  const shade = g.createLinearGradient(pad, 0, w - pad, 0);
  shade.addColorStop(0, "#E6E6E6");
  shade.addColorStop(1, "#2B2B2B");
  g.fillStyle = shade;
  g.beginPath();
  g.moveTo(xAt(0), base);
  for (let p = 0; p <= 1000; p += 5) {
    g.lineTo(xAt(p), base - Math.max(1, (base - top) * sliderToFactor(p)));
  }
  g.lineTo(xAt(1000), base);
  g.closePath();
  g.fill();

  // Baseline, then a tick and label at each tenfold step
  g.fillStyle = "#9A9A9A";
  g.fillRect(pad, base, w - 2 * pad, 1);
  g.font = "10px sans-serif";
  g.textBaseline = "top";
  ["0.01%", "0.1%", "1%", "10%", "100%"].forEach(function (label, i) {
    const x = xAt(i * 250);
    g.fillStyle = "#9A9A9A";
    g.fillRect(Math.round(x), top, 1, base - top);
    g.fillStyle = "#4C566A";
    g.textAlign = i === 0 ? "left" : i === 4 ? "right" : "center";
    g.fillText(label, i === 0 ? x - 2 : i === 4 ? x + 2 : x, 0);
  });

  // Where the slider is now
  const x = xAt(Number(speedSlider.value));
  g.fillStyle = "#C8102E";
  g.fillRect(Math.round(x) - 1, top - 2, 2, base - top + 2);
}

function updateReadout() {
  if (!latest) {
    readout.textContent = "";
    return;
  }
  const real = formatted(latest.rpm, 0) + " RPM";
  const percent = playback * 100;
  if (percent >= 99.95) {
    readout.textContent = "100% of real speed - " + real + ".";
  } else {
    const shown = latest.rpm * playback;
    readout.textContent =
      percentText(percent) + "% of real speed - showing " +
      formatted(shown, shown < 10 ? 1 : 0) + " RPM of the real " + real + ".";
  }
}

pauseButton.addEventListener("click", function () {
  paused = !paused;
  pauseButton.textContent = paused ? "Play" : "Pause";
  pauseButton.setAttribute("aria-pressed", String(paused));
});
pauseButton.textContent = paused ? "Play" : "Pause";
pauseButton.setAttribute("aria-pressed", String(paused));

speedSlider.addEventListener("input", function () {
  setPlayback(sliderToFactor(Number(speedSlider.value)), "slider");
});

// A typed percent takes effect as you type, if it's a number in range...
percentField.addEventListener("input", function () {
  const percent = parseFloat(percentField.value);
  if (percent >= MIN_PERCENT && percent <= 100) setPlayback(percent / 100, "field");
});
// ...and when you leave the box, it is tidied up (or put back, if it wasn't)
percentField.addEventListener("change", function () {
  const percent = parseFloat(percentField.value);
  setPlayback(isFinite(percent) ? percent / 100 : playback);
});

// ---------- 3. Chips and motion blur ----------
//
// Chips are little curls that fly off the cut and fade. They're for show: real
// chips are far too small and fast to see. Their sizes and speeds are in mm,
// so they zoom with the scene, and they move in real time so they stay
// visible in slow motion.

function addChip(x, y, angle, speed, size, gravity) {
  if (sim.chips.length > 120) sim.chips.shift();
  const spread = (Math.random() - 0.5) * 0.9;
  sim.chips.push({
    x: x,
    y: y,
    vx: Math.cos(angle + spread) * speed * (0.7 + Math.random() * 0.6),
    vy: Math.sin(angle + spread) * speed * (0.7 + Math.random() * 0.6),
    spin: (Math.random() - 0.5) * 12,
    turn: Math.random() * Math.PI * 2,
    size: size * (0.7 + Math.random() * 0.6),
    gravity: gravity,
    life: 1,
  });
}

function moveChips(dt) {
  sim.chips.forEach(function (chip) {
    chip.x += chip.vx * dt;
    chip.y += chip.vy * dt;
    chip.vy += chip.gravity * dt;
    chip.vx *= 1 - 1.5 * dt; // air drag
    chip.turn += chip.spin * dt;
    chip.life -= dt / 1.4;
  });
  sim.chips = sim.chips.filter(function (chip) {
    return chip.life > 0;
  });
}

function drawChips(color) {
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  sim.chips.forEach(function (chip) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, chip.life * 1.5);
    ctx.translate(chip.x, chip.y);
    ctx.rotate(chip.turn);
    ctx.lineWidth = Math.max(px(1.5), chip.size / 4);
    // A short spiral, like a curled chip
    ctx.beginPath();
    for (let t = 0; t <= 1; t += 0.08) {
      const a = t * Math.PI * 2.6;
      const r = chip.size * (0.25 + 0.75 * t);
      if (t === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.stroke();
    ctx.restore();
  });
}

// Chip speed in mm per second follows how fast the tool visibly turns, within
// limits set by the tool's size
function chipSpeed(radius, dt) {
  return clamp((0.7 * Math.abs(sim.step) * radius) / dt, 0.6 * radius, 10 * radius);
}

// How many faded copies to draw for motion blur, and the angle they span.
// "pitch" is the angle between teeth: past that, more blur looks the same.
function blur(pitch) {
  const span = Math.min(Math.abs(sim.step), pitch);
  const copies = clamp(Math.ceil(span / 0.12), 1, 14);
  return { span: span, copies: copies, alpha: Math.min(1, 1.6 / copies) };
}

// Count how many times a tooth passed a given angle during the last frame
function passes(before, after, pitch, at) {
  return Math.floor((after - at) / pitch) - Math.floor((before - at) / pitch);
}

// ---------- 4. The scenes ----------
//
// Each scene works in mm and has:
//   size()    its dimensions, worked out from the inputs
//   bounds()  the box Home fits into view
//   reset()   where the tool starts
//   step()    move on one frame: throw chips, and so on
//   draw()    draw it, in mm (the view's transform is already applied)

// ----- Milling: looking down on an end mill cutting along the edge of a block -----
//
// The block's top edge is y = 0, and the cutter takes a strip ae wide off it
// (a full slot if ae is the whole diameter). x = 0 is where the cut starts.

const mill = {
  size: function () {
    const g = latest.geo;
    const D = g.d;
    const ae = g.ae > 0 ? Math.min(g.ae, D) : D;
    const L = g.len > 0 ? g.len : 4 * D;
    const start = -D / 2 - 0.15 * D; // cutter center, just clear of the block
    return {
      D: D,
      R: D / 2,
      ae: ae,
      L: L,
      top: ae >= D * 0.999 ? -0.6 * D : 0, // a slot leaves stock on both sides
      bottom: ae + 0.8 * D,
      start: start,
      run: L + 1.3 * D, // from clear on one side to clear on the other
    };
  },
  toolX: function (s) {
    return s.start + (sim.travel % s.run);
  },
  bounds: function () {
    const s = this.size();
    return {
      x1: s.start - s.R,
      x2: s.start + s.run + s.R,
      y1: Math.min(s.top, s.ae - s.D) - 0.1 * s.D,
      y2: s.bottom + 0.1 * s.D,
    };
  },
  reset: function () {
    const s = this.size();
    sim.travel = -s.start + 0.3 * s.L; // start 30% of the way along
  },
  step: function (before, after, dt) {
    const s = this.size();
    const x = this.toolX(s);
    if (x + s.R < 0 || x - s.R > s.L) return; // not touching the block
    // Each tooth throws a chip as it leaves the cut, at the bottom of the
    // cutter, flying back along the cleared strip
    const pitch = (2 * Math.PI) / latest.teeth;
    const count = Math.min(3, passes(before, after, pitch, Math.PI / 2));
    for (let i = 0; i < count; i++) {
      addChip(x, s.ae, Math.PI * 0.85, chipSpeed(s.R, dt), 0.16 * s.D, 0);
    }
  },
  draw: function () {
    const s = this.size();
    const x = this.toolX(s);

    // The block, then the strip already cut behind the cutter
    ctx.fillStyle = "#A7AFB9";
    ctx.fillRect(0, s.top, s.L, s.bottom - s.top);
    ctx.fillStyle = "#7D858F";
    ctx.fillRect(0, 0, clamp(x, 0, s.L), s.ae);
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fillRect(0, s.top, s.L, px(2));

    drawChips(latest.chip);
    drawCutter(x, s.ae - s.R, s.R, latest.teeth);
  },
};

// An end mill seen from above: a disc with curved flutes and bright edges.
// It turns clockwise, so each white cutting edge leads its dark flute.
function drawCutter(cx, cy, R, teeth) {
  const pitch = (2 * Math.PI) / teeth;
  const b = blur(pitch);

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
  ctx.shadowBlur = 8;
  const body = ctx.createRadialGradient(cx - R / 3, cy - R / 3, R * 0.05, cx, cy, R);
  body.addColorStop(0, "#F2F4F7");
  body.addColorStop(1, "#8A929C");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.globalAlpha = b.alpha;
  for (let c = 0; c < b.copies; c++) {
    const base = sim.angle - (b.span * c) / b.copies;
    for (let k = 0; k < teeth; k++) {
      const a = base + k * pitch;
      // The flute: a curved dark pocket behind each cutting edge
      ctx.fillStyle = "#3B4252";
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R * 0.18, cy + Math.sin(a) * R * 0.18);
      ctx.quadraticCurveTo(
        cx + Math.cos(a - 0.5) * R * 0.75, cy + Math.sin(a - 0.5) * R * 0.75,
        cx + Math.cos(a) * R, cy + Math.sin(a) * R
      );
      ctx.arc(cx, cy, R, a, a - pitch * 0.45, true);
      ctx.quadraticCurveTo(
        cx + Math.cos(a - pitch * 0.5) * R * 0.5, cy + Math.sin(a - pitch * 0.5) * R * 0.5,
        cx + Math.cos(a) * R * 0.18, cy + Math.sin(a) * R * 0.18
      );
      ctx.fill();
      // The cutting edge
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = px(2);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R * 0.18, cy + Math.sin(a) * R * 0.18);
      ctx.quadraticCurveTo(
        cx + Math.cos(a - 0.5) * R * 0.75, cy + Math.sin(a - 0.5) * R * 0.75,
        cx + Math.cos(a) * R, cy + Math.sin(a) * R
      );
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = "#4C566A";
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.12, 0, Math.PI * 2);
  ctx.fill();
}

// ----- Turning: looking down on a lathe, the tool cutting toward the chuck -----
//
// The spindle axis is y = 0 and the chuck face is x = 0. The part sticks out
// a little past the length of cut, and the tool comes in from the front
// (the bottom of the view) with a 1/2" (12.7 mm) insert.

const INSERT = 12.7;

const lathe = {
  size: function () {
    const g = latest.geo;
    const D = g.d;
    const r = D / 2;
    const ap = g.ap > 0 ? Math.min(g.ap, r * 0.9) : r * 0.1;
    const L = g.len > 0 ? g.len : 2 * D;
    const approach = Math.max(1, 0.05 * D);
    return {
      D: D,
      r: r,
      cutR: r - ap,
      L: L,
      stickOut: L + Math.max(0.3 * D, 5),
      chuck: Math.max(100, 1.6 * D), // chuck diameter
      approach: approach,
      run: L + approach,
    };
  },
  toolX: function (s) {
    return s.stickOut + s.approach - (sim.travel % s.run);
  },
  bounds: function () {
    const s = this.size();
    return {
      x1: -0.55 * s.chuck,
      x2: s.stickOut + s.approach + 1.4 * INSERT,
      y1: -0.55 * s.chuck,
      y2: Math.max(0.55 * s.chuck, s.cutR + 3.5 * INSERT),
    };
  },
  reset: function () {
    const s = this.size();
    sim.travel = s.approach + 0.3 * s.L;
  },
  step: function (before, after, dt) {
    const s = this.size();
    const x = this.toolX(s);
    if (x > s.stickOut) return; // not cutting yet
    // A continuous chip, drawn as a stream of curls off the tool tip
    const count = Math.min(3, passes(before, after, Math.PI / 2, 0));
    for (let i = 0; i < count; i++) {
      addChip(x, s.cutR, Math.PI * 0.35, chipSpeed(s.r, dt) * 0.6, 0.18 * INSERT, 4.6 * INSERT);
    }
  },
  draw: function () {
    const s = this.size();
    const x = Math.min(this.toolX(s), s.stickOut);
    const tipX = this.toolX(s);
    const C = s.chuck;
    const b = blur(Math.PI / 3);

    // Chuck body and its three jaws, which slide past as it turns
    ctx.fillStyle = "#4C566A";
    ctx.fillRect(-0.5 * C, -C / 2, 0.42 * C, C);
    ctx.fillStyle = "#88909B";
    for (let c = 0; c < b.copies; c++) {
      ctx.globalAlpha = b.alpha;
      for (let k = 0; k < 3; k++) {
        const a = sim.angle - (b.span * c) / b.copies + (k * 2 * Math.PI) / 3;
        if (Math.cos(a) <= 0) continue; // on the far side
        ctx.fillRect(-0.1 * C, Math.sin(a) * (s.r + 0.06 * C) - 0.05 * C, 0.1 * C, 0.1 * C);
      }
    }
    ctx.globalAlpha = 1;

    // The part: uncut stock up to the tool, the turned section after it
    drawCylinder(0, x, s.r, "#B9C0C9");
    drawCylinder(x, s.stickOut, s.cutR, "#DCE1E7");
    // Lines along the part that sweep past as it spins
    ctx.strokeStyle = "#4C566A";
    ctx.lineWidth = px(1.5);
    for (let c = 0; c < b.copies; c++) {
      for (let k = 0; k < 6; k++) {
        const a = sim.angle - (b.span * c) / b.copies + (k * Math.PI) / 3;
        if (Math.cos(a) <= 0) continue;
        ctx.globalAlpha = b.alpha * Math.cos(a) * 0.6;
        ctx.beginPath();
        ctx.moveTo(0, Math.sin(a) * s.r);
        ctx.lineTo(x, Math.sin(a) * s.r);
        if (x < s.stickOut) {
          ctx.moveTo(x, Math.sin(a) * s.cutR);
          ctx.lineTo(s.stickOut, Math.sin(a) * s.cutR);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    drawChips(latest.chip);

    // Tool holder coming up from the front, with the insert on its tip
    const I = INSERT;
    const tipY = s.cutR;
    ctx.fillStyle = "#5E6773";
    ctx.fillRect(tipX + 0.15 * I, tipY + 0.55 * I, 1.15 * I, 4 * I);
    ctx.fillStyle = forms.turning.elements.tool.value === "hss" ? "#C9CED6" : "#EBCB8B";
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX + I, tipY + 0.23 * I);
    ctx.lineTo(tipX + 1.15 * I, tipY + 0.92 * I);
    ctx.lineTo(tipX + 0.23 * I, tipY + 0.69 * I);
    ctx.closePath();
    ctx.fill();
  },
};

// A shaded bar from x1 to x2, centered on the spindle axis
function drawCylinder(x1, x2, r, color) {
  if (x2 <= x1) return;
  const shade = ctx.createLinearGradient(0, -r, 0, r);
  shade.addColorStop(0, "#5B636E");
  shade.addColorStop(0.35, color);
  shade.addColorStop(0.5, "#FFFFFF");
  shade.addColorStop(0.65, color);
  shade.addColorStop(1, "#4B525C");
  ctx.fillStyle = shade;
  ctx.fillRect(x1, -r, x2 - x1, 2 * r);
}

// ----- Drilling: side view of a drill going into a block, then retracting -----
//
// The block's top face is y = 0 and the drill's axis is x = 0. The drill goes
// down until the hole is full diameter at the hole depth, then pulls back out.

const drill = {
  size: function () {
    const g = latest.geo;
    const D = g.d;
    const L = g.len > 0 ? g.len : 3 * D;
    const point = 0.3 * D; // length of a 118 degree point
    const width = Math.max(4 * D, D + 20); // of the block
    const chuck = Math.max(2.5 * D, 20);
    return {
      D: D,
      h: D / 2,
      point: point,
      width: width,
      bottom: L + point + Math.max(1.5 * D, 6),
      start: -Math.max(0.25 * D, 1.5), // tip height before each hole
      end: L + point, // tip depth at the bottom of the hole
      length: L + point + 2.5 * D, // drill sticking out of the chuck
      chuck: chuck,
      chuckHeight: 1.1 * chuck,
    };
  },
  tipY: function (s) {
    if (sim.retract > 0) {
      // Pull back out over half a second, in real time
      return s.start + (s.end - s.start) * (sim.retract / 0.5);
    }
    return Math.min(s.start + sim.travel, s.end);
  },
  bounds: function () {
    const s = this.size();
    return {
      x1: -0.6 * s.width,
      x2: 0.6 * s.width,
      y1: s.start - s.length - s.chuckHeight - 0.05 * s.width,
      y2: s.bottom + 0.05 * s.width,
    };
  },
  reset: function () {
    sim.travel = 0;
    sim.retract = 0;
  },
  step: function (before, after, dt) {
    const s = this.size();
    if (sim.retract > 0) {
      sim.retract -= dt;
      if (sim.retract <= 0) sim.travel = 0;
      return;
    }
    if (s.start + sim.travel >= s.end) {
      sim.retract = 0.5;
      return;
    }
    // Chips climb out of the hole and spill over the sides
    if (this.tipY(s) > 0) {
      const count = Math.min(3, passes(before, after, Math.PI, 0));
      for (let i = 0; i < count; i++) {
        const side = Math.random() < 0.5 ? -1 : 1;
        addChip(
          side * (s.h + 0.06 * s.D), -0.06 * s.D,
          side < 0 ? -Math.PI * 0.75 : -Math.PI * 0.25,
          chipSpeed(s.h, dt) * 0.8, 0.35 * s.h, 7.5 * s.D
        );
      }
    }
  },
  draw: function () {
    const s = this.size();
    const h = s.h;
    const tip = this.tipY(s);
    const top = tip - s.length; // where the drill meets the chuck
    const b = blur(Math.PI);

    // The block, with the hole drilled so far
    ctx.fillStyle = "#A7AFB9";
    ctx.fillRect(-s.width / 2, 0, s.width, s.bottom);
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fillRect(-s.width / 2, 0, s.width, px(2));
    const holeTip = sim.retract > 0 ? s.end : tip;
    if (holeTip > 0) {
      ctx.fillStyle = "#3B4252";
      ctx.beginPath();
      ctx.moveTo(-h, 0);
      ctx.lineTo(-h, Math.max(0, holeTip - s.point));
      ctx.lineTo(0, holeTip);
      ctx.lineTo(h, Math.max(0, holeTip - s.point));
      ctx.lineTo(h, 0);
      ctx.fill();
    }

    drawChips(latest.chip);

    // The chuck, which comes down with the drill
    ctx.fillStyle = "#4C566A";
    ctx.fillRect(-s.chuck / 2, top - s.chuckHeight, s.chuck, 0.8 * s.chuckHeight);
    ctx.fillStyle = "#5E6773";
    ctx.fillRect(-0.3 * s.chuck, top - 0.2 * s.chuckHeight, 0.6 * s.chuck, 0.2 * s.chuckHeight);

    // Drill body with its point, then flutes that wind up it as it turns
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-h, top);
    ctx.lineTo(-h, tip - s.point);
    ctx.lineTo(0, tip);
    ctx.lineTo(h, tip - s.point);
    ctx.lineTo(h, top);
    ctx.closePath();
    const body = ctx.createLinearGradient(-h, 0, h, 0);
    body.addColorStop(0, "#6B737E");
    body.addColorStop(0.4, "#E5E9F0");
    body.addColorStop(1, "#59616B");
    ctx.fillStyle = body;
    ctx.fill();
    ctx.clip();

    const lead = 4 * h; // the flutes climb this far per turn, two flutes
    ctx.fillStyle = "#3B4252";
    ctx.globalAlpha = b.alpha;
    for (let c = 0; c < b.copies; c++) {
      const a = sim.angle - (b.span * c) / b.copies;
      const offset = (((a / (2 * Math.PI)) * lead) % (lead / 2)) - lead;
      for (let y = tip - offset; y > top; y -= lead / 2) {
        ctx.beginPath();
        ctx.moveTo(-h, y);
        ctx.lineTo(h, y - h * 1.2);
        ctx.lineTo(h, y - h * 1.2 - lead * 0.2);
        ctx.lineTo(-h, y - lead * 0.2);
        ctx.fill();
      }
    }
    ctx.restore();
  },
};

const scenes = { milling: mill, turning: lathe, drilling: drill };

// ---------- 5. Rulers, the animation loop and start-up ----------

// A round tick spacing (1, 2 or 5 times a power of ten) at least minPx apart
function niceStep(pxPerUnit, minPx) {
  for (let k = -4; k <= 6; k++) {
    for (const m of [1, 2, 5]) {
      const step = m * Math.pow(10, k);
      if (step * pxPerUnit >= minPx) {
        return { step: step, minor: m === 2 ? 4 : 5, decimals: Math.max(0, -k) };
      }
    }
  }
  return { step: 1e7, minor: 5, decimals: 0 };
}

function tickLabel(value, decimals) {
  return trimmed(Math.abs(value) < 1e-9 ? 0 : value, decimals);
}

// Faint grid lines at the ruler's numbered ticks, behind the scene
function drawGrid() {
  const mmPerUnit = units === "metric" ? 1 : 25.4;
  const pxPerUnit = view.scale * mmPerUnit;
  const across = niceStep(pxPerUnit, 70);
  const down = niceStep(pxPerUnit, 45);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let u = Math.ceil((RULER_LEFT - view.x) / pxPerUnit / across.step) * across.step;
    view.x + u * pxPerUnit <= width; u += across.step) {
    const x = Math.round(view.x + u * pxPerUnit) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height - RULER_BOTTOM);
  }
  for (let v = Math.ceil((view.y - (height - RULER_BOTTOM)) / pxPerUnit / down.step) * down.step;
    view.y - v * pxPerUnit >= 0; v += down.step) {
    const y = Math.round(view.y - v * pxPerUnit) + 0.5;
    ctx.moveTo(RULER_LEFT, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
}

// Rulers along the bottom and left, in inches or mm. Up is positive on the
// left ruler, so depths into the part read as negative, like a machine's Z.
function drawRulers() {
  const mmPerUnit = units === "metric" ? 1 : 25.4;
  const pxPerUnit = view.scale * mmPerUnit;
  const plotBottom = height - RULER_BOTTOM;

  ctx.fillStyle = "#ECEFF4";
  ctx.fillRect(0, 0, RULER_LEFT, height);
  ctx.fillRect(0, plotBottom, width, RULER_BOTTOM);
  ctx.fillStyle = "#A9ADB2";
  ctx.fillRect(RULER_LEFT - 1, 0, 1, plotBottom);
  ctx.fillRect(RULER_LEFT, plotBottom, width - RULER_LEFT, 1);

  ctx.fillStyle = "#4C566A";
  ctx.font = "10px sans-serif";

  // Bottom ruler
  const across = niceStep(pxPerUnit, 70);
  const minorAcross = across.step / across.minor;
  const showMinorAcross = minorAcross * pxPerUnit >= 5;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  for (let i = Math.ceil((RULER_LEFT - view.x) / pxPerUnit / minorAcross);
    view.x + i * minorAcross * pxPerUnit <= width; i++) {
    const x = Math.round(view.x + i * minorAcross * pxPerUnit);
    const major = i % across.minor === 0;
    if (!major && !showMinorAcross) continue;
    ctx.fillRect(x, plotBottom, 1, major ? 8 : 4);
    if (major && x > RULER_LEFT + 12) {
      ctx.fillText(tickLabel(i * minorAcross, across.decimals), x, height - 1);
    }
  }

  // Left ruler, with its labels turned on their side
  const down = niceStep(pxPerUnit, 45);
  const minorDown = down.step / down.minor;
  const showMinorDown = minorDown * pxPerUnit >= 5;
  for (let i = Math.ceil((view.y - plotBottom) / pxPerUnit / minorDown);
    view.y - i * minorDown * pxPerUnit >= 0; i++) {
    const y = Math.round(view.y - i * minorDown * pxPerUnit);
    const major = i % down.minor === 0;
    if (!major && !showMinorDown) continue;
    ctx.fillRect(RULER_LEFT - (major ? 8 : 4), y, major ? 8 : 4, 1);
    if (major && y < plotBottom - 12) {
      ctx.save();
      ctx.translate(11, y);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tickLabel(i * minorDown, down.decimals), 0, 0);
      ctx.restore();
    }
  }

  // The unit, in the corner where the rulers meet
  ctx.font = "bold 11px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(units === "metric" ? "mm" : "in", RULER_LEFT / 2, plotBottom + RULER_BOTTOM / 2);
}

function sizeCanvas() {
  ratio = window.devicePixelRatio || 1;
  const box = canvas.getBoundingClientRect();
  width = box.width;
  height = box.height;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
}

function draw() {
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!latest) {
    ctx.fillStyle = "#D8DEE9";
    ctx.font = "16px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Enter values to see the tool cut", width / 2, height / 2);
    return;
  }
  drawGrid();
  // The scene, in mm
  ctx.setTransform(ratio * view.scale, 0, 0, ratio * view.scale, ratio * view.x, ratio * view.y);
  scenes[mode].draw();
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawRulers();
}

let lastTime = performance.now();

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  if (onScreen) {
    if (latest && !paused) {
      const simDt = dt * playback; // simulated seconds this frame
      const before = sim.angle;
      sim.step = (latest.rpm / 60) * simDt * 2 * Math.PI;
      sim.angle += sim.step;
      sim.travel += (latest.feedRate / 60) * simDt; // the real feed, in mm
      scenes[mode].step(before, sim.angle, dt);
      moveChips(dt);
    } else {
      sim.step = 0;
    }
    draw();
  }
  requestAnimationFrame(frame);
}

// When the calculator's results change: if the shape of the scene changed
// (another tab, a new diameter or depth), start it over and fit it in view
let sceneKey = "";

function onResults() {
  updateReadout();
  if (!latest) return;
  const g = latest.geo;
  const key = [mode, g.d, g.ap, g.ae, g.len, latest.teeth].join(" ");
  if (key !== sceneKey) {
    sceneKey = key;
    sim.chips = [];
    scenes[mode].reset();
    home();
  }
  updateZoomText();
}

document.addEventListener("calc:update", onResults);

// Only animate while the canvas is on screen
if ("IntersectionObserver" in window) {
  new IntersectionObserver(function (entries) {
    onScreen = entries[0].isIntersecting;
  }).observe(canvas);
}

window.addEventListener("resize", function () {
  sizeCanvas();
  drawScale();
  if (!calibration.hidden) drawCard();
});

sizeCanvas();
setPlayback(sliderToFactor(Number(speedSlider.value)), "slider");
onResults();
requestAnimationFrame(frame);
