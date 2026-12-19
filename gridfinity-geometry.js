/* Gridfinity geometry for gridfinity.html - plain JavaScript, no libraries.
 *
 * Builds Gridfinity bins and baseplates as triangle meshes, ready for the
 * preview and for STL export. There is no CAD kernel here: every shape is made
 * from a few simple building blocks.
 *
 *   - sweep:  a 2D profile (inset, height) swept around a rounded rectangle.
 *             The bin walls, stacking lip, base feet and baseplate openings
 *             are all sweeps, so their corners stay round at every height.
 *   - prism:  a 2D polygon pushed straight along the x axis (label tabs,
 *             finger scoops) and plain boxes (dividers).
 *   - caps:   flat faces, including a foot's bottom face with magnet holes
 *             cut in it (triangulated by ear clipping, below).
 *
 * Without boolean operations, extra parts (dividers, tabs, scoops, the feet
 * under the body) are separate closed solids that overlap the body. Slicers
 * merge overlapping solids in one object when they slice it, so the print
 * comes out as one piece. Holes (the bin's cavity, magnet holes, baseplate
 * openings) are built into the solids themselves.
 *
 * Units are millimetres. z = 0 is the bottom of the bin. Every closed solid is
 * watertight with outward-facing triangles: every edge is shared by exactly
 * two triangles that run along it in opposite directions.
 *
 * Dimensions follow the published Gridfinity spec: 42 mm grid, 7 mm height
 * units, 41.5 mm bin footprint, base profile 0.8 / 1.8 / 2.15 mm.
 */
(function (root) {
    "use strict";

    // ---------- Gridfinity constants ----------
    const PITCH = 42; // grid spacing
    const GAP = 0.25; // a bin is 0.25 mm smaller than its grid cell on each side
    const R_OUT = 3.75; // bin's outer corner radius (4 mm grid corner - gap)
    const UNIT = 7; // height unit
    const Z_FEET_TOP = 4.75; // top of the stepped base profile
    const Z_FLOOR = 7; // top of the bin's floor inside the cavity
    const DIVIDER = 1.2; // divider wall thickness

    // Base foot profile, as [inset from the bin's outer edge, z] from the bottom up:
    // 0.8 mm 45-degree chamfer, 1.8 mm straight, 2.15 mm 45-degree chamfer.
    // Past the top it steps inward and up into the body, so the two overlap
    // without sharing the outside wall.
    const FOOT_PROFILE = [
        [2.95, 0],
        [2.15, 0.8],
        [2.15, 2.6],
        [0, Z_FEET_TOP],
        [0.6, Z_FEET_TOP + 0.6],
    ];

    // Baseplate opening profile, as [inset from the 42 mm cell edge, z] from the
    // top down: 2.15 mm chamfer, 1.8 mm straight, 0.7 mm chamfer.
    const PLATE_HEIGHT = 4.65;
    const PLATE_PROFILE = [
        [0, PLATE_HEIGHT],
        [2.15, 2.5],
        [2.15, 0.7],
        [2.85, 0],
    ];

    const ARC_SEG = 8; // segments per rounded corner
    const HOLE_SEG = 32; // segments per magnet hole

    // ---------- Mesh: a flat list of triangles ----------

    function Mesh() {
        this.tris = []; // x0,y0,z0, x1,y1,z1, x2,y2,z2 per triangle
        this.solids = []; // where each closed solid starts in tris (for testing)
    }

    Mesh.prototype.solid = function () {
        this.solids.push(this.tris.length);
    };

    Mesh.prototype.tri = function (a, b, c) {
        // Skip slivers with no area (they come from corners of zero length)
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        if (nx * nx + ny * ny + nz * nz < 1e-14) return;
        this.tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    };

    Mesh.prototype.quad = function (a, b, c, d) {
        this.tri(a, b, c);
        this.tri(a, c, d);
    };

    // A triangle turned so its normal points along `dir` (for flat faces)
    Mesh.prototype.triFacing = function (a, b, c, dir) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        if (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] < 0) this.tri(a, c, b);
        else this.tri(a, b, c);
    };

    // ---------- 2D helpers ----------

    // Exact cos / sin at quarter turns, so shared corners line up bit for bit
    function cosSin(quarter, j, seg) {
        if (j === 0) return QUARTER[quarter % 4];
        if (j === seg) return QUARTER[(quarter + 1) % 4];
        const a = ((quarter + j / seg) * Math.PI) / 2;
        return [Math.cos(a), Math.sin(a)];
    }
    const QUARTER = [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
    ];

    // Points of a rounded rectangle, counter-clockwise, starting on the +x side.
    // Always 4 * (seg + 1) points: each corner arc has seg + 1 points, and the
    // straight sides are the gaps between arcs.
    function roundedRect(cx, cy, hx, hy, r, seg) {
        r = Math.max(r, 0.01);
        const sx = hx - r, sy = hy - r;
        const centers = [
            [sx, sy],
            [-sx, sy],
            [-sx, -sy],
            [sx, -sy],
        ];
        const pts = [];
        for (let k = 0; k < 4; k++) {
            for (let j = 0; j <= seg; j++) {
                const cs = cosSin(k, j, seg);
                // local point first, then shifted, so a cached copy shifted later matches exactly
                pts.push([cx + (centers[k][0] + r * cs[0]), cy + (centers[k][1] + r * cs[1])]);
            }
        }
        return pts;
    }

    function circle(cx, cy, r, seg) {
        const pts = [];
        for (let i = 0; i < seg; i++) {
            const a = (i / seg) * Math.PI * 2;
            pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
        return pts;
    }

    function signedArea(poly) {
        let s = 0;
        for (let i = 0; i < poly.length; i++) {
            const p = poly[i], q = poly[(i + 1) % poly.length];
            s += p[0] * q[1] - q[0] * p[1];
        }
        return s / 2;
    }

    // Half-width of a rounded rectangle (half sizes hx, hy, corner r) at height v
    // along its y axis: how far a wall at that height reaches in x.
    function halfWidthAt(hx, hy, r, v) {
        const a = Math.abs(v), straight = hy - r;
        if (a <= straight) return hx;
        if (a >= hy) return hx - r;
        const dy = a - straight;
        return hx - r + Math.sqrt(r * r - dy * dy);
    }

    /* Triangulate a polygon with holes by ear clipping.
     * outer: counter-clockwise points. holes: clockwise points, each with a
     * unit direction `dirs[i]` pointing from the middle of the shape toward
     * that hole (holes here sit near corners). Each hole is joined to the
     * outline by a zero-width cut from its far side straight out to the
     * nearest outline point, which turns the shape into one simple polygon.
     * Returns an array of [p, q, r] 2D triangles. */
    function triangulate(outer, holes, dirs) {
        let poly = outer.slice();
        holes.forEach(function (hole, h) {
            const d = dirs[h];
            const dot = (p) => p[0] * d[0] + p[1] * d[1];
            let hi = 0, oi = 0;
            hole.forEach((p, i) => { if (dot(p) > dot(hole[hi])) hi = i; });
            poly.forEach((p, i) => { if (dot(p) > dot(poly[oi])) oi = i; });
            const loop = hole.slice(hi).concat(hole.slice(0, hi), [hole[hi]]);
            poly = poly.slice(0, oi + 1).concat(loop, [poly[oi]], poly.slice(oi + 1));
        });
        return earClip(poly);
    }

    function earClip(poly) {
        const out = [];
        const idx = poly.map((_, i) => i);
        const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const same = (a, b) => a[0] === b[0] && a[1] === b[1];
        function inside(p, a, b, c) {
            if (same(p, a) || same(p, b) || same(p, c)) return false;
            return cross(a, b, p) > 1e-12 && cross(b, c, p) > 1e-12 && cross(c, a, p) > 1e-12;
        }
        let guard = 0;
        while (idx.length > 3 && guard++ < 100000) {
            let clipped = false;
            for (let i = 0; i < idx.length; i++) {
                const a = poly[idx[(i + idx.length - 1) % idx.length]];
                const b = poly[idx[i]];
                const c = poly[idx[(i + 1) % idx.length]];
                if (cross(a, b, c) <= 1e-12) continue; // reflex or flat
                let ear = true;
                for (let j = 0; j < idx.length && ear; j++) {
                    if (inside(poly[idx[j]], a, b, c)) ear = false;
                }
                if (!ear) continue;
                out.push([a, b, c]);
                idx.splice(i, 1);
                clipped = true;
                break;
            }
            if (!clipped) {
                // Only flat (zero-area) corners are left, such as the doubled-back
                // ends of a hole's cut: drop one without making a triangle.
                let k = 0, best = Infinity;
                for (let i = 0; i < idx.length; i++) {
                    const a = poly[idx[(i + idx.length - 1) % idx.length]];
                    const v = Math.abs(cross(a, poly[idx[i]], poly[idx[(i + 1) % idx.length]]));
                    if (v < best) { best = v; k = i; }
                }
                idx.splice(k, 1);
            }
        }
        if (idx.length === 3) out.push([poly[idx[0]], poly[idx[1]], poly[idx[2]]]);
        return out;
    }

    // ---------- 3D building blocks ----------

    /* Sweep a profile around a rounded rectangle.
     * profile: [[inset, z], ...]. Walk it so the solid is on your left when you
     * look along the path with "outward" to the right and "up" up - for
     * example up the outside wall, across the top, down the inside wall.
     * Returns the rings of 3D points, so the caller can close the ends. */
    function sweep(mesh, cx, cy, hx, hy, r, profile) {
        const rings = profile.map(function (pz) {
            const d = pz[0], z = pz[1];
            return roundedRect(cx, cy, hx - d, hy - d, r - d, ARC_SEG).map((p) => [p[0], p[1], z]);
        });
        const n = rings[0].length;
        for (let k = 0; k + 1 < rings.length; k++) {
            const A = rings[k], B = rings[k + 1];
            for (let i = 0; i < n; i++) {
                const j = (i + 1) % n;
                mesh.quad(A[i], A[j], B[j], B[i]);
            }
        }
        return rings;
    }

    // Close a convex ring with a fan; up = normal +z, otherwise -z
    function fanCap(mesh, ring, up) {
        let cx = 0, cy = 0;
        ring.forEach((p) => { cx += p[0]; cy += p[1]; });
        const c = [cx / ring.length, cy / ring.length, ring[0][2]];
        for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length];
            if (up) mesh.tri(c, a, b);
            else mesh.tri(c, b, a);
        }
    }

    function box(mesh, x0, x1, y0, y1, z0, z1) {
        mesh.solid();
        const p = (x, y, z) => [x, y, z];
        const v = [p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0),
                   p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)];
        mesh.quad(v[0], v[3], v[2], v[1]); // bottom
        mesh.quad(v[4], v[5], v[6], v[7]); // top
        mesh.quad(v[0], v[1], v[5], v[4]); // -y
        mesh.quad(v[1], v[2], v[6], v[5]); // +x
        mesh.quad(v[2], v[3], v[7], v[6]); // +y
        mesh.quad(v[3], v[0], v[4], v[7]); // -x
    }

    /* Push a 2D polygon in the (y, z) plane along x from x0 to x1. The polygon
     * must be star-shaped from its first point (its end faces are fans from it). */
    function prismX(mesh, poly, x0, x1) {
        if (x1 - x0 < 1e-6) return;
        mesh.solid();
        if (signedArea(poly) < 0) poly = [poly[0]].concat(poly.slice(1).reverse()); // keep the fan's center first
        const n = poly.length;
        const at = (p, x) => [x, p[0], p[1]];
        for (let i = 0; i < n; i++) {
            const p = poly[i], q = poly[(i + 1) % n];
            mesh.quad(at(p, x0), at(q, x0), at(q, x1), at(p, x1));
        }
        for (let i = 1; i + 1 < n; i++) {
            mesh.tri(at(poly[0], x1), at(poly[i], x1), at(poly[i + 1], x1));
            mesh.tri(at(poly[0], x0), at(poly[i + 1], x0), at(poly[i], x0));
        }
    }

    // ---------- Base foot (one per grid cell) ----------

    // The foot's bottom face is the same for every cell with the same holes,
    // so triangulate each hole pattern once.
    const footCache = {};

    function footBottom(mask, magR) {
        const key = mask + ":" + magR;
        if (footCache[key]) return footCache[key];
        const h = PITCH / 2 - GAP; // 20.75
        const d0 = FOOT_PROFILE[0][0];
        const outer = roundedRect(0, 0, h - d0, h - d0, R_OUT - d0, ARC_SEG);
        const holes = [], dirs = [], centers = [];
        // Magnet holes 8 mm in from the grid cell's edges: 13 mm from its middle
        QUARTER_SIGNS.forEach(function (s, q) {
            if (!(mask & (1 << q))) return;
            const c = [13 * s[0], 13 * s[1]];
            centers.push(c);
            holes.push(circle(c[0], c[1], magR, HOLE_SEG).reverse());
            dirs.push([s[0] * Math.SQRT1_2, s[1] * Math.SQRT1_2]);
        });
        const tris = holes.length ? triangulate(outer, holes, dirs) : null;
        return (footCache[key] = { outer: outer, holes: holes, centers: centers, tris: tris });
    }
    const QUARTER_SIGNS = [
        [1, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
    ];

    function foot(mesh, cx, cy, mask, magR, magD) {
        const h = PITCH / 2 - GAP;
        mesh.solid();
        const rings = sweep(mesh, cx, cy, h, h, R_OUT, FOOT_PROFILE);
        fanCap(mesh, rings[rings.length - 1], true);
        const fb = footBottom(mask, magR);
        if (!fb.tris) {
            fanCap(mesh, rings[0], false);
            return;
        }
        const down = [0, 0, -1];
        const at = (p, z) => [p[0] + cx, p[1] + cy, z];
        fb.tris.forEach((t) => mesh.triFacing(at(t[0], 0), at(t[1], 0), at(t[2], 0), down));
        // Each hole: a wall facing in toward its middle, and a flat ceiling
        fb.holes.forEach(function (hole, k) {
            const n = hole.length;
            for (let i = 0; i < n; i++) {
                const a = hole[i], b = hole[(i + 1) % n];
                // hole points run clockwise, so this order faces the wall inward
                mesh.quad(at(a, 0), at(b, 0), at(b, magD), at(a, magD));
            }
            const c = at(fb.centers[k], magD);
            for (let i = 0; i < n; i++) {
                mesh.triFacing(c, at(hole[i], magD), at(hole[(i + 1) % n], magD), down);
            }
        });
    }

    // ---------- Bin ----------

    const BIN_DEFAULTS = {
        gridX: 1,
        gridY: 1,
        height: 6, // in 7 mm units, including the base
        lip: true,
        wall: 0.95,
        style: "standard", // standard | solid
        magnets: "holes", // holes | none
        cornersOnly: true,
        magnetR: 3.25,
        magnetDepth: 2.4,
        divX: 1, // compartments along x
        divY: 1, // compartments along y
        scoop: 1, // 0 to 1
        tab: "left", // none | full | left | center | right
        tabAll: true, // a tab on every compartment, or only the back-left one
        tabWidth: 42, // longest label tab
    };

    function clamp(v, lo, hi) {
        v = Number(v);
        if (!isFinite(v)) v = lo;
        return Math.min(hi, Math.max(lo, v));
    }

    function bin(opts) {
        const o = Object.assign({}, BIN_DEFAULTS, opts);
        const gx = Math.round(clamp(o.gridX, 1, 10));
        const gy = Math.round(clamp(o.gridY, 1, 10));
        const u = clamp(o.height, 2, 30);
        const t = clamp(o.wall, 0.4, 2.4);
        const magR = clamp(o.magnetR, 1, 4.5);
        const magD = clamp(o.magnetDepth, 0.4, 4);
        const solid = o.style === "solid";
        const mesh = new Mesh();

        // Feet, one per grid cell
        for (let i = 0; i < gx; i++) {
            for (let j = 0; j < gy; j++) {
                const cx = (i - (gx - 1) / 2) * PITCH;
                const cy = (j - (gy - 1) / 2) * PITCH;
                let mask = 0;
                if (o.magnets === "holes") {
                    QUARTER_SIGNS.forEach(function (s, q) {
                        const outerX = (s[0] > 0 && i === gx - 1) || (s[0] < 0 && i === 0);
                        const outerY = (s[1] > 0 && j === gy - 1) || (s[1] < 0 && j === 0);
                        if (!o.cornersOnly || (outerX && outerY)) mask |= 1 << q;
                    });
                }
                foot(mesh, cx, cy, mask, magR, magD);
            }
        }

        // Body: walls, stacking lip and floor in one sweep
        const A = (gx * PITCH) / 2 - GAP; // half sizes of the outside
        const B = (gy * PITCH) / 2 - GAP;
        const zTop = u * UNIT; // top of the wall, where the next bin's base sits
        const zSeat = zTop + 0.35; // bottom of the lip's pocket
        const zRim = zSeat + 3.8;
        let profile;
        if (o.lip) {
            // Inside of the lip mirrors the base profile (with clearance) so the
            // next bin up drops in and sits exactly one height above this one.
            const lip = [[0, Z_FEET_TOP], [0, zRim], [0.6, zRim], [1.9, zSeat + 2.5], [1.9, zSeat + 0.7], [2.6, zSeat]];
            profile = solid ? lip : lip.concat([[t, zSeat - (2.6 - t)], [t, Z_FLOOR]]);
        } else {
            profile = solid ? [[0, Z_FEET_TOP], [0, zTop]] : [[0, Z_FEET_TOP], [0, zTop], [t, zTop], [t, Z_FLOOR]];
        }
        mesh.solid();
        const rings = sweep(mesh, 0, 0, A, B, R_OUT, profile);
        fanCap(mesh, rings[0], false);
        fanCap(mesh, rings[rings.length - 1], true);

        if (!solid) compartments(mesh, o, A, B, t, zTop);

        const top = o.lip ? zRim : zTop;
        return { mesh: mesh, size: [2 * A, 2 * B, top], name: "gridfinity-bin-" + gx + "x" + gy + "x" + u };
    }

    // Dividers, label tabs and finger scoops
    function compartments(mesh, o, A, B, t, zTop) {
        const nx = Math.round(clamp(o.divX, 1, 20));
        const ny = Math.round(clamp(o.divY, 1, 20));
        const zDiv = zTop - 0.5; // below where the next bin's base reaches
        const ix = A - t, iy = B - t; // half sizes of the cavity
        const ov = t / 2; // how far parts reach into the outer wall
        // Mid-wall outline: parts may reach this far and stay inside the wall
        const mx = A - ov, my = B - ov, mr = R_OUT - ov;

        const xs = [], ys = []; // compartment edges (cavity walls and divider faces)
        for (let i = 0; i <= nx; i++) xs.push(-ix + (2 * ix * i) / nx);
        for (let j = 0; j <= ny; j++) ys.push(-iy + (2 * iy * j) / ny);
        const hd = DIVIDER / 2;

        for (let i = 1; i < nx; i++) {
            const x = xs[i];
            const reach = Math.min(halfWidthAt(my, mx, mr, x - hd), halfWidthAt(my, mx, mr, x + hd));
            box(mesh, x - hd, x + hd, -reach, reach, Z_FLOOR - 0.2, zDiv);
        }
        for (let j = 1; j < ny; j++) {
            const y = ys[j];
            const reach = Math.min(halfWidthAt(mx, my, mr, y - hd), halfWidthAt(mx, my, mr, y + hd));
            box(mesh, -reach, reach, y - hd, y + hd, Z_FLOOR - 0.2, zDiv);
        }

        // Cavity edges of compartment (i, j), and how far each side may overlap
        function span(i, j) {
            return {
                x0: xs[i] + (i === 0 ? 0 : hd), x1: xs[i + 1] - (i === nx - 1 ? 0 : hd),
                y0: ys[j] + (j === 0 ? 0 : hd), y1: ys[j + 1] - (j === ny - 1 ? 0 : hd),
                ox0: i === 0 ? ov : hd, ox1: i === nx - 1 ? ov : hd,
                oy0: j === 0 ? ov : hd, oy1: j === ny - 1 ? ov : hd,
            };
        }
        // Stretch a part from x0 to x1 into the side walls, but not out through
        // the rounded corners: `yWorst` is the part's y nearest a corner.
        function reachX(s, yWorst) {
            const lim = halfWidthAt(mx, my, mr, yWorst);
            return [Math.max(s.x0 - s.ox0, -lim), Math.min(s.x1 + s.ox1, lim)];
        }

        const cavityH = zDiv - Z_FLOOR;
        for (let i = 0; i < nx; i++) {
            for (let j = 0; j < ny; j++) {
                const s = span(i, j);
                const depth = s.y1 - s.y0;

                // Finger scoop: a rounded fillet along the front (-y) of the floor
                const rs = clamp(o.scoop, 0, 1) * Math.min(12, cavityH * 0.5, depth * 0.45);
                if (rs > 0.5) {
                    const yf = s.y0, zf = Z_FLOOR;
                    const poly = [[yf - s.oy0, zf - 0.2], [yf + rs, zf - 0.2]];
                    for (let k = 0; k <= 16; k++) {
                        const a = 1.5 * Math.PI - (k / 16) * (Math.PI / 2);
                        poly.push([yf + rs + rs * Math.cos(a), zf + rs + rs * Math.sin(a)]);
                    }
                    poly[2] = [yf + rs, zf]; // exact ends of the arc
                    poly[poly.length - 1] = [yf, zf + rs];
                    poly.push([yf - s.oy0, zf + rs]);
                    const xr = reachX(s, yf - s.oy0);
                    prismX(mesh, poly, xr[0], xr[1]);
                }

                // Label tab: a shelf along the back (+y) wall with a 45-degree support
                const wantTab = o.tab !== "none" && (o.tabAll || (i === 0 && j === ny - 1));
                if (wantTab) {
                    const dep = Math.min(13, depth * 0.6, cavityH * 0.6);
                    const yb = s.y1, ob = s.oy1;
                    const poly = [[yb + ob, zDiv], [yb - dep, zDiv], [yb - dep, zDiv - 0.6], [yb + ob, zDiv - 0.6 - dep - ob]];
                    const w = Math.min(clamp(o.tabWidth, 5, 400), s.x1 - s.x0);
                    let a = s.x0, b = s.x1;
                    if (o.tab === "left") b = s.x0 + w;
                    else if (o.tab === "right") a = s.x1 - w;
                    else if (o.tab === "center") { a = (s.x0 + s.x1 - w) / 2; b = a + w; }
                    const xr = reachX(s, yb + ob);
                    prismX(mesh, poly, a <= s.x0 ? xr[0] : a, b >= s.x1 ? xr[1] : b);
                }
            }
        }
    }

    // ---------- Baseplate ----------

    function baseplate(opts) {
        const o = Object.assign({ gridX: 3, gridY: 3 }, opts);
        const gx = Math.round(clamp(o.gridX, 1, 20));
        const gy = Math.round(clamp(o.gridY, 1, 20));
        const mesh = new Mesh();
        mesh.solid(); // the whole plate is one solid
        const h = PITCH / 2, top = PLATE_HEIGHT;

        for (let i = 0; i < gx; i++) {
            for (let j = 0; j < gy; j++) {
                const cx = (i - (gx - 1) / 2) * PITCH;
                const cy = (j - (gy - 1) / 2) * PITCH;
                // The opening: walking down its wall keeps the plate on the left
                const rings = sweep(mesh, cx, cy, h, h, 4, PLATE_PROFILE);
                squareAnnulus(mesh, rings[0], cx, cy, h, [0, 0, 1]);
                squareAnnulus(mesh, rings[rings.length - 1], cx, cy, h, [0, 0, -1]);
                // Outside walls on the plate's edges, split where the faces above meet them
                const s = h - 4; // straight part of the opening's sides (same at every inset)
                const ts = [-h, -s, s, h];
                const sides = [];
                if (i === gx - 1) sides.push([1, 0]);
                if (i === 0) sides.push([-1, 0]);
                if (j === gy - 1) sides.push([0, 1]);
                if (j === 0) sides.push([0, -1]);
                sides.forEach(function (n) {
                    for (let k = 0; k < 3; k++) {
                        const p = (tt, z) => n[0] ? [cx + n[0] * h, cy + tt, z] : [cx + tt, cy + n[1] * h, z];
                        const a = p(ts[k], 0), b = p(ts[k + 1], 0), c = p(ts[k + 1], top), d = p(ts[k], top);
                        mesh.triFacing(a, b, c, [n[0], n[1], 0]);
                        mesh.triFacing(a, c, d, [n[0], n[1], 0]);
                    }
                });
            }
        }
        return { mesh: mesh, size: [gx * PITCH, gy * PITCH, top], name: "gridfinity-baseplate-" + gx + "x" + gy };
    }

    // The flat face between a square cell outline and a rounded-rectangle ring
    // inside it (a ring from roundedRect, lifted to 3D).
    function squareAnnulus(mesh, ring, cx, cy, h, dir) {
        const seg = ARC_SEG, z = ring[0][2];
        const corners = [[cx + h, cy + h], [cx - h, cy + h], [cx - h, cy - h], [cx + h, cy - h]];
        // Project a point straight out to the square side in direction q
        const proj = (p, q) => q[0] !== 0 ? [cx + q[0] * h, p[1], z] : [p[0], cy + q[1] * h, z];
        const parts = [];
        for (let k = 0; k < 4; k++) {
            const arc = ring.slice(k * (seg + 1), (k + 1) * (seg + 1));
            const Q = [corners[k][0], corners[k][1], z];
            parts.push({ start: arc[0], end: arc[seg], pin: proj(arc[0], QUARTER[k]), pout: proj(arc[seg], QUARTER[(k + 1) % 4]) });
            for (let j = 0; j < seg; j++) mesh.triFacing(Q, arc[j], arc[j + 1], dir);
            mesh.triFacing(arc[0], parts[k].pin, Q, dir);
            mesh.triFacing(arc[seg], Q, parts[k].pout, dir);
        }
        for (let k = 0; k < 4; k++) {
            const a = parts[k], b = parts[(k + 1) % 4];
            mesh.triFacing(a.end, a.pout, b.pin, dir);
            mesh.triFacing(a.end, b.pin, b.start, dir);
        }
    }

    // ---------- STL export ----------

    function toSTL(mesh) {
        const t = mesh.tris, n = t.length / 9;
        const buf = new ArrayBuffer(84 + n * 50);
        const dv = new DataView(buf);
        const header = "Gridfinity model - jdcostllo.github.io";
        for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i));
        dv.setUint32(80, n, true);
        let off = 84;
        for (let k = 0; k < n; k++) {
            const i = k * 9;
            const ux = t[i + 3] - t[i], uy = t[i + 4] - t[i + 1], uz = t[i + 5] - t[i + 2];
            const vx = t[i + 6] - t[i], vy = t[i + 7] - t[i + 1], vz = t[i + 8] - t[i + 2];
            let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const len = Math.hypot(nx, ny, nz) || 1;
            dv.setFloat32(off, nx / len, true);
            dv.setFloat32(off + 4, ny / len, true);
            dv.setFloat32(off + 8, nz / len, true);
            off += 12;
            for (let j = 0; j < 9; j++, off += 4) dv.setFloat32(off, t[i + j], true);
            dv.setUint16(off, 0, true);
            off += 2;
        }
        return buf;
    }

    const api = { bin: bin, baseplate: baseplate, toSTL: toSTL, BIN_DEFAULTS: BIN_DEFAULTS, _triangulate: triangulate };
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.Gridfinity = api;
})(typeof self !== "undefined" ? self : this);
