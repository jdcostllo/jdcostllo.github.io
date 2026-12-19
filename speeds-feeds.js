// Speeds and feeds calculator for speeds-feeds.html
//
// Three operations (milling, turning, drilling), each with its own form, in
// inch or metric units. All the math is done in metric (m/min, mm, mm/min),
// so each value is converted from the units on screen when it is read and
// back again when it is shown. Below the calculator, a canvas animation spins
// the tool at the calculated RPM, slowed down by the slider.
//
// The file is laid out top to bottom as:
//   1. Material data and suggested starting values
//   2. Units: labels, conversions and number formatting
//   3. The calculator: reading the form, the formulas and the results
//   4. Tabs, unit switch and saved settings
//   5. The visualizer: the animation loop and one drawing per operation

// ---------- 1. Materials ----------
//
// Rough, middle-of-the-road cutting speeds in surface feet per minute for HSS
// and carbide tools. "feed" scales the suggested feed (1 = mild steel), "power"
// is the unit power in hp per cubic inch per minute (how hard the material is
// to cut), and "chip" is the color of the chips in the visualizer.
const MATERIALS = [
  { name: "Aluminum (6061)", hss: 300, carbide: 800, feed: 1.5, power: 0.3, chip: "#D8DEE9" },
  { name: "Brass / Bronze (Free-Cutting)", hss: 200, carbide: 500, feed: 1.3, power: 0.7, chip: "#EBCB8B" },
  { name: "Plastic (Acetal / Delrin)", hss: 500, carbide: 1000, feed: 1.5, power: 0.1, chip: "#FFFFFF" },
  { name: "Cast Iron (Gray)", hss: 80, carbide: 300, feed: 1.1, power: 0.8, chip: "#7B818C" },
  { name: "Mild Steel (1018)", hss: 100, carbide: 400, feed: 1.0, power: 1.1, chip: "#8FA9C9" },
  { name: "Alloy Steel (4140)", hss: 70, carbide: 300, feed: 0.85, power: 1.4, chip: "#B48EAD" },
  { name: "Stainless Steel (304)", hss: 50, carbide: 250, feed: 0.7, power: 1.5, chip: "#D08770" },
  { name: "Titanium (6Al-4V)", hss: 30, carbide: 150, feed: 0.6, power: 1.3, chip: "#C9A66B" },
];

// Fill in a suggested cutting speed and feed for the form's material, tool and
// diameter. Feeds are worked out in inches, then shown in the current units.
function suggest(form) {
  const mode = form.dataset.mode;
  const material = MATERIALS[form.elements.material.value];
  const tool = form.elements.tool.value;
  const diaIn = toMetric("length", readNumber(form, "dia")) / 25.4 || 0.5;

  let sfm = material[tool];
  let feedIn;
  if (mode === "milling") {
    // Chip load grows with the cutter: about 0.002 in/tooth for a 1/2" carbide
    // end mill in mild steel
    feedIn = clamp(0.004 * diaIn, 0.0005, 0.008) * material.feed;
    if (tool === "hss") feedIn *= 0.75;
  } else if (mode === "turning") {
    // A general roughing feed; finishing cuts usually use about half
    feedIn = 0.008 * material.feed;
    if (tool === "hss") feedIn *= 0.6;
  } else {
    // Drills run a little slower than end mills, and feed about D / 55 per rev
    sfm *= 0.8;
    feedIn = clamp(0.018 * diaIn, 0.001, 0.02) * material.feed;
  }

  setNumber(form.elements.speed, "speed", sfm * 0.3048);
  setNumber(form.elements.feed, "small", feedIn * 25.4);
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

// ---------- 2. Units ----------

let units = "imperial";

// How to get from inch units to metric, and how many decimals to show
const QUANTITIES = {
  speed: { toMetric: 0.3048, decimals: { imperial: 0, metric: 0 } }, // SFM -> m/min
  length: { toMetric: 25.4, decimals: { imperial: 4, metric: 2 } }, // in -> mm
  small: { toMetric: 25.4, decimals: { imperial: 4, metric: 3 } }, // feeds, in -> mm
};

const UNIT_LABELS = {
  imperial: {
    speed: "SFM", length: "in", perTooth: "in/tooth", perRev: "in/rev",
    feedRate: "in/min", mrr: "in³/min", power: "hp",
  },
  metric: {
    speed: "m/min", length: "mm", perTooth: "mm/tooth", perRev: "mm/rev",
    feedRate: "mm/min", mrr: "cm³/min", power: "kW",
  },
};

function toMetric(quantity, value) {
  return units === "metric" ? value : value * QUANTITIES[quantity].toMetric;
}

function fromMetric(quantity, value) {
  return units === "metric" ? value : value / QUANTITIES[quantity].toMetric;
}

// Round, then drop trailing zeros: 0.2500 -> "0.25"
function trimmed(value, decimals) {
  return String(Number(value.toFixed(decimals)));
}

function readNumber(form, name) {
  const field = form.elements[name];
  return field ? parseFloat(field.value) : NaN;
}

// Show a metric value in a field, in the current units
function setNumber(field, quantity, metricValue) {
  const decimals = QUANTITIES[quantity].decimals[units];
  field.value = trimmed(fromMetric(quantity, metricValue), decimals);
}

// Format a result with thousands separators: 12345.6 -> "12,346"
function formatted(value, decimals) {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatTime(minutes) {
  const seconds = Math.round(minutes * 60);
  if (seconds < 60) return { value: String(seconds), unit: "s" };
  const m = Math.floor(seconds / 60);
  return { value: m + ":" + String(seconds % 60).padStart(2, "0"), unit: "min" };
}

// ---------- 3. The calculator ----------

const forms = {};
document.querySelectorAll(".calc-form").forEach(function (form) {
  forms[form.dataset.mode] = form;
});

const results = document.getElementById("calc-results");
const warning = document.getElementById("calc-warning");

let mode = "milling";

// Read the active form into metric numbers
function readForm(form) {
  return {
    material: MATERIALS[form.elements.material.value],
    vc: toMetric("speed", readNumber(form, "speed")), // cutting speed, m/min
    d: toMetric("length", readNumber(form, "dia")), // diameter, mm
    feed: toMetric("small", readNumber(form, "feed")), // mm/tooth or mm/rev
    ap: toMetric("length", readNumber(form, "ap")), // depth of cut, mm
    ae: toMetric("length", readNumber(form, "ae")), // width of cut, mm
    len: toMetric("length", readNumber(form, "len")), // length of cut, mm
    teeth: readNumber(form, "teeth"),
    maxRpm: readNumber(form, "maxRpm"),
  };
}

// The formulas. Returns everything the results and the visualizer need.
function calculate(v) {
  const out = { notes: [] };
  if (!(v.vc > 0 && v.d > 0 && v.feed > 0)) return null;

  out.rpm = (1000 * v.vc) / (Math.PI * v.d);
  out.vc = v.vc;
  if (v.maxRpm > 0 && out.rpm > v.maxRpm) {
    out.rpm = v.maxRpm;
    out.limited = true;
    out.vc = (out.rpm * Math.PI * v.d) / 1000; // the speed you actually get
    out.notes.push(
      "Limited by the machine's max RPM, so the cutting speed drops to " +
        trimmed(fromMetric("speed", out.vc), 0) + " " + UNIT_LABELS[units].speed +
        ". The feed rate is worked out at the lower RPM, keeping the same chip load."
    );
  }

  if (mode === "milling") {
    const teeth = v.teeth > 0 ? Math.round(v.teeth) : 1;
    let ae = v.ae;
    if (ae > v.d) {
      ae = v.d;
      out.notes.push("The radial width is wider than the cutter, so it's taken as a full slot.");
    }
    out.feedPerRev = teeth * v.feed;
    out.feedRate = out.rpm * out.feedPerRev; // mm/min
    out.mrr = v.ap > 0 && ae > 0 ? (v.ap * ae * out.feedRate) / 1000 : NaN; // cm³/min
    out.teeth = teeth;
    out.engagement = ae > 0 ? ae / v.d : 1;
  } else if (mode === "turning") {
    out.feedPerRev = v.feed;
    out.feedRate = out.rpm * v.feed;
    out.mrr = v.ap > 0 ? out.vc * v.feed * v.ap : NaN;
    out.finishDia = v.d - 2 * v.ap;
    if (out.finishDia <= 0) out.notes.push("The depth of cut is more than the workpiece radius.");
  } else {
    out.feedPerRev = v.feed;
    out.feedRate = out.rpm * v.feed;
    out.mrr = ((Math.PI * v.d * v.d) / 4) * out.feedRate / 1000;
  }

  // Unit power in hp per in³/min, converted to kW per cm³/min
  out.power = out.mrr * v.material.power * (0.7457 / 16.387);
  out.time = v.len > 0 ? v.len / out.feedRate : NaN; // minutes
  out.chip = v.material.chip;
  return out;
}

// One result box. "kind" is "key" for the numbers you set on the machine, or
// "limited" for the cutting speed you get when the max RPM caps the spindle.
function resultBox(label, value, unit, kind) {
  const box = document.createElement("div");
  box.className = "calc-result" + (kind ? " " + kind : "");
  const small = document.createElement("small");
  small.textContent = label;
  const strong = document.createElement("strong");
  strong.textContent = value;
  box.append(small, strong);
  if (unit) {
    const span = document.createElement("span");
    span.textContent = unit;
    box.append(span);
  }
  return box;
}

let latest = null; // the last calculation, used by the visualizer

function update() {
  const out = calculate(readForm(forms[mode]));
  latest = out;
  const L = UNIT_LABELS[units];
  const metric = units === "metric";
  const boxes = [];

  if (!out) {
    boxes.push(resultBox("Spindle speed", "-", "RPM", "key"));
    boxes.push(resultBox("Feed rate", "-", L.feedRate, "key"));
    warning.hidden = false;
    warning.textContent = "Enter a cutting speed, diameter and feed to see results.";
    results.replaceChildren.apply(results, boxes);
    updateReadout();
    return;
  }

  const show = function (quantity, value, decimals) {
    return isFinite(value) ? formatted(fromMetric(quantity, value), decimals) : "-";
  };

  boxes.push(resultBox("Spindle speed", formatted(out.rpm, 0), "RPM", "key"));
  boxes.push(
    resultBox(mode === "drilling" ? "Feed rate (plunge)" : "Feed rate",
      show("length", out.feedRate, metric ? 0 : 2), L.feedRate, "key")
  );
  // Removal rate: mm³ -> in³ is a cube of 25.4, and cm³ -> in³ is 16.387
  boxes.push(
    resultBox("Removal rate",
      isFinite(out.mrr) ? formatted(metric ? out.mrr : out.mrr / 16.387, metric ? 1 : 2) : "-",
      L.mrr)
  );
  boxes.push(
    resultBox("Power at cutter",
      isFinite(out.power) ? formatted(metric ? out.power : out.power / 0.7457, 2) : "-",
      L.power)
  );
  const time = isFinite(out.time) ? formatTime(out.time) : { value: "-", unit: "" };
  boxes.push(resultBox(mode === "drilling" ? "Drill time" : "Cut time", time.value, time.unit));

  if (mode === "milling") {
    boxes.push(resultBox("Feed per rev", show("small", out.feedPerRev, metric ? 3 : 4), L.perRev));
  } else if (mode === "turning") {
    boxes.push(
      resultBox("Finished diameter",
        out.finishDia > 0 ? show("length", out.finishDia, metric ? 2 : 3) : "-", L.length)
    );
  }

  // Drilling always shows the cutting speed; milling and turning show it only
  // when the max RPM lowers it from what was entered
  if (out.limited) {
    boxes.push(resultBox("Actual cutting speed", show("speed", out.vc, 0), L.speed, "limited"));
  } else if (mode === "drilling") {
    boxes.push(resultBox("Cutting speed", show("speed", out.vc, 0), L.speed));
  }

  results.replaceChildren.apply(results, boxes);
  warning.hidden = out.notes.length === 0;
  warning.textContent = out.notes.join(" ");
  updateReadout();
}

// Fill each material list, and set up suggestions and live updates
Object.values(forms).forEach(function (form) {
  const select = form.elements.material;
  MATERIALS.forEach(function (material, i) {
    select.add(new Option(material.name, i));
  });
  select.value = "0";
  suggest(form);

  form.addEventListener("input", function (event) {
    if (event.target.tagName === "SELECT") suggest(form);
    update();
  });
  form.addEventListener("submit", function (event) {
    event.preventDefault(); // Enter in a box shouldn't reload the page
  });
});

document.getElementById("calc-suggest").addEventListener("click", function () {
  suggest(forms[mode]);
  update();
});

// ---------- 4. Tabs, unit switch and saved settings ----------

const SETTINGS_KEY = "speedsFeedsSettings";
const tabs = document.querySelectorAll(".calc-tabs button");
const unitButtons = document.querySelectorAll(".calc-units button");

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ mode: mode, units: units }));
  } catch (error) {
    // Storage can be turned off; the page then starts with the defaults
  }
}

function setMode(newMode) {
  mode = newMode;
  tabs.forEach(function (tab) {
    tab.setAttribute("aria-selected", String(tab.dataset.mode === mode));
    tab.tabIndex = tab.dataset.mode === mode ? 0 : -1;
  });
  Object.values(forms).forEach(function (form) {
    form.hidden = form.dataset.mode !== mode;
  });
  history.replaceState(null, "", "#" + mode); // so a link can open a tab
  resetScene();
  update();
  saveSettings();
}

// Switch units, converting every value already typed in
function setUnits(newUnits) {
  if (newUnits !== units) {
    document.querySelectorAll(".calc-form input[data-q]").forEach(function (field) {
      const value = parseFloat(field.value);
      if (!isFinite(value)) return;
      const q = QUANTITIES[field.dataset.q];
      const metricValue = units === "metric" ? value : value * q.toMetric;
      const shown = newUnits === "metric" ? metricValue : metricValue / q.toMetric;
      field.value = trimmed(shown, q.decimals[newUnits]);
    });
    units = newUnits;
  }
  unitButtons.forEach(function (button) {
    button.setAttribute("aria-checked", String(button.dataset.units === units));
  });
  document.querySelectorAll("[data-unit]").forEach(function (label) {
    label.textContent = UNIT_LABELS[units][label.dataset.unit];
  });
  update();
  saveSettings();
}

tabs.forEach(function (tab, i) {
  tab.addEventListener("click", function () {
    setMode(tab.dataset.mode);
  });
  // Left and right arrows move between the tabs
  tab.addEventListener("keydown", function (event) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus();
    setMode(next.dataset.mode);
  });
});

unitButtons.forEach(function (button) {
  button.addEventListener("click", function () {
    setUnits(button.dataset.units);
  });
});

// ---------- 5. The visualizer ----------
//
// The scene runs on "simulated" time: real time multiplied by the slider's
// speed factor. The tool turns rpm / 60 revolutions per simulated second, and
// moves along its path a few pixels per revolution (far more than the real
// feed, so you can see it move). When the tool turns a lot in one frame, it is
// drawn several times along the way, faded, as motion blur.

const canvas = document.getElementById("calc-canvas");
const ctx = canvas.getContext("2d");
const speedSlider = document.getElementById("viz-speed");
const pauseButton = document.getElementById("viz-pause");
const readout = document.getElementById("viz-readout");
const percentField = document.getElementById("viz-percent");
const scaleBar = document.getElementById("viz-scale");

let width = 0;
let height = 0;
let paused = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let onScreen = true;

const sim = {
  angle: 0, // total rotation, radians
  travel: 0, // pixels moved along the tool path
  step: 0, // rotation in the last frame, for motion blur
  retract: 0, // drilling: seconds left in the retract after each hole
  chips: [],
};

// Start the mill and lathe partway into the cut, so there's something to see
function resetScene() {
  sim.travel = mode === "drilling" ? 0 : width * 0.35;
  sim.retract = 0;
  sim.chips = [];
}

// ----- Playback speed -----
//
// The slider is logarithmic, from 1/10,000 of real speed (0.01%) on the left
// to real speed (100%) on the right: each quarter of it is 10 times faster
// than the one before. Speed can also be typed in as a percent, which sets
// it exactly and moves the slider to match.

const MIN_PERCENT = 0.01;
let playback = 0; // fraction of real speed, set below

function sliderToFactor(position) {
  return Math.pow(10, -4 + (4 * position) / 1000);
}

function factorToSlider(factor) {
  return ((Math.log10(factor) + 4) / 4) * 1000;
}

function speedFactor() {
  return playback;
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
  const ratio = window.devicePixelRatio || 1;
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
  const factor = speedFactor();
  const real = formatted(latest.rpm, 0) + " RPM";
  const percent = factor * 100;
  if (percent >= 99.95) {
    readout.textContent = "100% of real speed - " + real + ".";
  } else {
    const shown = latest.rpm * factor;
    readout.textContent =
      percentText(percent) + "% of real speed - showing " +
      formatted(shown, shown < 10 ? 1 : 0) + " RPM of the real " + real + ".";
  }
}

function sizeCanvas() {
  const ratio = window.devicePixelRatio || 1;
  const box = canvas.getBoundingClientRect();
  width = box.width;
  height = box.height;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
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

// ----- Chips: little curls that fly off the cut and fade -----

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
    ctx.lineWidth = Math.max(1.5, chip.size / 4);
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

// On-screen chip speed follows how fast the tool visibly turns, within limits
function chipSpeed(radius, dt) {
  return clamp((0.7 * Math.abs(sim.step) * radius) / dt, 25, 450);
}

// ----- Milling: looking down on an end mill cutting along a block -----

const mill = {
  radius: 44,
  step: function (before, after, dt) {
    const cx = this.toolX();
    const pitch = (2 * Math.PI) / latest.teeth;
    // Each tooth throws a chip as it leaves the cut, at the bottom of the
    // cutter, flying back into the cleared slot
    const count = Math.min(3, passes(before, after, pitch, Math.PI / 2));
    for (let i = 0; i < count; i++) {
      addChip(cx, height / 2 + this.radius, Math.PI * 0.85, chipSpeed(this.radius, dt), 7, 0);
    }
  },
  toolX: function () {
    const R = this.radius;
    return -R + (sim.travel % (width + 2 * R));
  },
  draw: function () {
    const R = this.radius;
    const cy = height / 2;
    const x = this.toolX();
    const cut = 2 * R * Math.min(1, latest.engagement);
    const slot = latest.engagement >= 1;

    // The block, then the cleared floor behind the cutter
    const top = slot ? cy - R - 30 : cy + R - cut;
    ctx.fillStyle = "#A7AFB9";
    ctx.fillRect(0, top, width, height - top);
    ctx.fillStyle = "#7D858F";
    ctx.fillRect(0, cy + R - cut, Math.max(0, x), cut);
    ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
    ctx.fillRect(0, top, width, 2);

    drawChips(latest.chip);
    drawCutter(x, cy, R, latest.teeth);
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
  const body = ctx.createRadialGradient(cx - R / 3, cy - R / 3, 2, cx, cy, R);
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
      ctx.lineWidth = 2;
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

const lathe = {
  radius: 46,
  left: 78, // where the workpiece leaves the chuck
  toolX: function () {
    const right = width - 12;
    const run = right - this.left - 20;
    return right - (sim.travel % run);
  },
  depth: function () {
    // Depth of cut drawn to scale with the radius, within limits
    const form = forms.turning;
    const ratio = readNumber(form, "ap") / (readNumber(form, "dia") / 2);
    return clamp((ratio || 0.1) * this.radius, 3, 18);
  },
  step: function (before, after, dt) {
    // A continuous chip, drawn as a stream of curls off the tool tip
    const count = Math.min(3, passes(before, after, Math.PI / 2, 0));
    const tipY = height / 2 + this.radius - this.depth();
    for (let i = 0; i < count; i++) {
      addChip(this.toolX(), tipY, Math.PI * 0.35, chipSpeed(this.radius, dt) * 0.6, 9, 120);
    }
  },
  draw: function () {
    const R = this.radius;
    const cy = height / 2;
    const x = this.toolX();
    const cutR = R - this.depth();
    const right = width - 12;
    const b = blur(Math.PI / 3);

    // Chuck body and its three jaws, which slide past as it turns
    ctx.fillStyle = "#4C566A";
    ctx.fillRect(0, cy - R - 34, this.left - 14, 2 * R + 68);
    for (let c = 0; c < b.copies; c++) {
      ctx.globalAlpha = b.alpha;
      for (let k = 0; k < 3; k++) {
        const a = sim.angle - (b.span * c) / b.copies + (k * 2 * Math.PI) / 3;
        if (Math.cos(a) <= 0) continue; // on the far side
        ctx.fillStyle = "#88909B";
        ctx.fillRect(this.left - 16, cy + Math.sin(a) * (R + 14) - 9, 16, 18);
      }
    }
    ctx.globalAlpha = 1;

    // The workpiece: uncut stock up to the tool, the turned section after it
    drawCylinder(this.left, x, R, "#B9C0C9");
    drawCylinder(x, right, cutR, "#DCE1E7");
    // Lines along the part that sweep past as it spins
    for (let c = 0; c < b.copies; c++) {
      for (let k = 0; k < 6; k++) {
        const a = sim.angle - (b.span * c) / b.copies + (k * Math.PI) / 3;
        if (Math.cos(a) <= 0) continue;
        ctx.globalAlpha = b.alpha * Math.cos(a) * 0.6;
        ctx.strokeStyle = "#4C566A";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(this.left, cy + Math.sin(a) * R);
        ctx.lineTo(x, cy + Math.sin(a) * R);
        ctx.moveTo(x, cy + Math.sin(a) * cutR);
        ctx.lineTo(right, cy + Math.sin(a) * cutR);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    drawChips(latest.chip);

    // Tool holder coming up from the front, with a gold insert on its tip
    const tipY = cy + cutR;
    ctx.fillStyle = "#5E6773";
    ctx.beginPath();
    ctx.moveTo(x + 4, tipY + 14);
    ctx.lineTo(x + 34, tipY + 14);
    ctx.lineTo(x + 34, height + 2);
    ctx.lineTo(x + 4, height + 2);
    ctx.fill();
    ctx.fillStyle = forms.turning.elements.tool.value === "hss" ? "#C9CED6" : "#EBCB8B";
    ctx.beginPath();
    ctx.moveTo(x, tipY);
    ctx.lineTo(x + 26, tipY + 6);
    ctx.lineTo(x + 30, tipY + 24);
    ctx.lineTo(x + 6, tipY + 18);
    ctx.closePath();
    ctx.fill();
  },
};

// A shaded bar from x1 to x2, centered on the canvas
function drawCylinder(x1, x2, r, color) {
  if (x2 <= x1) return;
  const cy = height / 2;
  const shade = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  shade.addColorStop(0, "#5B636E");
  shade.addColorStop(0.35, color);
  shade.addColorStop(0.5, "#FFFFFF");
  shade.addColorStop(0.65, color);
  shade.addColorStop(1, "#4B525C");
  ctx.fillStyle = shade;
  ctx.fillRect(x1, cy - r, x2 - x1, 2 * r);
}

// ----- Drilling: side view of a drill going into a block, then retracting -----

const drill = {
  half: 17, // half the drill's width
  top: function () {
    return Math.round(height * 0.45); // top of the block
  },
  start: function () {
    return this.top() - 22; // drill tip before each hole
  },
  depth: function () {
    return (height - this.top()) * 0.65;
  },
  tipY: function () {
    if (sim.retract > 0) {
      // Pull back out over half a second, in real time
      return this.start() + (this.top() + this.depth() - this.start()) * (sim.retract / 0.5);
    }
    return Math.min(this.start() + sim.travel, this.top() + this.depth());
  },
  step: function (before, after, dt) {
    if (sim.retract > 0) {
      sim.retract -= dt;
      if (sim.retract <= 0) sim.travel = 0;
      return;
    }
    if (this.start() + sim.travel >= this.top() + this.depth()) {
      sim.retract = 0.5;
      return;
    }
    // Chips climb out of the hole and spill over the sides
    if (this.tipY() > this.top()) {
      const count = Math.min(3, passes(before, after, Math.PI, 0));
      const speed = chipSpeed(this.half, dt) * 0.8;
      for (let i = 0; i < count; i++) {
        const side = Math.random() < 0.5 ? -1 : 1;
        const x = width / 2 + side * (this.half + 2);
        addChip(x, this.top() - 2, side < 0 ? -Math.PI * 0.75 : -Math.PI * 0.25, speed, 6, 260);
      }
    }
  },
  draw: function () {
    const cx = width / 2;
    const h = this.half;
    const top = this.top();
    const tip = this.tipY();
    const point = h * 0.6; // a 118 degree point
    const b = blur(Math.PI);

    // The block, with the hole drilled so far
    ctx.fillStyle = "#A7AFB9";
    ctx.fillRect(24, top, width - 48, height - top - 10);
    ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
    ctx.fillRect(24, top, width - 48, 2);
    const holeTip = sim.retract > 0 ? top + this.depth() : tip;
    if (holeTip > top) {
      ctx.fillStyle = "#3B4252";
      ctx.beginPath();
      ctx.moveTo(cx - h, top);
      ctx.lineTo(cx - h, Math.max(top, holeTip - point));
      ctx.lineTo(cx, holeTip);
      ctx.lineTo(cx + h, Math.max(top, holeTip - point));
      ctx.lineTo(cx + h, top);
      ctx.fill();
    }

    drawChips(latest.chip);

    // Chuck at the top
    ctx.fillStyle = "#4C566A";
    ctx.fillRect(cx - 36, -2, 72, 40);
    ctx.fillStyle = "#5E6773";
    ctx.fillRect(cx - 22, 38, 44, 10);

    // Drill body with its point, then flutes that wind up it as it turns
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - h, 48);
    ctx.lineTo(cx - h, tip - point);
    ctx.lineTo(cx, tip);
    ctx.lineTo(cx + h, tip - point);
    ctx.lineTo(cx + h, 48);
    ctx.closePath();
    const body = ctx.createLinearGradient(cx - h, 0, cx + h, 0);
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
      for (let y = tip - offset; y > 0; y -= lead / 2) {
        ctx.beginPath();
        ctx.moveTo(cx - h, y);
        ctx.lineTo(cx + h, y - h * 1.2);
        ctx.lineTo(cx + h, y - h * 1.2 - lead * 0.2);
        ctx.lineTo(cx - h, y - lead * 0.2);
        ctx.fill();
      }
    }
    ctx.restore();
  },
};

const scenes = { milling: mill, turning: lathe, drilling: drill };

// ----- The animation loop -----

let lastTime = performance.now();

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  if (onScreen) {
    const scene = scenes[mode];
    if (latest && !paused) {
      const revs = (latest.rpm / 60) * dt * speedFactor();
      const before = sim.angle;
      sim.step = revs * 2 * Math.PI;
      sim.angle += sim.step;
      // Move a few pixels per turn: more feed per rev, faster travel
      sim.travel += revs * clamp(latest.feedPerRev * 25, 2, 14);
      scene.step(before, sim.angle, dt);
      moveChips(dt);
    } else {
      sim.step = 0;
    }
    draw(scene);
  }
  requestAnimationFrame(frame);
}

function draw(scene) {
  ctx.clearRect(0, 0, width, height);
  if (!latest) {
    ctx.fillStyle = "#D8DEE9";
    ctx.font = "16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Enter values to see the tool cut", width / 2, height / 2);
    return;
  }
  scene.draw();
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

// Only animate while the canvas is on screen
if ("IntersectionObserver" in window) {
  new IntersectionObserver(function (entries) {
    onScreen = entries[0].isIntersecting;
  }).observe(canvas);
}

window.addEventListener("resize", function () {
  sizeCanvas();
  drawScale();
});

// ---------- Start up ----------

let saved = {};
try {
  saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
} catch (error) {
  saved = {};
}
const linked = location.hash.slice(1);

sizeCanvas();
setPlayback(sliderToFactor(Number(speedSlider.value)), "slider");
setUnits(saved.units === "metric" ? "metric" : "imperial");
setMode(forms[linked] ? linked : forms[saved.mode] ? saved.mode : "milling");
requestAnimationFrame(frame);
