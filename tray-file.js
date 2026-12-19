// Save Tray and Load Tray File, shared by every page with a catch tray
// (gridfinity.html, speeds-feeds.html and tap-drill-chart.html).
//
// Save Tray writes the whole tray to a .txt file: a few readable # lines, then
// the tray as JSON. The JSON's "format" says which page the tray belongs to.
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
    return { format: data.format, items: data[page.items] };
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

  function setup(options) {
    const page = PAGES[options.format];
    const noun = options.noun;

    // The hidden file picker behind Load Tray File
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".txt,text/plain";
    fileInput.hidden = true;
    document.body.appendChild(fileInput);

    // ---------- Save ----------

    function save() {
      const items = options.getItems();
      if (!items.length) return;
      const lines = [
        "# " + page.title + " catch tray - " + SITE + page.url,
        "# Saved " + new Date().toLocaleString(),
        "# To load it, drop this file on that page or use Load Tray File.",
        "#",
      ];
      items.forEach(function (item, i) {
        lines.push("# " + (i + 1) + ". " + options.describe(item).replace(/[\r\n]+/g, " "));
      });
      lines.push("");
      const data = { format: options.format, version: 1 };
      data[page.items] = items.map(options.toFile);
      lines.push(JSON.stringify(data, null, 2));
      lines.push("");

      const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = page.url.replace(/\.html$/, "") + "-tray-" + new Date().toISOString().slice(0, 10) + ".txt";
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

    options.saveButton.addEventListener("click", save);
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
      item.textContent = action.textContent;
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

  window.TrayFile = { setup: setup, text: text, date: date };
})();
