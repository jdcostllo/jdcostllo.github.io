// Catch tray for the tap drill chart on resources.html
//
// Click (or press Enter on) any row in a .tap-chart table to pin it. Pinned
// rows are copied into a tray fixed to the bottom of the window, so the values
// stay in view while you scroll the long chart. Click the row again, or the x on
// its card, to unpin it. Pins are saved in this browser (localStorage), so they
// survive a page reload.

const STORAGE_KEY = "tapChartPins";

const tray = document.getElementById("catch-tray");
const trayItems = document.getElementById("catch-tray-items");
const trayCount = document.getElementById("catch-tray-count");
const trayToggle = document.getElementById("catch-tray-toggle");
const trayClear = document.getElementById("catch-tray-clear");

// Give every chart row an id like "t2-r14" (table 2, row 14) so it can be saved
const rowsById = {};
document.querySelectorAll(".tap-chart").forEach(function (table, t) {
  const labels = Array.from(table.querySelectorAll("thead th")).map(function (th) {
    return th.textContent;
  });
  table.querySelectorAll("tbody tr").forEach(function (row, r) {
    const id = "t" + t + "-r" + r;
    row.dataset.pinId = id;
    row.dataset.labels = JSON.stringify(labels);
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
  card.className = "tray-card";
  if (row.classList.contains("sixteenth")) card.classList.add("sixteenth");

  Array.from(row.cells).forEach(function (cell, i) {
    const value = cell.innerText.trim().replace(/\n/g, ", ");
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
}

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
  pins = [];
  savePins();
  render();
});

window.addEventListener("resize", render);
render();
