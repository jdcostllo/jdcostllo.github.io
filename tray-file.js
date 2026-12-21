// Save Tray and Load Tray File, shared by every page with a catch tray
// (gridfinity.html, speeds-feeds.html and tap-drill-chart.html).
//
// Save Tray writes the whole tray to a .tray file (plain text inside, so any
// text editor opens it): a few readable # lines, then the tray as JSON. The
// JSON's "format" says which page the tray belongs to, and "name" is the
// tray's name if it was given one. Older .txt tray files still load.
//
// The pencil next to the tray's title (Rename Tray in the "..." menu on a
// phone) names the tray. The name is kept in this browser, shown in the
// header, and used as the saved file's name; with no name the file is called
// something like "gridfinity-tray-2026-12-19.tray".
// Load Tray File, or dropping that file anywhere on the page, brings the tray
// back. The file is only ever read as data: it is parsed with JSON.parse
// (never run), and each page checks every item against its own fields and
// limits and drops anything unknown.
//
// A tray file from another page opens a popup that offers to go to that page.
// The tray on this page is already saved in this browser (localStorage), so it
// is still here on the way back. The file's text rides along to the other page
// in sessionStorage (this tab only) and is loaded there.
//
// Each page's tray script calls TrayFile.setup() with its own format and a few
// functions; see the options below.
(function () {
  "use strict";

  // Every page with a catch tray, by the format name in its tray files
  const PAGES = {
    "gridfinity-catch-tray": { title: "Gridfinity Generator", url: "gridfinity.html", items: "designs" },
    "speeds-feeds-catch-tray": { title: "Speeds & Feeds Calculator", url: "speeds-feeds.html", items: "cuts" },
    "tap-drill-catch-tray": { title: "Tap Drill Chart", url: "tap-drill-chart.html", items: "rows" },
  };

  const SITE = "https://jdcostllo.github.io/";
  const HANDOFF_KEY = "catchTrayHandoff";
  const HANDOFF_MAX_AGE = 10 * 60 * 1000; // a handoff older than 10 minutes is stale
  const MAX_FILE_BYTES = 1024 * 1024;
  const MAX_ITEMS = 200;
  const MAX_NAME = 60;
  const NAME_KEY_PREFIX = "catchTrayName:"; // + the page's format

  // ---------- Popup ----------
  //
  // A modal <dialog> with a title, a few paragraphs, an optional extra element
  // (like the "Will I lose my work?" note) and a row of buttons. Resolves with
  // the clicked button's value, or null if it was closed with Escape.

  function ask(title, paragraphs, buttons, extra) {
    return new Promise(function (resolve) {
      const dialog = document.createElement("dialog");
      dialog.className = "tray-dialog";
      dialog.setAttribute("aria-labelledby", "tray-dialog-title");

      const heading = document.createElement("h2");
      heading.id = "tray-dialog-title";
      heading.textContent = title;
      dialog.appendChild(heading);

      paragraphs.forEach(function (text) {
        const p = document.createElement("p");
        p.textContent = text;
        dialog.appendChild(p);
      });
      if (extra) dialog.appendChild(extra);

      const row = document.createElement("div");
      row.className = "tray-dialog-buttons";
      let answer = null;
      buttons.forEach(function (b) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = b.primary ? "tray-dialog-primary" : "";
        button.textContent = b.label;
        button.addEventListener("click", function () {
          answer = b.value;
          dialog.close();
        });
        row.appendChild(button);
      });
      dialog.appendChild(row);

      dialog.addEventListener("close", function () {
        dialog.remove();
        resolve(answer);
      });
      document.body.appendChild(dialog);
      dialog.showModal();
      const primary = row.querySelector(".tray-dialog-primary");
      if (primary) primary.focus();
    });
  }

  function storageWorks(storage) {
    try {
      const key = "__trayTest";
      storage.setItem(key, "1");
      storage.removeItem(key);
      return true;
    } catch (error) {
      return false;
    }
  }

  // A collapsible note on how long a tray is kept in the browser
  function lifetimeNote() {
    const details = document.createElement("details");
    details.className = "tray-dialog-note";
    const summary = document.createElement("summary");
    summary.textContent = "Will I lose my work?";
    details.appendChild(summary);

    const intro = document.createElement("p");
    intro.textContent = "Your catch trays are kept only in this browser on this device, " +
      "not on a server, and not forever. They are deleted:";
    details.appendChild(intro);

    const list = document.createElement("ul");
    [
      "In Safari (Mac, iPhone, iPad): after 7 days of using Safari without visiting this " +
        "site. Each visit starts the 7 days over.",
      "In Chrome, Edge and Firefox: when you clear your browsing data for this site, or if " +
        "the browser runs short of disk space.",
      "In a private or incognito window: as soon as the window closes.",
    ].forEach(function (text) {
      const li = document.createElement("li");
      li.textContent = text;
      list.appendChild(li);
    });
    details.appendChild(list);

    const tip = document.createElement("p");
    tip.textContent = "To keep a tray for good, or to move it to another browser or device, " +
      "use Save Tray. The file it saves never expires.";
    details.appendChild(tip);
    return details;
  }

  function plural(n, word) {
    return n + " " + word + (n === 1 ? "" : "s");
  }

  // ---------- Reading a tray file ----------

  // Lines starting with # are notes for people; the rest is JSON. Returns
  // { format, items } or throws if it isn't a tray file from this site.
  function parse(text) {
    const json = text.split(/\r?\n/).filter(function (line) {
      return line.trim().charAt(0) !== "#";
    }).join("\n");
    const data = JSON.parse(json);
    const page = data && typeof data.format === "string" && Object.prototype.hasOwnProperty.call(PAGES, data.format)
      ? PAGES[data.format] : null;
    if (!page || !Array.isArray(data[page.items])) throw new Error("not a tray file");
    return { format: data.format, items: data[page.items], name: cleanName(data.name) };
  }

  // ---------- Tray names ----------

  // A name as typed or read from a file: one line, trimmed, not too long
  function cleanName(value) {
    return typeof value === "string"
      ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME)
      : "";
  }

  // The name as a file name: no characters any OS refuses, no leading dots
  function fileSafe(name) {
    return name.replace(/[\\/:*?"<>|]+/g, "-").replace(/^[.\s-]+|[.\s]+$/g, "");
  }

  // ---------- One page's tray ----------
  //
  // options:
  //   format       this page's key in PAGES
  //   noun         what one item is called: "design", "cut", "row"
  //   getItems()   the items in the tray now
  //   setItems(a)  replace the tray with these items (save and redraw)
  //   same(a, b)   true if two items are the same, so duplicates are skipped
  //   clean(raw)   rebuild one item from untrusted data, or return null
  //   toFile(item) the item as it is written to the file (plain JSON data)
  //   describe(item) one line about the item for the file's # notes
  //   status(text) show a short message on the page
  //   saveButton, loadButton  the Save Tray and Load Tray File buttons
  //   namesDownload  true if the tray's Download button also uses the tray name
  //
  // Returns { fileName(ext, fallback) }: the tray's name made file-safe, plus
  // ext, for the page's own Download button; fallback when the tray has no name.

  function setup(options) {
    const page = PAGES[options.format];
    const noun = options.noun;

    // The hidden file picker behind Load Tray File
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".tray,.txt,text/plain";
    fileInput.hidden = true;
    document.body.appendChild(fileInput);

    // ---------- Name ----------

    const nameKey = NAME_KEY_PREFIX + options.format;
    let trayName = "";
    try {
      trayName = cleanName(window.localStorage.getItem(nameKey));
    } catch (error) {
      // storage blocked: the name lasts until the page closes
    }
    const nameUI = nameControls();

    function defaultFileStem() {
      return page.url.replace(/\.html$/, "") + "-tray-" + new Date().toISOString().slice(0, 10);
    }

    function setName(name) {
      trayName = cleanName(name);
      try {
        if (trayName) window.localStorage.setItem(nameKey, trayName);
        else window.localStorage.removeItem(nameKey);
      } catch (error) {
        // as above
      }
      if (nameUI) nameUI.show(trayName);
    }

    function rename() {
      const field = document.createElement("input");
      field.type = "text";
      field.className = "tray-dialog-input";
      field.maxLength = MAX_NAME;
      field.value = trayName;
      field.placeholder = defaultFileStem();
      field.setAttribute("aria-label", "Tray name");
      field.addEventListener("keydown", function (event) {
        if (event.key !== "Enter") return;
        event.preventDefault();
        field.closest("dialog").querySelector(".tray-dialog-primary").click();
      });

      const buttons = [{ label: "Cancel", value: null }];
      if (trayName) buttons.push({ label: "Use Default", value: "default" });
      buttons.push({ label: "Save Name", value: "save", primary: true });

      ask("Name this tray", [
        (options.namesDownload
          ? "Save Tray and Download use this name for the files they save."
          : "Save Tray uses this name for the file it saves.") +
          " Leave it blank for the default name.",
      ], buttons, field).then(function (answer) {
        if (answer === "default") setName("");
        else if (answer === "save") setName(field.value);
      });
      field.focus();
      field.select();
    }

    // ---------- Save ----------

    function save() {
      const items = options.getItems();
      if (!items.length) return;
      const lines = [
        "# " + page.title + " catch tray - " + SITE + page.url,
      ];
      if (trayName) lines.push("# Tray name: " + trayName);
      lines.push(
        "# Saved " + new Date().toLocaleString(),
        "# To load it, drop this file on that page or use Load Tray File.",
        "#",
      );
      items.forEach(function (item, i) {
        lines.push("# " + (i + 1) + ". " + options.describe(item).replace(/[\r\n]+/g, " "));
      });
      lines.push("");
      const data = { format: options.format, version: 1 };
      if (trayName) data.name = trayName;
      data[page.items] = items.map(options.toFile);
      lines.push(JSON.stringify(data, null, 2));
      lines.push("");

      // Not text/plain: some browsers (Safari) would tack ".txt" onto the name
      const blob = new Blob([lines.join("\n")], { type: "application/octet-stream" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = (fileSafe(trayName) || defaultFileStem()) + ".tray";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () {
        URL.revokeObjectURL(link.href);
      }, 1000);
    }

    // ---------- Load ----------

    function loadText(text) {
      let file;
      try {
        file = parse(text);
      } catch (error) {
        options.status("That isn't a catch tray file.");
        return;
      }
      if (file.format !== options.format) {
        offerOtherPage(file.format, text);
        return;
      }

      const incoming = file.items.slice(0, MAX_ITEMS).map(options.clean).filter(Boolean);
      if (!incoming.length) {
        options.status("That tray file is empty.");
        return;
      }

      const current = options.getItems();
      const choice = current.length
        ? ask("Load " + plural(incoming.length, noun) + "?", [
          "The catch tray already has " + plural(current.length, noun) + ". " +
          "Replace them with the ones in this file, or add these to the tray? " +
          "Duplicates are skipped either way.",
        ], [
          { label: "Cancel", value: null },
          { label: "Add to Tray", value: "add" },
          { label: "Replace", value: "replace", primary: true },
        ])
        : Promise.resolve("replace");

      choice.then(function (how) {
        if (!how) return;
        const next = how === "replace" ? [] : current.slice();
        let added = 0;
        incoming.forEach(function (item) {
          if (next.some(function (have) { return options.same(have, item); })) return;
          next.push(item);
          added++;
        });
        options.setItems(next);
        // A replaced tray takes the file's name; added items keep this tray's
        if (how === "replace") setName(file.name);
        options.status(added
          ? "Loaded " + plural(added, noun) + " from the file."
          : "Everything in that file is already in the tray.");
      });
    }

    function offerOtherPage(format, text) {
      const other = PAGES[format];
      const count = options.getItems().length;
      const paragraphs = [
        "This tray file is from the " + other.title + ", not the " + page.title + ". " +
        "Go to the " + other.title + " and load it there?",
      ];
      if (count && storageWorks(window.localStorage)) {
        paragraphs.push(
          "The " + plural(count, noun) + " in the catch tray on this page " +
          (count === 1 ? "is" : "are") + " saved in this browser and will still be here " +
          "when you come back."
        );
      } else if (count) {
        paragraphs.push(
          "This browser isn't letting the page save anything, so the " + plural(count, noun) +
          " in the catch tray on this page will be lost. Use Save Tray first to keep them."
        );
      }

      const buttons = [{ label: "Stay Here", value: null }];
      if (count) buttons.push({ label: "Save This Tray, Then Go", value: "save" });
      buttons.push({ label: "Go to " + other.title, value: "go", primary: true });

      ask("Tray file for another page", paragraphs, buttons, lifetimeNote()).then(function (answer) {
        if (answer !== "go" && answer !== "save") return;
        if (answer === "save") save();
        try {
          window.sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({
            format: format,
            text: text,
            time: Date.now(),
          }));
        } catch (error) {
          window.alert("Couldn't carry the file over. Load it again on the " + other.title + ".");
        }
        // Give the browser a moment to start the download before leaving
        setTimeout(function () {
          window.location.href = other.url;
        }, answer === "save" ? 600 : 0);
      });
    }

    function loadFile(file) {
      if (!file) return;
      if (file.size > MAX_FILE_BYTES) {
        options.status("That file is too big to be a tray file.");
        return;
      }
      file.text().then(loadText, function () {
        options.status("Couldn't read that file.");
      });
    }

    // A tray file handed over from another page's Load Tray File
    function takeHandoff() {
      let handoff;
      try {
        handoff = JSON.parse(window.sessionStorage.getItem(HANDOFF_KEY));
      } catch (error) {
        return;
      }
      if (!handoff || typeof handoff !== "object") return;
      const fresh = typeof handoff.time === "number" && Date.now() - handoff.time < HANDOFF_MAX_AGE;
      if (fresh && handoff.format !== options.format) return; // meant for another page
      window.sessionStorage.removeItem(HANDOFF_KEY);
      if (fresh && typeof handoff.text === "string" && handoff.text.length <= MAX_FILE_BYTES) {
        loadText(handoff.text);
      }
    }

    // ---------- Wiring ----------

    // The pencil and the tray's name in the header. Returns { show(name) },
    // or null on a page without a catch tray header.
    function nameControls() {
      const header = document.querySelector("#catch-tray .catch-tray-header");
      const title = header && header.querySelector(".catch-tray-title");
      if (!title) return null;

      // "Catch Tray (2)" becomes "Catch Tray - Shop Drawer (2)": the name
      // goes in after the "Tray" text, before the count
      const label = document.createElement("span");
      label.className = "catch-tray-name";
      const trayText = Array.from(title.childNodes).find(function (node) {
        return node.nodeType === Node.TEXT_NODE && /^\s*Tray\b/.test(node.data);
      });
      if (trayText) {
        const rest = trayText.data.replace(/^\s*Tray/, "");
        trayText.data = "Tray";
        title.insertBefore(document.createTextNode(rest), trayText.nextSibling);
        title.insertBefore(label, trayText.nextSibling);
      }

      // A header button, so on a phone it moves into the "..." menu, where it
      // reads "Rename Tray"
      const pencil = document.createElement("button");
      pencil.type = "button";
      pencil.className = "tray-rename";
      pencil.dataset.menuLabel = "Rename Tray";
      pencil.setAttribute("aria-label", "Rename tray");
      pencil.title = options.namesDownload
        ? "Name this tray (used as the Save Tray and Download file names)"
        : "Name this tray (used as the Save Tray file name)";
      pencil.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
        '<path fill="currentColor" d="M11.7 1.3a1 1 0 0 1 1.4 0l1.6 1.6a1 1 0 0 1 0 1.4L5.5 13.5 ' +
        '1.7 14.3l.8-3.8zM3.4 11.2l-.4 1.8 1.8-.4L12.2 5.2l-1.4-1.4z"/></svg>';
      pencil.addEventListener("click", rename);
      header.insertBefore(pencil, title.nextSibling);

      function show(name) {
        label.textContent = name ? " - " + name : "";
        label.title = name;
      }
      show(trayName);
      return { show: show };
    }

    options.saveButton.addEventListener("click", save);
    // A cleared tray starts over with the default name
    const clearButton = document.getElementById("catch-tray-clear");
    if (clearButton) {
      clearButton.addEventListener("click", function () {
        setTimeout(function () {
          if (!options.getItems().length) setName("");
        }, 0);
      });
    }
    options.loadButton.addEventListener("click", function () {
      fileInput.click();
    });
    fileInput.addEventListener("change", function () {
      loadFile(fileInput.files[0]);
      fileInput.value = ""; // so the same file can be loaded again
    });

    // Drop a tray file anywhere on the page. Only file drags show the overlay,
    // so reordering cards in the tray is unaffected.
    const dropZone = document.createElement("div");
    dropZone.className = "tray-drop";
    dropZone.textContent = "Drop a tray file to load it";
    dropZone.hidden = true;
    document.body.appendChild(dropZone);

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
      loadFile(event.dataTransfer.files[0]);
    });

    phoneMenu();
    takeHandoff();

    return {
      fileName: function (ext, fallback) {
        const stem = fileSafe(trayName);
        return stem ? stem + ext : fallback;
      },
    };
  }

  // ---------- Phone menu ----------
  //
  // On a phone the tray header only has room for its title, Hide and a "..."
  // button. The other header buttons (Download, Save Tray, Clear) move into a
  // small menu that opens upward from "...". Each menu item just clicks the
  // real button, so the pages need no changes. The CSS decides which shows.

  function phoneMenu() {
    const header = document.querySelector("#catch-tray .catch-tray-header");
    if (!header) return;
    const actions = Array.from(header.querySelectorAll(":scope > button")).filter(function (b) {
      return b.id !== "catch-tray-toggle";
    });
    if (!actions.length) return;

    const wrap = document.createElement("div");
    wrap.className = "tray-more";
    const more = document.createElement("button");
    more.type = "button";
    more.className = "tray-more-button";
    more.setAttribute("aria-label", "More tray actions");
    more.setAttribute("aria-haspopup", "true");
    more.setAttribute("aria-expanded", "false");
    more.textContent = "\u22ef";
    const menu = document.createElement("div");
    menu.className = "tray-menu";
    menu.hidden = true;

    function close() {
      menu.hidden = true;
      more.setAttribute("aria-expanded", "false");
    }

    actions.forEach(function (action) {
      const item = document.createElement("button");
      item.type = "button";
      // Copy the button's icon along with its words, unless it names its own menu label
      if (action.dataset.menuLabel) {
        item.textContent = action.dataset.menuLabel;
      } else {
        action.childNodes.forEach(function (node) {
          item.appendChild(node.cloneNode(true));
        });
      }
      item.addEventListener("click", function () {
        close();
        action.click();
      });
      menu.appendChild(item);
    });

    more.addEventListener("click", function () {
      const open = menu.hidden;
      menu.hidden = !open;
      more.setAttribute("aria-expanded", String(open));
      if (open) menu.firstChild.focus();
    });
    document.addEventListener("click", function (event) {
      if (!wrap.contains(event.target)) close();
    });
    wrap.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !menu.hidden) {
        close();
        more.focus();
      }
    });

    wrap.append(more, menu);
    header.insertBefore(wrap, document.getElementById("catch-tray-toggle"));
  }

  // Small helpers the pages use to clean untrusted values
  function text(value, max) {
    return typeof value === "string" ? value.slice(0, max || 200) : "";
  }

  function date(value) {
    return typeof value === "string" && !isNaN(Date.parse(value)) ? value : new Date().toISOString();
  }

  // The "Add to Catch Tray" button on gridfinity.html and speeds-feeds.html
  // shows whether the design or cut on screen is in the tray yet: "new" pulses
  // gently to invite a pin, "in" reads "Already in Tray" with a check, and
  // "off" (the inputs aren't valid yet) is the plain button. The page's
  // Remove from Tray button shows only while it's "in".
  function pinState(button, state, removeButton) {
    if (removeButton) removeButton.hidden = state !== "in";
    button.classList.toggle("pin-new", state === "new");
    button.classList.toggle("pin-in", state === "in");
    const label = button.lastChild;
    if (label && label.nodeType === Node.TEXT_NODE) {
      label.textContent = state === "in" ? "Already in Tray" : "Add to Catch Tray";
    }
  }

  // Dragging a tray card by its six-dot handle: move the dragged card to the
  // spot under the pointer. The cards wrap into rows, so the spot is found in
  // reading order: the dragged card goes before the first card that the
  // pointer hasn't passed yet. A card is passed once the pointer is below its
  // row, right of it, or in its row and past its middle: its left/right
  // middle when the row holds several cards, its top/bottom middle when the
  // card has the row to itself (the speeds & feeds cards are a full row wide,
  // and the handle is at the left, so left/right would never pass them). Past
  // every card, even in the tray's empty space, it goes to the end. This looks
  // at the whole tray, not just the card under the pointer, so every spot is
  // reachable, the last one included.
  function dragCard(container, dragged, x, y) {
    const cards = Array.from(container.children).filter(function (card) {
      return card !== dragged;
    });
    const boxes = cards.map(function (card) { return card.getBoundingClientRect(); });
    let before = null;
    for (let i = 0; i < cards.length; i++) {
      const box = boxes[i];
      const alone = boxes.every(function (other, j) {
        return j === i || other.bottom <= box.top || other.top >= box.bottom;
      });
      const notPassed = y < box.top || (y <= box.bottom && x <= box.right && (alone
        ? y < box.top + box.height / 2
        : x < box.left + box.width / 2));
      if (notPassed) {
        before = cards[i];
        break;
      }
    }
    if (dragged.nextSibling !== before) container.insertBefore(dragged, before);
  }

  // While a card is dragged, scroll the tray when the pointer nears its top or
  // bottom edge. The browser's own edge scrolling only reacts in a sliver a
  // few pixels tall, and the bottom one sits on the edge of the window, where
  // the Mac Dock pops up. These zones are invisible (the tray looks the same)
  // but much easier to hit: the top and bottom 3/16 of the tray (30-52px),
  // plus everything beyond each edge - anywhere above the tray scrolls up, and
  // anywhere below it scrolls down, even after the pointer leaves the window
  // (into the Dock, say), since the scrolling keeps going from the last spot
  // the pointer was seen. The closer to the edge (or past it), the faster.
  // While it scrolls, the dragged card follows to the card at that edge.
  // Call it on dragstart; it returns the function to call on dragend.
  function dragScroll(container, dragged) {
    let x = null;
    let y = null;
    let frame = 0;
    let last = 0;
    let carry = 0; // the fraction of a pixel left over from the last frame

    function onDragOver(event) {
      // Firefox can report 0, 0 for drags outside the page; keep the last spot
      if (event.clientX === 0 && event.clientY === 0) return;
      x = event.clientX;
      y = event.clientY;
    }

    function step(now) {
      frame = requestAnimationFrame(step);
      const seconds = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (y === null) return;
      const box = container.getBoundingClientRect();
      const zone = Math.min(52, Math.max(30, box.height * 3 / 16));
      let depth = 0; // -1 (all the way up) to 1 (all the way down)
      if (y < box.top + zone) depth = -Math.min(1, (box.top + zone - y) / zone);
      else if (y > box.bottom - zone) depth = Math.min(1, (y - (box.bottom - zone)) / zone);
      if (!depth) {
        carry = 0;
        return;
      }
      // From 150 px/s at the zone's inner edge up to 900 px/s at (or past)
      // the tray's edge, the same on any screen's frame rate
      const speed = Math.sign(depth) * (150 + 750 * Math.abs(depth));
      carry += speed * seconds;
      const pixels = Math.trunc(carry);
      if (!pixels) return;
      carry -= pixels;
      const before = container.scrollTop;
      container.scrollTop += pixels;
      if (container.scrollTop === before) return; // already at the end
      // Keep the dragged card under the pointer's edge of the tray
      const edgeY = Math.min(Math.max(y, box.top + 1), box.bottom - 1);
      const edgeX = Math.min(Math.max(x, box.left + 1), box.right - 1);
      dragCard(container, dragged, edgeX, edgeY);
    }

    window.addEventListener("dragover", onDragOver);
    frame = requestAnimationFrame(step);
    return function stop() {
      window.removeEventListener("dragover", onDragOver);
      cancelAnimationFrame(frame);
    };
  }

  window.TrayFile = {
    setup: setup, text: text, date: date, pinState: pinState,
    dragCard: dragCard, dragScroll: dragScroll,
  };
})();
