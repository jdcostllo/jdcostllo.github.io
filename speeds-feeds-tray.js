// Catch tray and text export for speeds-feeds.html
//
// "Add to Catch Tray" pins the cut on screen (the operation, units, every
// input and the results) to a tray fixed to the bottom of the window, like the
// tap drill chart's tray on tap-drill-chart.html, and uses the same styles. Click a
// card to load its values back into the calculator. Pins are saved in this
// browser (localStorage), so they survive a page reload. Drag a card by its
// six-dot handle to reorder the tray.
//
// "Download Cut Info" saves the cut on screen as a plain text file, and each
// card's arrow (or the tray's Download button) saves pinned cuts the same way.
//
// Save Tray and Load Tray File (or dropping a tray file on the page) come
// from tray-file.js; this file checks each loaded cut against the forms.
//
// Loaded after speeds-feeds.js and tray-file.js, and uses its forms, mode,
// units, setMode, setUnits, update, otherName and syncOther.

const PINS_KEY = "speedsFeedsPins";
const PAGE_URL = "https://jdcostllo.github.io/speeds-feeds.html";
const MODE_NAMES = { milling: "Milling", turning: "Turning", drilling: "Drilling" };
const UNIT_NAMES = { imperial: "Inch", metric: "Metric" };

const tray = document.getElementById("catch-tray");
const trayItems = document.getElementById("catch-tray-items");
const trayCount = document.getElementById("catch-tray-count");
const trayToggle = document.getElementById("catch-tray-toggle");
const trayClear = document.getElementById("catch-tray-clear");
const trayDownload = document.getElementById("catch-tray-download");
const trayUp = document.getElementById("catch-tray-up");
const trayDown = document.getElementById("catch-tray-down");
const pinButton = document.getElementById("calc-pin");
const unpinButton = document.getElementById("calc-unpin");
const downloadButton = document.getElementById("calc-download");
const pinStatus = document.getElementById("calc-pin-status");
const traySave = document.getElementById("catch-tray-save");
const trayLoad = document.getElementById("calc-tray-load");

// ---------- Capturing a cut ----------
//
// A cut ("recipe") keeps the raw field values, to load back into the form, and
// a labeled copy of the inputs and results as shown, for the card and the text
// file. Both are in the units that were on screen when it was pinned.

function captureCut() {
  const form = forms[mode];
  const values = {};
  const inputs = [];
  form.querySelectorAll("label").forEach(function (label) {
    const control = label.querySelector("input, select");
    if (!control || label.hidden) return; // the name box when no "Other" is picked
    values[control.name] = control.value;
    if (control.name === "materialName") return; // shown with the material, below
    let text = control.tagName === "SELECT"
      ? control.options[control.selectedIndex].text
      : control.value.trim();
    // "UHMW (Other Plastic)"
    if (control.name === "material" && otherName(form)) text = otherName(form) + " (" + text + ")";
    if (!text) return; // skip empty optional fields, like Max RPM
    const unit = label.querySelector(".unit");
    inputs.push({
      name: control.name,
      label: label.firstChild.textContent.trim(),
      value: text,
      unit: unit ? unit.textContent : "",
    });
  });

  const results = Array.from(document.querySelectorAll("#calc-results .calc-result")).map(function (box) {
    const unit = box.querySelector("span");
    return {
      label: box.querySelector("small").textContent,
      value: box.querySelector("strong").textContent,
      unit: unit ? unit.textContent : "",
    };
  });

  const warning = document.getElementById("calc-warning");
  return {
    mode: mode,
    units: units,
    values: values,
    inputs: inputs,
    results: results,
    notes: warning.hidden ? "" : warning.textContent,
    saved: new Date().toISOString(),
  };
}

// Two cuts are the same if they have the same operation, units and values
function sameCut(a, b) {
  return a.mode === b.mode && a.units === b.units &&
    JSON.stringify(a.values) === JSON.stringify(b.values);
}

// Put a pinned cut back into the calculator
function loadCut(cut) {
  setUnits(cut.units); // first, so the values go into fields in the right units
  const form = forms[cut.mode];
  form.elements.materialName.value = ""; // cuts with a listed material have no name
  Object.keys(cut.values).forEach(function (name) {
    if (form.elements[name]) form.elements[name].value = cut.values[name];
  });
  syncOther(form);
  setMode(cut.mode); // also recalculates

  // Bring the inputs into view if they've been scrolled away
  const top = document.getElementById("calculator").getBoundingClientRect().top;
  if (top < 0 || top > window.innerHeight * 0.5) {
    document.getElementById("calculator").scrollIntoView({ behavior: "smooth" });
  }
}

// ---------- Text export ----------

// "Milling - Aluminum (6061) - Carbide End Mill"
function cutTitle(cut) {
  return [MODE_NAMES[cut.mode]].concat(
    ["material", "tool"].map(function (name) {
      const input = findInput(cut, name);
      return input ? input.value : "";
    }).filter(Boolean)
  ).join(" - ");
}

function findInput(cut, name) {
  return cut.inputs.find(function (input) {
    return input.name === name;
  });
}

function findResult(cut, label) {
  return cut.results.find(function (result) {
    return result.label.indexOf(label) === 0;
  });
}

// "  Spindle speed ........ 6,112 RPM"
function dottedLine(label, value, unit) {
  const width = 32;
  const dots = label.length + 2 < width ? " " + ".".repeat(width - label.length - 2) + " " : " ";
  return "  " + label + dots + value + (unit ? " " + unit : "");
}

function cutText(cut) {
  const lines = [];
  const saved = new Date(cut.saved);
  lines.push("SPEEDS & FEEDS - " + cutTitle(cut).toUpperCase());
  lines.push("=".repeat(lines[0].length));
  lines.push("Operation: " + MODE_NAMES[cut.mode]);
  lines.push("Units:     " + UNIT_NAMES[cut.units]);
  lines.push("Saved:     " + saved.toLocaleString());
  lines.push("");
  lines.push("INPUTS");
  cut.inputs.forEach(function (input) {
    lines.push(dottedLine(input.label, input.value, input.unit));
  });
  lines.push("");
  lines.push("RESULTS");
  cut.results.forEach(function (result) {
    lines.push(dottedLine(result.label, result.value, result.unit));
  });
  if (cut.notes) {
    lines.push("");
    lines.push("NOTES");
    lines.push("  " + cut.notes);
  }
  return lines.join("\n");
}

function fileText(cuts) {
  const footer = [
    "",
    "-".repeat(60),
    "From the Speeds & Feeds Calculator: " + PAGE_URL,
    "AI generated - verify before use. Suggested values are rough starting",
    "points; check them against your tooling maker's numbers.",
    "",
  ];
  return cuts.map(cutText).join("\n\n\n") + "\n" + footer.join("\n");
}

// "speeds-feeds-milling-aluminum-6061-carbide-end-mill.txt"
function fileName(cuts) {
  if (cuts.length !== 1) return "speeds-feeds-" + cuts.length + "-cuts.txt";
  const slug = cutTitle(cuts[0]).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return "speeds-feeds-" + slug + ".txt";
}

function download(cuts, name) {
  const blob = new Blob([fileText(cuts)], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name || fileName(cuts);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () {
    URL.revokeObjectURL(link.href);
  }, 1000);
}

// ---------- Pins ----------

let pins = loadPins();

function loadPins() {
  try {
    const saved = JSON.parse(localStorage.getItem(PINS_KEY)) || [];
    return saved.filter(function (cut) {
      return cut && forms[cut.mode] && cut.values && cut.inputs && cut.results;
    });
  } catch (error) {
    return [];
  }
}

function savePins() {
  try {
    localStorage.setItem(PINS_KEY, JSON.stringify(pins));
  } catch (error) {
    // Storage can be turned off; pins then just last until the page closes
  }
}

let statusTimer = null;
function showStatus(text) {
  pinStatus.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(function () {
    pinStatus.textContent = "";
  }, 2500);
}

// Pulse the pin button while the cut on screen isn't in the tray yet
function updatePinButton() {
  if (!latest) {
    TrayFile.pinState(pinButton, "off", unpinButton);
    return;
  }
  const cut = captureCut();
  const inTray = pins.some(function (pin) { return sameCut(pin, cut); });
  TrayFile.pinState(pinButton, inTray ? "in" : "new", unpinButton);
}
document.addEventListener("calc:update", updatePinButton);

function flashCard(index) {
  const card = trayItems.children[index];
  if (!card) return;
  card.scrollIntoView({ block: "nearest" });
  card.classList.remove("flash");
  void card.offsetWidth; // restart the animation
  card.classList.add("flash");
}

// Remove from Tray: the same as the x on this cut's card
unpinButton.addEventListener("click", function () {
  const cut = captureCut();
  const index = pins.findIndex(function (pin) { return sameCut(pin, cut); });
  if (index < 0) return;
  pins.splice(index, 1);
  savePins();
  render();
  showStatus("Removed.");
  pinButton.focus(); // this button hides itself
});

pinButton.addEventListener("click", function () {
  if (!latest) {
    showStatus("Fill in the inputs first.");
    return;
  }
  const cut = captureCut();
  const existing = pins.findIndex(function (pin) {
    return sameCut(pin, cut);
  });
  if (existing >= 0) {
    showStatus("Already in the tray.");
    tray.classList.remove("collapsed");
    render();
    flashCard(existing);
    return;
  }
  pins.push(cut);
  savePins();
  tray.classList.remove("collapsed");
  render();
  flashCard(pins.length - 1);
  showStatus("Pinned.");
});

downloadButton.addEventListener("click", function () {
  if (!latest) {
    showStatus("Fill in the inputs first.");
    return;
  }
  download([captureCut()]);
});

// ---------- Cards ----------

// The few values worth seeing at a glance; the text file has everything
function cardFields(cut) {
  // The first field is labeled with the operation: "MILLING / Aluminum (6061)"
  const material = findInput(cut, "material");
  const fields = [{ label: MODE_NAMES[cut.mode], value: material ? material.value : "" }];
  const add = function (label, item) {
    if (item) fields.push({ label: label, value: item.value + (item.unit ? " " + item.unit : "") });
  };
  add("Tool", findInput(cut, "tool"));
  add("Diameter", findInput(cut, "dia"));
  if (cut.mode !== "turning") add("Flutes", findInput(cut, "teeth"));
  add("Spindle", findResult(cut, "Spindle speed"));
  add("Feed rate", findResult(cut, "Feed rate"));
  add(cut.mode === "milling" ? "Chip load" : "Feed/rev", findInput(cut, "feed"));
  if (cut.mode !== "drilling") add("Depth", findInput(cut, "ap"));
  if (cut.mode === "milling") add("Width", findInput(cut, "ae"));
  return fields;
}

// The operation's shape: a square, circle or triangle
function opMark(mode) {
  const mark = document.createElement("span");
  mark.className = "op-mark " + mode;
  mark.setAttribute("aria-hidden", "true");
  return mark;
}

function makeCard(cut, index) {
  const card = document.createElement("div");
  // Colored by operation, with a shape by its name (see speeds-feeds.css)
  card.className = "tray-card calc-tray-card " + cut.mode;
  card.dataset.index = index;
  card.appendChild(makeHandle(card));

  // The values are one big button: click it to load the cut
  const load = document.createElement("button");
  load.type = "button";
  load.className = "tray-load";
  load.title = "Load this cut into the calculator";
  load.setAttribute("aria-label", "Load " + cutTitle(cut) + " into the calculator");
  cardFields(cut).forEach(function (item) {
    const field = document.createElement("span");
    field.className = "tray-field";
    const label = document.createElement("small");
    label.textContent = item.label;
    if (item.label === MODE_NAMES[cut.mode]) label.prepend(opMark(cut.mode));
    field.append(label, document.createTextNode(item.value));
    load.appendChild(field);
  });
  load.addEventListener("click", function () {
    loadCut(cut);
    showStatus("Loaded from the tray.");
  });
  card.appendChild(load);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "tray-remove";
  remove.setAttribute("aria-label", "Unpin");
  remove.title = "Unpin";
  remove.textContent = "×";
  remove.addEventListener("click", function () {
    pins.splice(index, 1);
    savePins();
    render();
  });
  card.appendChild(remove);

  const save = document.createElement("button");
  save.type = "button";
  save.className = "tray-save";
  save.setAttribute("aria-label", "Download this cut as a text file");
  save.title = "Download as a text file";
  save.innerHTML = '<svg class="tray-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M8 1.5v10M4 7.5l4 4 4-4M2.5 14.5h11"/></svg>';
  save.addEventListener("click", function () {
    download([cut]);
  });
  card.appendChild(save);
  return card;
}

// ---------- Reordering the cards ----------
//
// The same as the tap drill chart's tray: drag a card by its six-dot handle,
// or focus the handle and use the arrow keys.

function makeHandle(card) {
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = "tray-handle";
  handle.setAttribute("aria-label", "Reorder (drag, or use arrow keys)");
  handle.textContent = "⠿";

  handle.addEventListener("pointerdown", function () {
    card.draggable = true;
  });
  handle.addEventListener("pointerup", function () {
    card.draggable = false;
  });

  handle.addEventListener("keydown", function (event) {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const from = Number(card.dataset.index);
    const to = from + step;
    if (to < 0 || to >= pins.length) return;
    pins.splice(to, 0, pins.splice(from, 1)[0]);
    savePins();
    render();
    trayItems.children[to].querySelector(".tray-handle").focus();
  });
  return handle;
}

let draggedCard = null;

trayItems.addEventListener("dragstart", function (event) {
  draggedCard = event.target.closest(".tray-card");
  if (!draggedCard) return;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", draggedCard.dataset.index); // needed by Firefox
  setTimeout(function () {
    if (draggedCard) draggedCard.classList.add("dragging");
  }, 0);
});

trayItems.addEventListener("dragover", function (event) {
  if (!draggedCard) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  const over = event.target.closest(".tray-card");
  if (!over || over === draggedCard) return;
  const box = over.getBoundingClientRect();
  const after = event.clientX > box.left + box.width / 2;
  trayItems.insertBefore(draggedCard, after ? over.nextSibling : over);
});

trayItems.addEventListener("drop", function (event) {
  event.preventDefault();
});

// Save the order the cards are in now (each card remembers its old index)
trayItems.addEventListener("dragend", function () {
  if (!draggedCard) return;
  draggedCard = null;
  pins = Array.from(trayItems.children).map(function (card) {
    return pins[Number(card.dataset.index)];
  });
  savePins();
  render();
});

// ---------- Drawing the tray ----------

function render() {
  trayItems.replaceChildren.apply(trayItems, pins.map(makeCard));
  trayCount.textContent = pins.length;
  tray.hidden = pins.length === 0;
  trayToggle.textContent = tray.classList.contains("collapsed") ? "Show" : "Hide";
  trayToggle.setAttribute("aria-expanded", String(!tray.classList.contains("collapsed")));

  // Leave room at the bottom of the page so the tray never covers the page
  document.body.style.paddingBottom = tray.hidden ? "" : tray.offsetHeight + "px";
  updateScrollArrows();
  updatePinButton();
}

function updateScrollArrows() {
  const top = trayItems.scrollTop;
  const hiddenBelow = trayItems.scrollHeight - trayItems.clientHeight - top;
  trayUp.hidden = top <= 1;
  trayDown.hidden = hiddenBelow <= 1;
}

trayItems.addEventListener("scroll", updateScrollArrows, { passive: true });

function scrollTray(direction) {
  trayItems.scrollBy({ top: direction * trayItems.clientHeight * 0.8, behavior: "smooth" });
}
trayUp.addEventListener("click", function () { scrollTray(-1); });
trayDown.addEventListener("click", function () { scrollTray(1); });

trayToggle.addEventListener("click", function () {
  tray.classList.toggle("collapsed");
  render();
});

trayClear.addEventListener("click", function () {
  const count = pins.length === 1 ? "the 1 cut" : "all " + pins.length + " cuts";
  if (!window.confirm("Remove " + count + " from the catch tray? This can't be undone.")) return;
  pins = [];
  savePins();
  render();
});

// The whole tray downloads under the tray's name, if it has one
trayDownload.addEventListener("click", function () {
  if (pins.length) download(pins, trayFile.fileName(".txt", fileName(pins)));
});

// ---------- Tray file: save and load (see tray-file.js) ----------

// Rebuild one cut from untrusted data. The raw values must fit the operation's
// own fields: a choice from the list, or a number at or above the field's
// minimum (optional fields may be blank); anything else gets the field's
// default. The labeled inputs and results are only ever shown as text.
function cleanCut(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.mode !== "string") return null;
  if (!Object.prototype.hasOwnProperty.call(forms, raw.mode)) return null;
  if (raw.units !== "imperial" && raw.units !== "metric") return null;
  if (!raw.values || typeof raw.values !== "object") return null;
  if (!Array.isArray(raw.inputs) || !Array.isArray(raw.results)) return null;

  const values = {};
  forms[raw.mode].querySelectorAll("input, select").forEach(function (el) {
    if (!el.name) return;
    const v = raw.values[el.name];
    if (el.tagName === "SELECT") {
      const ok = Array.from(el.options).some(function (o) { return o.value === v; });
      values[el.name] = ok ? v : el.options[0].value;
    } else if (el.type === "text") {
      values[el.name] = TrayFile.text(v, el.maxLength > 0 ? el.maxLength : 60);
    } else {
      const n = typeof v === "string" ? Number(v) : NaN;
      const min = el.min === "" ? -Infinity : parseFloat(el.min);
      if (v === "" && !el.defaultValue) values[el.name] = "";
      else values[el.name] = isFinite(n) && v.trim() !== "" && n >= min ? String(n) : el.defaultValue;
    }
  });

  const labeled = function (list, withName) {
    return list.slice(0, 40).filter(function (item) {
      return item && typeof item === "object";
    }).map(function (item) {
      const out = withName ? { name: TrayFile.text(item.name, 40) } : {};
      out.label = TrayFile.text(item.label);
      out.value = TrayFile.text(item.value);
      out.unit = TrayFile.text(item.unit);
      return out;
    });
  };

  return {
    mode: raw.mode,
    units: raw.units,
    values: values,
    inputs: labeled(raw.inputs, true),
    results: labeled(raw.results, false),
    notes: TrayFile.text(raw.notes, 500),
    saved: TrayFile.date(raw.saved),
  };
}

const trayFile = TrayFile.setup({
  format: "speeds-feeds-catch-tray",
  noun: "cut",
  getItems: function () { return pins; },
  setItems: function (items) {
    pins = items;
    savePins();
    tray.classList.remove("collapsed");
    render();
  },
  same: sameCut,
  clean: cleanCut,
  toFile: function (cut) { return cut; },
  describe: function (cut) {
    return cardFields(cut).map(function (f) { return f.label + " " + f.value; }).join(", ");
  },
  status: showStatus,
  namesDownload: true,
  saveButton: traySave,
  loadButton: trayLoad,
});

window.addEventListener("resize", render);
render();
