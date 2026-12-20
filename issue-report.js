/*
  "Report an issue" button on the right of the nav bar: a bug icon that opens
  a small memo. Sending it opens GitHub's new-issue page with the title and
  details filled in, so the visitor finishes it there (GitHub needs an account).
  A static site can't file the issue itself without a token.
*/
(function () {
    "use strict";

    var REPO_NEW_ISSUE = "https://github.com/jdcostllo/jdcostllo.github.io/issues/new";

    var nav = document.querySelector(".navbar > .container-fluid");
    if (!nav) return;

    var bugIcon =
        '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" ' +
        'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M9 7.5a3 3 0 0 1 6 0"/>' +
        '<path d="M8 4.5l1.5 2M16 4.5l-1.5 2"/>' +
        '<rect x="7" y="8" width="10" height="12" rx="5"/>' +
        '<path d="M12 11v8"/>' +
        '<path d="M7 12H3.5M7 16H4M17 12h3.5M17 16h3M7.5 9.5L5 8M16.5 9.5L19 8"/>' +
        "</svg>";

    var wrap = document.createElement("div");
    wrap.className = "issue-report";
    wrap.innerHTML =
        '<button type="button" class="issue-report-toggle" aria-expanded="false" ' +
        'aria-controls="issue-report-memo" title="Report an issue">' +
        bugIcon +
        '<span class="visually-hidden">Report an issue</span>' +
        "</button>" +
        '<form class="issue-report-memo" id="issue-report-memo" hidden>' +
        '<div class="issue-report-head">' +
        "<strong>Report an issue</strong>" +
        '<button type="button" class="btn-close" aria-label="Close"></button>' +
        "</div>" +
        '<p class="issue-report-page">Page: <span></span></p>' +
        '<label for="issue-report-title">Title</label>' +
        '<input id="issue-report-title" type="text" maxlength="120" required ' +
        'placeholder="Broken link, typo, layout bug..." />' +
        '<label for="issue-report-body">What happened?</label>' +
        '<textarea id="issue-report-body" rows="4" ' +
        'placeholder="What you saw, what you expected, and your browser or device if it matters"></textarea>' +
        '<button type="submit" class="issue-report-send">Continue on GitHub</button>' +
        '<p class="issue-report-note">Opens GitHub in a new tab to submit - you\'ll need a ' +
        'GitHub account. No account? <a href="contact.html">Email me</a> instead.</p>' +
        "</form>";

    // Before the hamburger so it stays visible on phones; CSS moves it to the
    // far right on wide screens
    var toggler = nav.querySelector(".navbar-toggler");
    nav.insertBefore(wrap, toggler);

    var toggle = wrap.querySelector(".issue-report-toggle");
    var memo = wrap.querySelector(".issue-report-memo");
    var title = memo.querySelector("#issue-report-title");
    var body = memo.querySelector("#issue-report-body");
    var page = location.pathname.replace(/^\//, "") || "index.html";

    memo.querySelector(".issue-report-page span").textContent = page;

    function open() {
        memo.hidden = false;
        // Next frame, so the expand transition runs from the closed state
        requestAnimationFrame(function () {
            wrap.classList.add("is-open");
        });
        toggle.setAttribute("aria-expanded", "true");
        title.focus();
    }

    function close(refocus) {
        wrap.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
        memo.hidden = true;
        if (refocus) toggle.focus();
    }

    toggle.addEventListener("click", function () {
        if (memo.hidden) open();
        else close(false);
    });

    memo.querySelector(".btn-close").addEventListener("click", function () {
        close(true);
    });

    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && !memo.hidden) close(true);
    });

    document.addEventListener("click", function (e) {
        if (!memo.hidden && !wrap.contains(e.target)) close(false);
    });

    memo.addEventListener("submit", function (e) {
        e.preventDefault();
        var details = body.value.trim();
        var text =
            "**Page:** " + location.origin + location.pathname + "\n\n" +
            (details || "_No details given._");
        var url =
            REPO_NEW_ISSUE +
            "?title=" + encodeURIComponent(title.value.trim()) +
            "&body=" + encodeURIComponent(text);
        window.open(url, "_blank", "noopener");
        memo.reset();
        close(true);
    });
})();
