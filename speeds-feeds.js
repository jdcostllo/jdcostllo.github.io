// Speeds and feeds calculator for speeds-feeds.html
//
// Three operations (milling, turning, drilling), each with its own form, in
// inch or metric units. All the math is done in metric (m/min, mm, mm/min),
// so each value is converted from the units on screen when it is read and
// back again when it is shown. The animation below the calculator is in its
// own file, speeds-feeds-viz.js.
//
// The file is laid out top to bottom as:
//   1. Material data and suggested starting values
//   2. Units: labels, conversions and number formatting
//   3. The calculator: reading the form, the formulas and the results
//   4. Tabs, unit switch and saved settings

// ---------- 1. Materials ----------
//
// Rough, middle-of-the-road cutting speeds in surface feet per minute for HSS
// and carbide tools. "feed" scales the suggested feed (1 = mild steel), "power"
// is the unit power in hp per cubic inch per minute (how hard the material is
// to cut). "stock" is the color of the part in the visualizer and "chip" the
// color of its chips: a fresh-cut chip is brighter than the stock, and steels
// and titanium often come off straw or blue from the heat. Every chip color is
// light enough to show on the visualizer's dark background.
const MATERIALS = [
  { name: "Aluminum (6061)", hss: 300, carbide: 800, feed: 1.5, power: 0.3, stock: "#BCC3CB", chip: "#E4E8ED" },
  { name: "Brass / Bronze (Free-Cutting)", hss: 200, carbide: 500, feed: 1.3, power: 0.7, stock: "#C5A04A", chip: "#E6C76E" },
  { name: "Plastic (Acetal / Delrin)", hss: 500, carbide: 1000, feed: 1.5, power: 0.1, stock: "#2C6DB8", chip: "#6AA6EC" },
  { name: "Cast Iron (Gray)", hss: 80, carbide: 300, feed: 1.1, power: 0.8, stock: "#6E7175", chip: "#A3A6AA" },
  { name: "Mild Steel (1018)", hss: 100, carbide: 400, feed: 1.0, power: 1.1, stock: "#959BA2", chip: "#C3C8CE" },
  { name: "Alloy Steel (4140)", hss: 70, carbide: 300, feed: 0.85, power: 1.4, stock: "#6C727A", chip: "#9A90C4" },
  { name: "Stainless Steel (304)", hss: 50, carbide: 250, feed: 0.7, power: 1.5, stock: "#B6BBC0", chip: "#D6B56C" },
  { name: "Titanium (6Al-4V)", hss: 30, carbide: 150, feed: 0.6, power: 1.3, stock: "#8C8984", chip: "#C9B48A" },
  // For anything not listed: pick one, then type the material's name. "other"
  // is the placeholder for the name box. The numbers are cautious guesses for
  // the group, so the results carry a note saying so.
  { name: "Other Plastic", other: "e.g. UHMW, HDPE, Nylon", hss: 400, carbide: 800, feed: 1.3, power: 0.15, stock: "#2C6DB8", chip: "#6AA6EC" },
  { name: "Other Metal", other: "e.g. Copper, 6Al-4V, Tool Steel", hss: 60, carbide: 250, feed: 0.8, power: 1.3, stock: "#969CA3", chip: "#C3C8CE" },
  { name: "Something Else", other: "e.g. Hardwood, G10, Graphite", hss: 60, carbide: 250, feed: 0.8, power: 1.0, stock: "#A2865F", chip: "#CDB48C" },
];

// The name typed for an "Other" material, or "" for a listed one
function otherName(form) {
  const material = MATERIALS[form.elements.material.value];
  return material && material.other ? form.elements.materialName.value.trim() : "";
}

// Show the name box only when an "Other" material is picked
function syncOther(form) {
  const material = MATERIALS[form.elements.material.value];
  const field = form.elements.materialName;
  field.closest("label").hidden = !(material && material.other);
  if (material && material.other) field.placeholder = material.other;
}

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
    // Drills run a little slower than end mills, and a 2-flute drill feeds
    // about D / 55 per rev. Each flute (lip) takes its own chip, so a drill
    // with more flutes feeds proportionally more per rev.
    const flutes = Math.round(readNumber(form, "teeth")) || 2;
    sfm *= 0.8;
    feedIn = clamp(0.018 * diaIn, 0.001, 0.02) * material.feed * (flutes / 2);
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

// How far the arrow keys (and the up/down buttons in a field) move each value.
// Feed is finer for a milling chip load than for a feed per revolution.
const STEPS = {
  speed: { imperial: 10, metric: 5 }, // SFM, m/min
  dia: { imperial: 0.01, metric: 0.1 }, // in, mm
  ap: { imperial: 0.005, metric: 0.1 },
  ae: { imperial: 0.005, metric: 0.1 },
  len: { imperial: 0.1, metric: 1 },
  feed: { imperial: 0.001, metric: 0.01 },
  chipLoad: { imperial: 0.0005, metric: 0.01 },
  maxRpm: { imperial: 100, metric: 100 },
};

function setSteps() {
  Object.values(forms).forEach(function (form) {
    Array.from(form.elements).forEach(function (field) {
      const key = field.name === "feed" && form.dataset.mode === "milling" ? "chipLoad" : field.name;
      if (STEPS[key]) field.step = STEPS[key][units];
    });
  });
}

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
    materialName: otherName(form),
  };
}

// The formulas. Returns everything the results and the visualizer need.
function calculate(v) {
  const out = { notes: [] };
  if (!(v.vc > 0 && v.d > 0 && v.feed > 0)) return null;

  if (v.material.other) {
    out.notes.push(
      (v.materialName || v.material.name) + " uses cautious, generic starting values for " +
        v.material.name.toLowerCase() + ". Check them against your tooling maker's numbers for this material."
    );
  }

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
    const flutes = v.teeth > 0 ? Math.round(v.teeth) : 2;
    out.feedPerRev = v.feed;
    out.feedRate = out.rpm * v.feed;
    out.mrr = ((Math.PI * v.d * v.d) / 4) * out.feedRate / 1000;
    out.teeth = flutes;
    out.feedPerLip = v.feed / flutes; // what each flute cuts per turn
  }

  // Unit power in hp per in³/min, converted to kW per cm³/min
  out.power = out.mrr * v.material.power * (0.7457 / 16.387);
  out.time = v.len > 0 ? v.len / out.feedRate : NaN; // minutes
  out.chip = v.material.chip;
  out.stock = v.material.stock;
  out.geo = v; // the inputs in mm, for drawing the scene to scale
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

// Tell the visualizer (speeds-feeds-viz.js) the results changed
function announce() {
  document.dispatchEvent(new Event("calc:update"));
}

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
    announce();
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
  } else {
    boxes.push(resultBox("Feed per lip", show("small", out.feedPerLip, metric ? 3 : 4), L.length + "/lip"));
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
  announce();
}

// Fill each material list, add the name box for "Other" materials under it,
// and set up suggestions and live updates
Object.values(forms).forEach(function (form) {
  const select = form.elements.material;
  MATERIALS.forEach(function (material, i) {
    select.add(new Option(material.name, i));
  });
  select.value = "0";

  const nameLabel = document.createElement("label");
  nameLabel.className = "calc-material-name";
  nameLabel.append("Material Name");
  const nameField = document.createElement("input");
  nameField.name = "materialName";
  nameField.type = "text";
  nameField.maxLength = 60;
  nameLabel.appendChild(nameField);
  select.closest("label").after(nameLabel);
  syncOther(form);
  suggest(form);

  form.addEventListener("input", function (event) {
    if (event.target === select) {
      syncOther(form);
      if (!nameLabel.hidden) nameField.focus();
    }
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
  setSteps();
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

// ---------- Start up ----------
//
// The visualizer lives in speeds-feeds-viz.js, loaded after this file. This
// file tells it when the results change with a "calc:update" event.

let saved = {};
try {
  saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
} catch (error) {
  saved = {};
}
const linked = location.hash.slice(1);

setUnits(saved.units === "metric" ? "metric" : "imperial");
setMode(forms[linked] ? linked : forms[saved.mode] ? saved.mode : "milling");
