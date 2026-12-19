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
// Save Tray writes the whole tray to a .txt file: a few readable # lines,
// then the designs as JSON. Load Tray File, or dropping that file anywhere on
// the page, brings the tray back. The file is only ever read as data: it is
// parsed with JSON.parse (never run), each value is checked against the
// form's own fields and limits, and anything unknown is dropped.
//
// Loaded after gridfinity-geometry.js and gridfinity.js. It reads and fills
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
  const pinStatus = document.getElementById("gf-pin-status");
  const traySave = document.getElementById("catch-tray-save");
  const loadButton = document.getElementById("gf-tray-load");
  const fileInput = document.getElementById("gf-tray-file");
  const dropZone = document.getElementById("gf-drop");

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
  // matter when it has no magnet holes, and nothing but the grid matters for
  // a baseplate
  function activeValues(design) {
    const v = design.values;
    const out = { model: v.model, gridX: v.gridX, gridY: v.gridY };
    if (v.model !== "bin") return out;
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
    Object.keys(design.values).forEach(function (name) {
      const el = form.elements[name];
      if (!el) return;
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

  function downloadSTL(design) {
    const model = build(design);
    const blob = new Blob([Gridfinity.toSTL(model.mesh)], { type: "model/stl" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = model.name + ".stl";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(link.href);
    }, 1000);
  }

  // One file at a time, a moment apart, so the browser doesn't drop any
  function downloadAll(designs) {
    designs.forEach(function (design, i) {
      setTimeout(function () {
        downloadSTL(design);
      }, i * 400);
    });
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

  // "Bin 2 × 1 × 6"
  function designTitle(design) {
    const v = design.values;
    return v.model === "baseplate"
      ? "Baseplate " + v.gridX + " \u00d7 " + v.gridY
      : "Bin " + v.gridX + " \u00d7 " + v.gridY + " \u00d7 " + v.height;
  }

  // The few values worth seeing at a glance
  function cardFields(design) {
    const v = design.values;
    if (v.model === "baseplate") {
      return [{ label: "Baseplate", value: v.gridX + " \u00d7 " + v.gridY }];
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
    card.className = "tray-card calc-tray-card";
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
    save.textContent = "\u21e9";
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

  // ---------- Tray file: save and load ----------

  const FILE_FORMAT = "gridfinity-catch-tray";
  const MAX_FILE_BYTES = 1024 * 1024;
  const MAX_DESIGNS = 200;

  function saveTrayFile() {
    const lines = [
      "# Gridfinity catch tray - https://jdcostllo.github.io/gridfinity.html",
      "# Saved " + new Date().toLocaleString(),
      "# To load it, drop this file on the generator page or use Load Tray File.",
      "#",
    ];
    pins.forEach(function (design, i) {
      lines.push("# " + (i + 1) + ". " + cardFields(design).map(function (f) {
        return f.label + " " + f.value;
      }).join(", "));
    });
    lines.push("");
    lines.push(JSON.stringify({
      format: FILE_FORMAT,
      version: 1,
      designs: pins.map(function (design) {
        return { values: design.values, saved: design.saved };
      }),
    }, null, 2));
    lines.push("");

    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "gridfinity-tray-" + new Date().toISOString().slice(0, 10) + ".txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(link.href);
    }, 1000);
  }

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
    const saved = typeof raw.saved === "string" && !isNaN(Date.parse(raw.saved))
      ? raw.saved : new Date().toISOString();
    return { values: values, saved: saved };
  }

  // Lines starting with # are notes for people; the rest is JSON
  function parseTrayFile(text) {
    const json = text.split(/\r?\n/).filter(function (line) {
      return line.trim().charAt(0) !== "#";
    }).join("\n");
    const data = JSON.parse(json);
    if (!data || data.format !== FILE_FORMAT || !Array.isArray(data.designs)) {
      throw new Error("not a tray file");
    }
    return data.designs.slice(0, MAX_DESIGNS).map(cleanDesign).filter(Boolean);
  }

  function loadTrayFile(file) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      showStatus("That file is too big to be a tray file.");
      return;
    }
    file.text().then(function (text) {
      let designs;
      try {
        designs = parseTrayFile(text);
      } catch (error) {
        showStatus("That isn't a Gridfinity tray file.");
        return;
      }
      if (!designs.length) {
        showStatus("That tray file is empty.");
        return;
      }

      // Replace the tray, or add to it; duplicates are skipped either way
      let replace = true;
      if (pins.length) {
        replace = window.confirm(
          "Replace the " + pins.length + " design" + (pins.length === 1 ? "" : "s") +
          " in the tray with the " + designs.length + " from this file?\n\n" +
          "Cancel adds them to the tray instead."
        );
      }
      const next = replace ? [] : pins.slice();
      let added = 0;
      designs.forEach(function (design) {
        if (next.some(function (pin) { return sameDesign(pin, design); })) return;
        next.push(design);
        added++;
      });
      pins = next;
      savePins();
      tray.classList.remove("collapsed");
      render();
      showStatus("Loaded " + added + " design" + (added === 1 ? "" : "s") + " from the file.");
    }, function () {
      showStatus("Couldn't read that file.");
    });
  }

  traySave.addEventListener("click", function () {
    if (pins.length) saveTrayFile();
  });

  loadButton.addEventListener("click", function () {
    fileInput.click();
  });
  fileInput.addEventListener("change", function () {
    loadTrayFile(fileInput.files[0]);
    fileInput.value = ""; // so the same file can be loaded again
  });

  // Drop a tray file anywhere on the page. Only file drags show the overlay,
  // so reordering cards in the tray is unaffected.
  function isFileDrag(event) {
    return Array.from(event.dataTransfer ? event.dataTransfer.types : []).indexOf("Files") >= 0;
  }

  let dragDepth = 0;
  window.addEventListener("dragenter", function (event) {
    if (!isFileDrag(event)) return;
    dragDepth++;
    dropZone.hidden = false;
  });
  window.addEventListener("dragleave", function (event) {
    if (!isFileDrag(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropZone.hidden = true;
  });
  window.addEventListener("dragover", function (event) {
    if (!isFileDrag(event)) return;
    event.preventDefault(); // allow the drop instead of opening the file
    event.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("drop", function (event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth = 0;
    dropZone.hidden = true;
    loadTrayFile(event.dataTransfer.files[0]);
  });

  window.addEventListener("resize", render);
  render();
})();
