/* Gridfinity generator page (gridfinity.html): reads the form, rebuilds the
 * model with gridfinity-geometry.js, shows it in a small WebGL viewer, and
 * saves it as an STL. Plain JavaScript and raw WebGL, no libraries. */
(function () {
    "use strict";

    const form = document.getElementById("gf-form");
    const canvas = document.getElementById("gf-canvas");
    const sizeOut = document.getElementById("gf-size");
    const download = document.getElementById("gf-download");
    const fitOut = document.getElementById("gf-fit");
    const bedOut = document.getElementById("gf-bed-fit");

    // The print bed belongs to the printer, not the design, so this browser
    // remembers it from visit to visit
    const BED_KEY = "gridfinity-bed";
    const BED_FIELDS = ["showBed", "bedX", "bedY"];
    try {
        const saved = JSON.parse(localStorage.getItem(BED_KEY)) || {};
        BED_FIELDS.forEach(function (k) {
            const el = form.elements[k];
            if (!(k in saved)) return;
            if (el.type === "checkbox") el.checked = Boolean(saved[k]);
            else if (isFinite(saved[k])) el.value = saved[k];
        });
    } catch (err) { /* nothing saved, or storage is off */ }

    function saveBed(o) {
        try {
            const out = {};
            BED_FIELDS.forEach((k) => { out[k] = o[k]; });
            localStorage.setItem(BED_KEY, JSON.stringify(out));
        } catch (err) { /* storage is off: the bed resets next visit */ }
    }

    // ---------- Reading the form ----------

    function readForm() {
        const o = {};
        form.querySelectorAll("input, select").forEach(function (el) {
            if (!el.name) return;
            if (el.type === "checkbox") o[el.name] = el.checked;
            else if (el.type === "number") o[el.name] = parseFloat(el.value);
            else o[el.name] = el.value;
        });
        return o;
    }

    // Show only the fields that apply to the chosen model and options
    function updateVisibility(o) {
        const matches = (rules) => rules.split(" ").every(function (rule) {
            const m = rule.split("=");
            return String(o[m[0]]) === m[1];
        });
        form.querySelectorAll("[data-show]").forEach(function (el) { el.hidden = !matches(el.dataset.show); });
        form.querySelectorAll("[data-hide]").forEach(function (el) { el.hidden = matches(el.dataset.hide); });
    }

    // What the drawer fit came to: the grid, where it sits, and the padding
    // on each side
    function describeFit(m, o) {
        const p = m.pad, f = (v) => v.toFixed(1);
        const pct = (v) => { v = Math.round(v) || 0; return (v > 0 ? "+" : "") + v + "%"; };
        return m.grid[0] + " \u00d7 " + m.grid[1] + " grid at " + pct(o.alignX) + " left to right, " +
            pct(o.alignY) + " front to back. Padding: left " + f(p.left) + ", right " + f(p.right) +
            ", front " + f(p.front) + ", back " + f(p.back) + " mm.";
    }

    // How the model sits on the bed: whole, turned 90 degrees, too big, or
    // (split) how many pieces it took
    function describeBed(m, o) {
        const f = (v) => Math.round(v * 10) / 10;
        const bed = f(o.bedX) + " \u00d7 " + f(o.bedY) + " mm bed";
        if (m.split) {
            const n = m.pieces.length;
            const big = m.pieces.reduce((a, p) => (p.size[0] * p.size[1] > a.size[0] * a.size[1] ? p : a));
            const what = n === 1 ? "Fits the " + bed + " in one piece." :
                "Split into " + n + " pieces (" + m.split.cols + " \u00d7 " + m.split.rows + "), the largest " +
                f(big.size[0]) + " \u00d7 " + f(big.size[1]) + " mm.";
            return m.split.fits ? what : what + " Some pieces are still bigger than the " + bed +
                ": one grid unit with its padding won't fit.";
        }
        const s = m.size;
        if (s[0] <= o.bedX && s[1] <= o.bedY) return "Fits the " + bed + ".";
        if (s[1] <= o.bedX && s[0] <= o.bedY) return "Fits the " + bed + " turned 90\u00b0.";
        return "Too big for the " + bed + (o.model === "baseplate" ? " - turn on Split to Fit Bed." : ".");
    }

    // Where the bed goes: under the whole model, or under a split plate's
    // largest piece
    function bedFor(m, o) {
        if (!o.showBed || !(o.bedX > 0 && o.bedY > 0)) return null;
        let at = [0, 0];
        if (m.pieces) {
            at = m.pieces.reduce((a, p) => (p.size[0] * p.size[1] > a.size[0] * a.size[1] ? p : a)).at;
        }
        return { w: o.bedX, d: o.bedY, at: at };
    }

    let current = null;

    // Sliders follow the number boxes they belong to
    function syncSliders() {
        form.querySelectorAll("input[type=range][data-for]").forEach(function (r) {
            const v = parseFloat(form.elements[r.dataset.for].value);
            r.value = isFinite(v) ? v : 0;
        });
    }

    function rebuild() {
        syncSliders();
        const o = readForm();
        updateVisibility(o);
        saveBed(o);
        o.magnetR = o.magnetD / 2; // the form asks for the diameter
        if (o.model !== "baseplate") o.split = false;
        current = o.model === "baseplate" ? Gridfinity.baseplate(o) : Gridfinity.bin(o);
        // A split plate's size is still the whole plate's (its pieces are spread out)
        const s = current.plateSize || current.size;
        sizeOut.textContent = s.map((v) => v.toFixed(1)).join(" \u00d7 ") + " mm";
        if (current.pad) fitOut.textContent = describeFit(current, o);
        bedOut.textContent = o.showBed || o.split ? describeBed(current, o) : "";
        const n = Gridfinity.files(current).length;
        download.textContent = n > 1 ? "Download " + n + " STLs" : "Download STL";
        viewer.setMesh(current.mesh, current.size, current.gridOrigin, bedFor(current, o));
    }

    let pending = 0;
    form.addEventListener("input", function (e) {
        // A slider moves its number box (which is what gets read and saved)
        if (e.target.type === "range" && e.target.dataset.for) form.elements[e.target.dataset.for].value = e.target.value;
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(rebuild);
    });
    form.addEventListener("submit", (e) => e.preventDefault());

    download.addEventListener("click", function () {
        if (!current) return;
        // One file at a time, a moment apart, so the browser doesn't drop any
        Gridfinity.files(current).forEach(function (file, i) {
            setTimeout(function () {
                const blob = new Blob([Gridfinity.toSTL(file.mesh)], { type: "model/stl" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = file.name + ".stl";
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }, i * 400);
        });
    });

    // ---------- WebGL viewer ----------

    const viewer = makeViewer(canvas);
    document.getElementById("gf-home").addEventListener("click", function () { viewer.home(); });
    rebuild();

    function makeViewer(canvas) {
        const gl = canvas.getContext("webgl", { antialias: true });
        if (!gl) {
            canvas.replaceWith(Object.assign(document.createElement("p"), {
                className: "gf-nogl",
                textContent: "This browser can't show the 3D preview, but the STL download still works.",
            }));
            return { setMesh: function () {}, home: function () {} };
        }

        function program(vs, fs) {
            const p = gl.createProgram();
            [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (s) {
                const sh = gl.createShader(s[0]);
                gl.shaderSource(sh, s[1]);
                gl.compileShader(sh);
                if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(sh));
                gl.attachShader(p, sh);
            });
            gl.linkProgram(p);
            return p;
        }

        // Model: flat shading from two lights, lit on both sides
        const solid = program(
            "attribute vec3 p; attribute vec3 n; uniform mat4 mvp; varying vec3 vn;" +
                "void main(){ vn = n; gl_Position = mvp * vec4(p, 1.0); }",
            "precision mediump float; varying vec3 vn; uniform vec3 col;" +
                "void main(){ vec3 nn = normalize(vn); if (!gl_FrontFacing) nn = -nn;" +
                " float d = 0.38 + 0.5 * max(dot(nn, normalize(vec3(0.4, -0.6, 0.8))), 0.0)" +
                " + 0.22 * max(dot(nn, normalize(vec3(-0.7, 0.5, 0.3))), 0.0);" +
                " gl_FragColor = vec4(col * d, 1.0); }"
        );
        // Grid lines on the build plate
        const flat = program(
            "attribute vec3 p; uniform mat4 mvp; void main(){ gl_Position = mvp * vec4(p, 1.0); }",
            "precision mediump float; uniform vec3 col; void main(){ gl_FragColor = vec4(col, 1.0); }"
        );

        const posBuf = gl.createBuffer(), nrmBuf = gl.createBuffer(), gridBuf = gl.createBuffer();
        const bedPos = gl.createBuffer(), bedNrm = gl.createBuffer();
        let count = 0, gridCount = 0, bedCount = 0;
        let center = [0, 0, 0], radius = 50;
        const HOME = { yaw: -2.2, pitch: 0.55, zoom: 1 };
        const cam = Object.assign({ pan: [0, 0, 0] }, HOME);
        const FOV = 0.6;

        // Triangles into a position and a (flat) normal buffer
        function upload(t, pBuf, nBuf) {
            const nrm = new Float32Array(t.length);
            for (let i = 0; i < t.length; i += 9) {
                const ux = t[i + 3] - t[i], uy = t[i + 4] - t[i + 1], uz = t[i + 5] - t[i + 2];
                const vx = t[i + 6] - t[i], vy = t[i + 7] - t[i + 1], vz = t[i + 8] - t[i + 2];
                const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
                for (let k = 0; k < 9; k += 3) { nrm[i + k] = nx; nrm[i + k + 1] = ny; nrm[i + k + 2] = nz; }
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, pBuf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(t), gl.STATIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, nBuf);
            gl.bufferData(gl.ARRAY_BUFFER, nrm, gl.STATIC_DRAW);
            return t.length / 3;
        }

        // The print bed: a thin slab just under z = 0, its top face the
        // build surface. bed: { w, d, at: [x, y] center }
        function bedSlab(bed) {
            const x0 = bed.at[0] - bed.w / 2, x1 = bed.at[0] + bed.w / 2;
            const y0 = bed.at[1] - bed.d / 2, y1 = bed.at[1] + bed.d / 2;
            const z0 = -3, z1 = -0.15; // under the grid lines at -0.05
            const t = [];
            const quad = (a, b, c, d) => t.push(...a, ...b, ...c, ...a, ...c, ...d);
            quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // top
            quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]); // bottom
            quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // front
            quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]); // back
            quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]); // left
            quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]); // right
            return t;
        }

        // gridAt: a point where grid lines cross (a baseplate's grid corner);
        // without one, the model is taken to be centered on the grid, and
        // null leaves the grid out. bed: the print bed to show under the
        // model, or null.
        function setMesh(mesh, size, gridAt, bed) {
            count = upload(mesh.tris, posBuf, nrmBuf);
            bedCount = bed ? upload(bedSlab(bed), bedPos, bedNrm) : 0;

            center = [0, 0, size[2] / 2];
            radius = Math.hypot(size[0], size[1], size[2]) / 2;
            // Half the width and depth to cover: the model, and the bed if shown
            let reachX = size[0] / 2, reachY = size[1] / 2;
            if (bed) {
                reachX = Math.max(reachX, Math.abs(bed.at[0]) + bed.w / 2);
                reachY = Math.max(reachY, Math.abs(bed.at[1]) + bed.d / 2);
                radius = Math.max(radius, Math.hypot(reachX, reachY, size[2] / 2));
            }

            // 42 mm grid, a little past the model (and the bed)
            const lines = [];
            const nx = Math.ceil(reachX / 42) + 1, ny = Math.ceil(reachY / 42) + 1;
            const wrap = (v) => v - Math.round(v / 42) * 42;
            const ox = gridAt ? wrap(gridAt[0]) : Math.round(size[0] / 42) % 2 ? 21 : 0;
            const oy = gridAt ? wrap(gridAt[1]) : Math.round(size[1] / 42) % 2 ? 21 : 0;
            if (gridAt !== null) for (let i = -nx; i <= nx; i++) lines.push(i * 42 + ox, -ny * 42 + oy, -0.05, i * 42 + ox, ny * 42 + oy, -0.05);
            if (gridAt !== null) for (let j = -ny; j <= ny; j++) lines.push(-nx * 42 + ox, j * 42 + oy, -0.05, nx * 42 + ox, j * 42 + oy, -0.05);
            gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
            gridCount = lines.length / 3;
            draw();
        }

        function draw() {
            const dpr = window.devicePixelRatio || 1;
            const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
            if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
            gl.viewport(0, 0, w, h);
            gl.clearColor(0.933, 0.937, 0.941, 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);

            const dist = camDist();
            const target = [0, 1, 2].map((k) => center[k] + cam.pan[k]);
            const eye = [
                target[0] + dist * Math.cos(cam.pitch) * Math.cos(cam.yaw),
                target[1] + dist * Math.cos(cam.pitch) * Math.sin(cam.yaw),
                target[2] + dist * Math.sin(cam.pitch),
            ];
            const mvp = mul(perspective(FOV, w / Math.max(h, 1), dist / 50, dist * 4), lookAt(eye, target, [0, 0, 1]));

            if (bedCount) {
                // Gold PEI sheet
                gl.useProgram(solid);
                gl.uniformMatrix4fv(gl.getUniformLocation(solid, "mvp"), false, mvp);
                gl.uniform3f(gl.getUniformLocation(solid, "col"), 1.0, 0.8, 0.45);
                attrib(solid, "p", bedPos);
                attrib(solid, "n", bedNrm);
                gl.drawArrays(gl.TRIANGLES, 0, bedCount);
            }

            gl.useProgram(flat);
            gl.uniformMatrix4fv(gl.getUniformLocation(flat, "mvp"), false, mvp);
            gl.uniform3f(gl.getUniformLocation(flat, "col"), 0.75, 0.76, 0.78);
            attrib(flat, "p", gridBuf);
            gl.drawArrays(gl.LINES, 0, gridCount);

            gl.useProgram(solid);
            gl.uniformMatrix4fv(gl.getUniformLocation(solid, "mvp"), false, mvp);
            gl.uniform3f(gl.getUniformLocation(solid, "col"), 0.8, 0.33, 0.3);
            attrib(solid, "p", posBuf);
            attrib(solid, "n", nrmBuf);
            gl.drawArrays(gl.TRIANGLES, 0, count);
        }

        function camDist() {
            return (radius * 3.6) / cam.zoom; // at zoom 1 the whole model fits the view
        }

        // Slide the view: the model follows the pointer across the screen
        function pan(dx, dy) {
            const s = (2 * camDist() * Math.tan(FOV / 2)) / Math.max(canvas.clientHeight, 1); // mm per pixel
            const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
            const right = [-sy, cy, 0];
            const up = [-sp * cy, -sp * sy, cp];
            for (let k = 0; k < 3; k++) cam.pan[k] += (-right[k] * dx + up[k] * dy) * s;
        }

        function zoomBy(f) {
            cam.zoom = Math.min(12, Math.max(0.3, cam.zoom * f));
        }

        function home() {
            Object.assign(cam, HOME);
            cam.pan = [0, 0, 0];
            draw();
        }

        function attrib(prog, name, buf) {
            const loc = gl.getAttribLocation(prog, name);
            if (loc < 0) return;
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
        }

        // Drag to turn; right-drag, shift-drag or two fingers to pan;
        // wheel or pinch to zoom
        const pointers = new Map();
        let pinch = 0, mid = null;
        canvas.addEventListener("pointerdown", function (e) {
            try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
            pointers.set(e.pointerId, [e.clientX, e.clientY]);
        });
        canvas.addEventListener("contextmenu", (e) => e.preventDefault());
        canvas.addEventListener("pointermove", function (e) {
            const prev = pointers.get(e.pointerId);
            if (!prev) return;
            pointers.set(e.pointerId, [e.clientX, e.clientY]);
            if (pointers.size === 2) {
                const [a, b] = [...pointers.values()];
                const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
                const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
                if (pinch) zoomBy(d / pinch);
                if (mid) pan(m[0] - mid[0], m[1] - mid[1]);
                pinch = d;
                mid = m;
            } else if (e.buttons & 6 || e.shiftKey || e.ctrlKey || e.metaKey) { // right or middle button, or a modifier
                pan(e.clientX - prev[0], e.clientY - prev[1]);
            } else {
                cam.yaw -= (e.clientX - prev[0]) * 0.01;
                cam.pitch = Math.min(1.5, Math.max(-1.5, cam.pitch + (e.clientY - prev[1]) * 0.01));
            }
            draw();
        });
        const up = function (e) { pointers.delete(e.pointerId); pinch = 0; mid = null; };
        canvas.addEventListener("pointerup", up);
        canvas.addEventListener("pointercancel", up);
        canvas.addEventListener("wheel", function (e) {
            e.preventDefault();
            zoomBy(Math.exp(-e.deltaY * 0.0025));
            draw();
        }, { passive: false });
        new ResizeObserver(draw).observe(canvas);

        return { setMesh: setMesh, home: home };
    }

    // ---------- 4x4 matrices (column-major, as WebGL expects) ----------

    function perspective(fovy, aspect, near, far) {
        const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
        return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
    }

    function lookAt(eye, at, up) {
        const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
        const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const z = norm(sub(eye, at)), x = norm(cross(up, z)), y = cross(z, x);
        return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
    }

    function mul(a, b) {
        const r = new Array(16);
        for (let c = 0; c < 4; c++) {
            for (let row = 0; row < 4; row++) {
                let s = 0;
                for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[c * 4 + k];
                r[c * 4 + row] = s;
            }
        }
        return r;
    }
})();
