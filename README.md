# jdcostllo.github.io

My personal portfolio site, hand-written in HTML and CSS and served by
[GitHub Pages](https://pages.github.com) at https://jdcostllo.github.io.

## Layout

| Path | What it is |
| --- | --- |
| `index.html` | Home page |
| `about.html`, `contact.html` | About me, contact info and resume |
| `portfolio.html` | Index of the major projects below |
| `desal.html`, `automation.html`, `camera.html`, `lathe.html`, `fishfeed.html` | One page per major project |
| `other.html` | Smaller "Noteworthy Projects" |
| `resources.html` | Tech Resources: splash page linking to each tool below |
| `tap-drill-chart.html`, `.js` | Tap drill chart and its catch tray |
| `speeds-feeds.html`, `.js`, `.css` | Speeds and feeds calculator |
| `gridfinity.html`, `.js`, `.css`, `gridfinity-geometry.js` | Gridfinity bin and baseplate generator (3D preview, STL download) |
| `tray-file.js` | Save Tray and Load Tray File for every catch tray (trays themselves are kept in the browser's `localStorage`) |
| `jdcostllo.css` | Site styles, on top of [Bootstrap 5](https://getbootstrap.com/docs/5.0/) (loaded from a CDN) |
| `StaticImages/` | Compressed images used by the pages, one folder per project |
| `StaticFiles/` | Downloadable files, such as the resume PDF |
| `Logos/` | School logos used on the About page |

## Working on the site

Preview locally from the repo folder, then open http://localhost:8000:

```bash
python3 -m http.server 8000
```

Changes go live when they are pushed to `main`.

## Images

Only compressed images that a page actually uses belong in this repo.
Full-resolution originals and unused images live in Google Drive, not in git
(`StaticImages_Uncompressed/` and `UnusedImages/` are git-ignored).
