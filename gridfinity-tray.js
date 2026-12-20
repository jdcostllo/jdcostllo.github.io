// Catch tray for gridfinity.html
//
// "Add to Catch Tray" pins the design on screen (every field in the form) to a
// tray fixed to the bottom of the window. It works like the tray on
// speeds-feeds.html and uses the same styles. Click a card to load its design
// back into the generator. Pins are saved in this browser (localStorage), so
// they survive a page reload. Drag a card by its six-dot handle to reorder the
// tray.
//
// Each card's arrow downloads that design as an STL, and the tray's Download
// STL(s) button downloads an STL for every pinned design.
//
// Save Tray and Load Tray File (or dropping a tray file on the page) come
// from tray-file.js; this file checks each loaded design against the form's
// own fields and limits.
//
// Loaded after gridfinity-geometry.js, gridfinity.js and tray-file.js. It reads and fills
// the form by itself, and sends the form an "input" event so gridfinity.js
// rebuilds the preview.
(function () {
  "use strict";

  const PINS_KEY = "gridfinityPins";

  const form = document.getElementById("gf-form");
  const tray = document.getElementById("catch-tray");
  const trayItems = document.getElementById("catch-tray-items");
  const trayCount = document.getElementById("catch-tray-count");
  const trayToggle = document.getElementById("catch-tray-toggle");
  const trayClear = document.getElementById("catch-tray-clear");
  const trayDownload = document.getElementById("catch-tray-download");
  const trayUp = document.getElementById("catch-tray-up");
  const trayDown = document.getElementById("catch-tray-down");
  const pinButton = document.getElementById("gf-pin");
  const unpinButton = document.getElementById("gf-unpin");
  const pinStatus = document.getElementById("gf-pin-status");
  const traySave = document.getElementById("catch-tray-save");
  const loadButton = document.getElementById("gf-tray-load");

  // ---------- Capturing a design ----------
  //
  // A design keeps every field's value, typed the same way gridfinity.js reads
  // them (checkboxes as true/false, numbers as numbers), so it can be built
  // into an STL without touching the form.

  function captureDesign() {
    const values = {};
    form.querySelectorAll("input, select").forEach(function (el) {
      if (!el.name) return;
      if (el.type === "checkbox") values[el.name] = el.checked;
      else if (el.type === "number") values[el.name] = parseFloat(el.value);
      else values[el.name] = el.value;
    });
    return { values: values, saved: new Date().toISOString() };
  }

  // Only the fields that shape this model count; a bin's magnet size doesn't
  // matter when it has no magnet holes, and a baseplate is just its grid, or
  // its drawer and where the grid sits in it
  // A split baseplate is also the bed it was split for
  function activeValues(design) {
    const v = design.values;
    if (v.model === "baseplate") {
      const out = { model: v.model, fit: v.fit === "drawer" ? "drawer" : "grid" };
      const keys = out.fit === "drawer" ? ["drawerX", "drawerY", "clearance", "alignX", "alignY"] : ["gridX", "gridY"];
      keys.forEach(function (k) { out[k] = v[k]; });
      if (v.split) {
        out.split = true;
        out.bedX = v.bedX;
        out.bedY = v.bedY;
      }
      return out;
    }
    const out = { model: v.model, gridX: v.gridX, gridY: v.gridY };
    ["height", "lip", "style", "magnets"].forEach(function (k) { out[k] = v[k]; });
    if (v.magnets === "holes") {
      ["cornersOnly", "magnetD", "magnetDepth"].forEach(function (k) { out[k] = v[k]; });
    }
    if (v.style === "standard") {
      ["wall", "divX", "divY", "scoop", "tab"].forEach(function (k) { out[k] = v[k]; });
      if (v.tab !== "none") {
        out.tabAll = v.tab === "full" ? true : v.tabAll;
        out.tabWidth = v.tabWidth;
      }
    }
    return out;
  }

  function sameDesign(a, b) {
    return JSON.stringify(activeValues(a)) === JSON.stringify(activeValues(b));
  }

  // Put a pinned design back into the generator
  function loadDesign(design) {
    // Designs pinned before drawer fitting have no fit: they were grid sized
    if (design.values.model === "baseplate" && !design.values.fit) form.elements.fit.value = "grid";
    // The bed is the printer's, not the design's: keep the one in the form,
    // unless this is a plate split to fit its own bed
    const v = design.values;
    const keepBed = !(v.model === "baseplate" && v.split);
    Object.keys(v).forEach(function (name) {
      const el = form.elements[name];
      if (!el) return;
      if (name === "showBed" || (keepBed && (name === "bedX" || name === "bedY"))) return;
      if (el.type === "checkbox") el.checked = Boolean(design.values[name]);
      else el.value = design.values[name];
    });
    form.dispatchEvent(new Event("input", { bubbles: true })); // gridfinity.js rebuilds

    // Bring the generator into view if it's been scrolled away
    const generator = document.getElementById("generator");
    const top = generator.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.5) {
      generator.scrollIntoView({ behavior: "smooth" });
    }
  }

  // ---------- STL download ----------

  function build(design) {
    const o = Object.assign({}, design.values);
    o.magnetR = o.magnetD / 2; // the form asks for the diameter
    return o.model === "baseplate" ? Gridfinity.baseplate(o) : Gridfinity.bin(o);
  }

  // One file at a time, a moment apart, so the browser doesn't drop any. A
  // split baseplate is a file per piece.
  function downloadFiles(files) {
    files.forEach(function (file, i) {
      setTimeout(function () {
        const blob = new Blob([Gridfinity.toSTL(file.mesh)], { type: "model/stl" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = file.name + ".stl";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () {
          URL.revokeObjectURL(link.href);
        }, 1000);
      }, i * 400);
    });
  }

  function downloadSTL(design) {
    downloadFiles(Gridfinity.files(build(design)));
  }

  function downloadAll(designs) {
    downloadFiles([].concat.apply([], designs.map(function (design) {
      return Gridfinity.files(build(design));
    })));
  }

  // ---------- Pins ----------

  let pins = loadPins();

  function loadPins() {
    try {
      const saved = JSON.parse(localStorage.getItem(PINS_KEY)) || [];
      return saved.filter(function (design) {
        return design && design.values &&
          (design.values.model === "bin" || design.values.model === "baseplate");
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

  function flashCard(index) {
    const card = trayItems.children[index];
    if (!card) return;
    card.scrollIntoView({ block: "nearest" });
    card.classList.remove("flash");
    void card.offsetWidth; // restart the animation
    card.classList.add("flash");
  }

  // Pulse the pin button while the design on screen isn't in the tray yet
  function updatePinButton() {
    if (!form.checkValidity()) {
      TrayFile.pinState(pinButton, "off", unpinButton);
      return;
    }
    const design = captureDesign();
    const inTray = pins.some(function (pin) { return sameDesign(pin, design); });
    TrayFile.pinState(pinButton, inTray ? "in" : "new", unpinButton);
  }
  form.addEventListener("input", updatePinButton);
  form.addEventListener("change", updatePinButton);

  // Remove from Tray: the same as the x on this design's card
  unpinButton.addEventListener("click", function () {
    const design = captureDesign();
    const index = pins.findIndex(function (pin) { return sameDesign(pin, design); });
    if (index < 0) return;
    pins.splice(index, 1);
    savePins();
    render();
    showStatus("Removed.");
    pinButton.focus(); // this button hides itself
  });

  pinButton.addEventListener("click", function () {
    if (!form.checkValidity()) {
      showStatus("Check the inputs first.");
      return;
    }
    const design = captureDesign();
    const existing = pins.findIndex(function (pin) {
      return sameDesign(pin, design);
    });
    if (existing >= 0) {
      showStatus("Already in the tray.");
      tray.classList.remove("collapsed");
      render();
      flashCard(existing);
      return;
    }
    pins.push(design);
    savePins();
    tray.classList.remove("collapsed");
    render();
    flashCard(pins.length - 1);
    showStatus("Pinned.");
  });

  // ---------- Cards ----------

  const STYLE_NAMES = { standard: "Hollow", solid: "Solid" };
  const TAB_NAMES = { none: "None", full: "Full", left: "Left", center: "Center", right: "Right" };

  // "Bin 2 × 1 × 6", "Baseplate 3 × 3", "Baseplate 175 × 150 mm"
  function designTitle(design) {
    const v = design.values;
    if (v.model === "baseplate" && v.fit === "drawer") {
      return "Baseplate " + v.drawerX + " \u00d7 " + v.drawerY + " mm";
    }
    return v.model === "baseplate"
      ? "Baseplate " + v.gridX + " \u00d7 " + v.gridY
      : "Bin " + v.gridX + " \u00d7 " + v.gridY + " \u00d7 " + v.height;
  }

  // A grid position as a signed percent: "-50%", "0%", "+20%"
  function alignText(v) {
    v = Math.round(Number(v)) || 0;
    return (v > 0 ? "+" : "") + v + "%";
  }

  // The few values worth seeing at a glance
  function cardFields(design) {
    const v = design.values;
    if (v.model === "baseplate") {
      const model = build(design);
      const fields = v.fit === "drawer" ? [
        { label: "Drawer", value: v.drawerX + " \u00d7 " + v.drawerY + " mm" },
        { label: "Grid", value: model.grid[0] + " \u00d7 " + model.grid[1] },
        { label: "Left \u2194 Right", value: alignText(v.alignX) },
        { label: "Front \u2194 Back", value: alignText(v.alignY) },
      ] : [{ label: "Baseplate", value: v.gridX + " \u00d7 " + v.gridY }];
      if (model.pieces) fields.push({ label: "Pieces", value: model.pieces.length + " for " + v.bedX + " \u00d7 " + v.bedY + " mm" });
      return fields;
    }
    const fields = [
      { label: "Bin", value: v.gridX + " \u00d7 " + v.gridY + " \u00d7 " + v.height + "u" },
      { label: "Style", value: STYLE_NAMES[v.style] || v.style },
    ];
    if (v.style === "standard") {
      fields.push({ label: "Compartments", value: v.divX + " \u00d7 " + v.divY });
      fields.push({ label: "Tab", value: TAB_NAMES[v.tab] || v.tab });
    }
    fields.push({ label: "Lip", value: v.lip ? "Yes" : "No" });
    fields.push({
      label: "Magnets",
      value: v.magnets === "holes" ? v.magnetD + " mm" : "None",
    });
    return fields;
  }

  function makeCard(design, index) {
    const card = document.createElement("div");
    // Colored by model: baseplates blue, bins amber (see gridfinity.css)
    card.className = "tray-card calc-tray-card " + design.values.model;
    card.dataset.index = index;
    card.appendChild(makeHandle(card));

    // The values are one big button: click it to load the design
    const load = document.createElement("button");
    load.type = "button";
    load.className = "tray-load";
    load.title = "Load this design into the generator";
    load.setAttribute("aria-label", "Load " + designTitle(design) + " into the generator");
    cardFields(design).forEach(function (item) {
      const field = document.createElement("span");
      field.className = "tray-field";
      const label = document.createElement("small");
      label.textContent = item.label;
      field.append(label, document.createTextNode(item.value));
      load.appendChild(field);
    });
    load.addEventListener("click", function () {
      loadDesign(design);
      showStatus("Loaded from the tray.");
    });
    card.appendChild(load);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "tray-remove";
    remove.setAttribute("aria-label", "Unpin");
    remove.title = "Unpin";
    remove.textContent = "\u00d7";
    remove.addEventListener("click", function () {
      pins.splice(index, 1);
      savePins();
      render();
    });
    card.appendChild(remove);

    const save = document.createElement("button");
    save.type = "button";
    save.className = "tray-save";
    save.setAttribute("aria-label", "Download " + designTitle(design) + " as an STL");
    save.title = "Download STL";
    save.innerHTML = '<svg class="tray-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M8 1.5v10M4 7.5l4 4 4-4M2.5 14.5h11"/></svg>';
    save.addEventListener("click", function () {
      downloadSTL(design);
    });
    card.appendChild(save);
    return card;
  }

  // ---------- Reordering the cards ----------
  //
  // The same as the speeds and feeds tray: drag a card by its six-dot handle,
  // or focus the handle and use the arrow keys.

  function makeHandle(card) {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "tray-handle";
    handle.setAttribute("aria-label", "Reorder (drag, or use arrow keys)");
    handle.textContent = "\u283f";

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
    const count = pins.length === 1 ? "the 1 design" : "all " + pins.length + " designs";
    if (!window.confirm("Remove " + count + " from the catch tray? This can't be undone.")) return;
    pins = [];
    savePins();
    render();
  });

  trayDownload.addEventListener("click", function () {
    if (pins.length) downloadAll(pins);
  });

  // ---------- Tray file: save and load (see tray-file.js) ----------

  // Rebuild one design from untrusted values: only the form's own fields,
  // only allowed choices, numbers kept inside each field's min and max. A
  // missing or bad value falls back to the field's default.
  function cleanDesign(raw) {
    if (!raw || typeof raw !== "object" || !raw.values || typeof raw.values !== "object") return null;
    const values = {};
    form.querySelectorAll("input, select").forEach(function (el) {
      if (!el.name) return;
      const v = raw.values[el.name];
      if (el.type === "checkbox") {
        values[el.name] = typeof v === "boolean" ? v : el.defaultChecked;
      } else if (el.type === "number") {
        const def = parseFloat(el.defaultValue);
        let n = typeof v === "number" && isFinite(v) ? v : def;
        if (el.min !== "") n = Math.max(parseFloat(el.min), n);
        if (el.max !== "") n = Math.min(parseFloat(el.max), n);
        values[el.name] = n;
      } else if (el.tagName === "SELECT") {
        const options = Array.from(el.options);
        const ok = options.some(function (o) { return o.value === v; });
        const def = options.find(function (o) { return o.defaultSelected; }) || options[0];
        values[el.name] = ok ? v : def.value;
      }
    });
    return { values: values, saved: TrayFile.date(raw.saved) };
  }

  TrayFile.setup({
    format: "gridfinity-catch-tray",
    noun: "design",
    getItems: function () { return pins; },
    setItems: function (items) {
      pins = items;
      savePins();
      tray.classList.remove("collapsed");
      render();
    },
    same: sameDesign,
    clean: cleanDesign,
    toFile: function (design) { return { values: design.values, saved: design.saved }; },
    describe: function (design) {
      return cardFields(design).map(function (f) { return f.label + " " + f.value; }).join(", ");
    },
    status: showStatus,
    saveButton: traySave,
    loadButton: loadButton,
  });

  window.addEventListener("resize", render);
  render();
})();
