// Catch tray for the tap drill chart on tap-drill-chart.html
//
// Click (or press Enter on) any row in a .tap-chart table to pin it. Pinned
// rows are copied into a tray fixed to the bottom of the window, so the values
// stay in view while you scroll the long chart. Click the row again, or the x on
// its card, to unpin it. Pins are saved in this browser (localStorage), so they
// survive a page reload. Drag a card by its six-dot handle to reorder the tray,
// or press Sort to list inch drills small to large, then metric taps small to
// large. Inch and metric cards are colored apart (see --inch-* and --metric-*
// in jdcostllo.css).
// The tray's Download button saves the pinned rows as a text file, a drill
// list to print or keep. Save Tray and Load Tray File (or dropping a tray file
// on the page) come from tray-file.js; a tray file keeps each row's cells, and
// loading matches them back to the chart's rows.
//
// Loaded after tray-file.js.

const STORAGE_KEY = "tapChartPins";

const tray = document.getElementById("catch-tray");
const trayItems = document.getElementById("catch-tray-items");
const trayCount = document.getElementById("catch-tray-count");
const trayToggle = document.getElementById("catch-tray-toggle");
const trayClear = document.getElementById("catch-tray-clear");
const trayDownload = document.getElementById("catch-tray-download");
const traySort = document.getElementById("catch-tray-sort");
const trayUp = document.getElementById("catch-tray-up");
const trayDown = document.getElementById("catch-tray-down");
const traySave = document.getElementById("catch-tray-save");
const trayLoad = document.getElementById("tray-load");
const trayStatus = document.getElementById("tray-status");

// Give every chart row an id like "t2-r14" (table 2, row 14) so it can be saved
const rowsById = {};
document.querySelectorAll(".tap-chart").forEach(function (table, t) {
  const labels = Array.from(table.querySelectorAll("thead th")).map(function (th) {
    return th.textContent;
  });
  // The metric chart starts with a "Metric Tap" column; the rest are inch charts
  const system = labels[0] === "Metric Tap" ? "metric" : "inch";
  table.querySelectorAll("tbody tr").forEach(function (row, r) {
    const id = "t" + t + "-r" + r;
    row.dataset.pinId = id;
    row.dataset.labels = JSON.stringify(labels);
    row.dataset.system = system;
    row.tabIndex = 0; // reachable with the Tab key
    row.setAttribute("aria-pressed", "false");
    rowsById[id] = row;
  });
});

let pins = loadPins();

function loadPins() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
    return saved.filter(function (id) {
      return rowsById[id];
    });
  } catch (error) {
    return [];
  }
}

function savePins() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pins));
  } catch (error) {
    // Storage can be turned off; pins then just last until the page closes
  }
}

function togglePin(id) {
  if (pins.includes(id)) {
    pins = pins.filter(function (p) {
      return p !== id;
    });
  } else {
    pins.push(id);
  }
  savePins();
  render();
}

// Build one tray card from a chart row: "Drill Size 7 | Decimal (in) .2010 | ..."
function makeCard(id) {
  const row = rowsById[id];
  const labels = JSON.parse(row.dataset.labels);
  const card = document.createElement("div");
  card.className = "tray-card " + row.dataset.system;
  card.dataset.pinId = id;
  if (row.classList.contains("sixteenth")) card.classList.add("sixteenth");
  card.appendChild(makeHandle(card));

  Array.from(row.cells).forEach(function (cell, i) {
    const value = cellText(cell);
    if (!value) return; // skip empty cells, like rows with no tap size
    const field = document.createElement("span");
    field.className = "tray-field";
    const label = document.createElement("small");
    label.textContent = labels[i];
    field.appendChild(label);
    field.appendChild(document.createTextNode(value));
    card.appendChild(field);
  });

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "tray-remove";
  remove.setAttribute("aria-label", "Unpin");
  remove.textContent = "×";
  remove.addEventListener("click", function () {
    togglePin(id);
  });
  card.appendChild(remove);
  return card;
}

// A cell's text on one line: a cell with two tap sizes reads "1/4 - 20, 28"
function cellText(cell) {
  return cell.innerText.trim().replace(/\n/g, ", ");
}

// ---------- Sorting ----------
//
// Inch rows first, smallest drill to largest (by the Decimal (in) column, so
// number, letter and fractional drills fall in true size order). Then metric
// rows, smallest tap to largest: by major diameter ("M8" in "M8 x 1.25"), and
// for the same diameter by tap drill, so a fine pitch follows the coarse one.

function sortKey(id) {
  const cells = rowCells(id);
  if (rowsById[id].dataset.system === "inch") {
    return [0, parseFloat(cells[1]), 0];
  }
  const major = parseFloat(cells[0].replace(/^M/i, ""));
  return [1, major, parseFloat(cells[1])];
}

function sortPins() {
  pins.sort(function (a, b) {
    const ka = sortKey(a);
    const kb = sortKey(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2];
  });
  savePins();
  render();
}

// ---------- Downloading a drill list ----------
//
// Pinned rows are grouped by the chart they came from (the inch charts and the
// metric chart have different columns), and each group is written as a table
// with its columns lined up, in the order of the tray.

function drillListText() {
  const groups = [];
  pins.forEach(function (id) {
    const row = rowsById[id];
    const labels = JSON.parse(row.dataset.labels);
    const key = labels.join("|");
    let group = groups.find(function (g) {
      return g.key === key;
    });
    if (!group) {
      group = { key: key, labels: labels, rows: [] };
      groups.push(group);
    }
    group.rows.push(Array.from(row.cells).map(cellText));
  });

  const lines = ["DRILL LIST", "==========", "Saved " + new Date().toLocaleString(), ""];
  groups.forEach(function (group) {
    const widths = group.labels.map(function (label, i) {
      return Math.max.apply(null, [label.length].concat(group.rows.map(function (cells) {
        return (cells[i] || "").length;
      })));
    });
    const line = function (cells) {
      return "  " + cells.map(function (cell, i) {
        return (cell || "").padEnd(widths[i]);
      }).join("   ").trimEnd();
    };
    lines.push(line(group.labels));
    lines.push("  " + widths.map(function (w) {
      return "-".repeat(w);
    }).join("   "));
    group.rows.forEach(function (cells) {
      lines.push(line(cells));
    });
    lines.push("");
  });
  lines.push("-".repeat(60));
  lines.push("From the Tap Drill Chart: https://jdcostllo.github.io/tap-drill-chart.html");
  lines.push("AI generated - verify before use.");
  lines.push("");
  return lines.join("\n");
}

function downloadDrillList() {
  const blob = new Blob([drillListText()], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  // Named after the tray, if it has a name
  link.download = trayFile.fileName(".txt", "drill-list.txt");
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () {
    URL.revokeObjectURL(link.href);
  }, 1000);
}

// ---------- Reordering the cards ----------
//
// Uses the browser's own drag and drop (the draggable attribute), which draws
// the faded "ghost" of the card under the pointer for us. A card can only be
// dragged by its six-dot handle, so the values on it can still be selected
// and copied. With the keyboard, focus a handle and use the arrow keys.

function makeHandle(card) {
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = "tray-handle";
  handle.setAttribute("aria-label", "Reorder (drag, or use arrow keys)");
  handle.textContent = "⠿";

  // Turn dragging on only while the handle is held down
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
    const from = pins.indexOf(card.dataset.pinId);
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
  event.dataTransfer.setData("text/plain", draggedCard.dataset.pinId); // needed by Firefox
  // Fade the original a moment later, so the ghost is drawn unfaded
  setTimeout(function () {
    if (draggedCard) draggedCard.classList.add("dragging");
  }, 0);
});

// While dragging over another card, move the dragged card before or after it
trayItems.addEventListener("dragover", function (event) {
  if (!draggedCard) return;
  event.preventDefault(); // allow the drop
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

// The drag is over (dropped or cancelled): save the order the cards are in now
trayItems.addEventListener("dragend", function () {
  if (!draggedCard) return;
  draggedCard = null;
  pins = Array.from(trayItems.children).map(function (card) {
    return card.dataset.pinId;
  });
  savePins();
  render();
});

// Redraw the tray and the highlighted rows to match the list of pins
function render() {
  Object.keys(rowsById).forEach(function (id) {
    const pinned = pins.includes(id);
    rowsById[id].classList.toggle("pinned", pinned);
    rowsById[id].setAttribute("aria-pressed", String(pinned));
  });

  trayItems.replaceChildren.apply(trayItems, pins.map(makeCard));
  trayCount.textContent = pins.length;
  tray.hidden = pins.length === 0;

  // Leave room at the bottom of the page so the tray never covers the chart
  document.body.style.paddingBottom = tray.hidden ? "" : tray.offsetHeight + "px";
  updateScrollArrows();
}

// Show the up arrow when cards are hidden above, and the down arrow when cards
// are hidden below (1px of slack for fractional scroll positions)
function updateScrollArrows() {
  const top = trayItems.scrollTop;
  const hiddenBelow = trayItems.scrollHeight - trayItems.clientHeight - top;
  trayUp.hidden = top <= 1;
  trayDown.hidden = hiddenBelow <= 1;
}

trayItems.addEventListener("scroll", updateScrollArrows, { passive: true });

// Each arrow scrolls 80% of the tray's height, so a bit of the last view stays
function scrollTray(direction) {
  trayItems.scrollBy({ top: direction * trayItems.clientHeight * 0.8, behavior: "smooth" });
}
trayUp.addEventListener("click", function () { scrollTray(-1); });
trayDown.addEventListener("click", function () { scrollTray(1); });

// Clicking a row, or pressing Enter or Space on it, pins or unpins it
document.querySelectorAll(".tap-chart tbody tr").forEach(function (row) {
  row.addEventListener("click", function () {
    togglePin(row.dataset.pinId);
  });
  row.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      togglePin(row.dataset.pinId);
    }
  });
});

trayToggle.addEventListener("click", function () {
  const collapsed = tray.classList.toggle("collapsed");
  trayToggle.textContent = collapsed ? "Show" : "Hide";
  trayToggle.setAttribute("aria-expanded", String(!collapsed));
  render();
});

trayClear.addEventListener("click", function () {
  const count = pins.length === 1 ? "the 1 row" : "all " + pins.length + " rows";
  if (!window.confirm("Remove " + count + " from the catch tray? This can't be undone.")) return;
  pins = [];
  savePins();
  render();
});

traySort.addEventListener("click", sortPins);

trayDownload.addEventListener("click", function () {
  if (pins.length) downloadDrillList();
});

// ---------- Tray file: save and load (see tray-file.js) ----------

function rowCells(id) {
  return Array.from(rowsById[id].cells).map(cellText);
}

// Every row by its cells, to find a saved row again even if the chart changes
const rowsByCells = {};
Object.keys(rowsById).forEach(function (id) {
  const key = JSON.stringify(rowCells(id));
  if (!rowsByCells[key]) rowsByCells[key] = id;
});

// A short message beside Load Tray File
let statusTimer = null;
function showStatus(text) {
  trayStatus.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(function () {
    trayStatus.textContent = "";
  }, 2500);
}

const trayFile = TrayFile.setup({
  format: "tap-drill-catch-tray",
  noun: "row",
  getItems: function () { return pins; },
  setItems: function (items) {
    pins = items;
    savePins();
    tray.classList.remove("collapsed");
    trayToggle.textContent = "Hide";
    trayToggle.setAttribute("aria-expanded", "true");
    render();
  },
  same: function (a, b) { return a === b; },
  clean: function (raw) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.cells)) return null;
    const cells = raw.cells.slice(0, 10).map(function (cell) { return TrayFile.text(cell, 40); });
    return rowsByCells[JSON.stringify(cells)] || null;
  },
  toFile: function (id) { return { cells: rowCells(id) }; },
  describe: function (id) {
    return rowCells(id).filter(Boolean).join(" | ");
  },
  status: showStatus,
  namesDownload: true,
  saveButton: traySave,
  loadButton: trayLoad,
});

window.addEventListener("resize", render);
render();
