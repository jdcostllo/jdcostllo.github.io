/* Gridfinity geometry for gridfinity.html - plain JavaScript, no libraries.
 *
 * Builds Gridfinity bins and baseplates as triangle meshes, ready for the
 * preview and for STL export. There is no CAD kernel here: every shape is made
 * from a few simple building blocks.
 *
 *   - sweep:  a 2D profile (inset, height) swept around a rounded rectangle.
 *             The bin walls, stacking lip, base feet and baseplate openings
 *             are all sweeps, so their corners stay round at every height.
 *             The bin's body can be inset by a different amount on each
 *             side, which is how its finger scoop runs along the front only
 *             while the floor fillet runs along the other three walls.
 *   - prism:  a 2D polygon pushed along x (label tabs, scoops past the first
 *             row) or z (the fillet at a label tab's end), and plain boxes
 *             (dividers). A prism's ends can follow a curved wall.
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
 * units, 41.5 mm bin footprint, base profile 0.8 / 1.8 / 2.15 mm. The stacking
 * lip, fillets, finger scoop and label tab are measured from a bin made by
 * Gridfinity Rebuilt (github.com/kennetek/gridfinity-rebuilt-openscad).
 */
(function (root) {
    "use strict";

    // ---------- Gridfinity constants ----------
    const PITCH = 42; // grid spacing
    const GAP = 0.25; // a bin is 0.25 mm smaller than its grid cell on each side
    const R_OUT = 3.75; // bin's outer corner radius (4 mm grid corner - gap)
    const UNIT = 7; // height unit
    const Z_FEET_TOP = 4.75; // top of the stepped base profile
    const Z_FLOOR = 6.95; // top of the bin's floor inside the cavity
    const DIVIDER = 1.2; // divider wall thickness

    // Inside the bin, measured from a Gridfinity Rebuilt bin
    const LIP_FILLET = 2.4; // where the lip's 45-degree support meets the wall
    const FLOOR_FILLET = 2.85; // where the floor meets the walls
    const SCOOP_WALL = 1.4; // extra front wall thickness above the finger scoop
    const SCOOP_RATIO = 18 / 35.05; // scoop radius per mm of cavity height (18 mm at 6 units)
    const TAB_DEPTH = 14.2; // label tab, out from the wall it hangs on
    const TAB_EDGE = 1.2; // thickness of the tab's front edge
    const TAB_SLOPE = Math.tan((36 * Math.PI) / 180); // its support, 36 degrees
    const TAB_FILLET = 2.4; // under the tab, and where its end meets the wall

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
    // top down: 2.15 mm chamfer, 1.8 mm straight, 0.7 mm chamfer, 0.35 mm
    // straight (as Gridfinity Rebuilt makes it). The plate's outside corners
    // are rounded to 4 mm, around the same centers as the corner openings.
    const PLATE_HEIGHT = 5;
    const PLATE_R = 4;
    const PLATE_PROFILE = [
        [0, PLATE_HEIGHT],
        [2.15, 2.85],
        [2.15, 1.05],
        [2.85, 0.35],
        [2.85, 0],
    ];

    const ARC_SEG = 12; // segments per rounded corner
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
        if (nx * nx + ny * ny + nz * nz < 1e-20) return;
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

    /* A rounded rectangle inset from an outline (half sizes hx, hy, corner R)
     * by a different amount on each side: ins = [right (+x), back (+y),
     * left (-x), front (-y)]. Each corner's radius shrinks with the smaller of
     * its two insets, like a plain offset. Same point count as roundedRect. */
    function insetRect(hx, hy, R, ins, seg) {
        const x1 = hx - ins[0], y1 = hy - ins[1], x0 = -hx + ins[2], y0 = -hy + ins[3];
        const lim = Math.min(x1 - x0, y1 - y0) / 2 - 1e-3;
        const pts = [];
        for (let k = 0; k < 4; k++) {
            const r = Math.max(Math.min(0.3, lim), Math.min(lim, R - Math.min(ins[k], ins[(k + 1) % 4])));
            const c = [k === 0 || k === 3 ? x1 - r : x0 + r, k < 2 ? y1 - r : y0 + r];
            for (let j = 0; j <= seg; j++) {
                const cs = cosSin(k, j, seg);
                pts.push([c[0] + r * cs[0], c[1] + r * cs[1]]);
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

    // Like sweep, but each level is {z, ins: [right, back, left, front]}
    function sweepLevels(mesh, hx, hy, R, levels) {
        const rings = levels.map((l) => insetRect(hx, hy, R, l.ins, ARC_SEG).map((p) => [p[0], p[1], l.z]));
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

    // Split every edge of a polygon into pieces no longer than `step`, so a
    // prism's ends can bend to follow a curved wall.
    function densify(poly, step) {
        const out = [];
        for (let i = 0; i < poly.length; i++) {
            const p = poly[i], q = poly[(i + 1) % poly.length];
            const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
            for (let k = 0; k < n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
        }
        return out;
    }

    // Where a prism's end faces fan from: just inside its first point, which
    // must see the whole polygon (it is star-shaped from there).
    function fanCenter(poly, first) {
        let gx = 0, gy = 0;
        poly.forEach((p) => { gx += p[0] / poly.length; gy += p[1] / poly.length; });
        const dx = gx - first[0], dy = gy - first[1], l = Math.hypot(dx, dy) || 1;
        return [first[0] + (0.05 * dx) / l, first[1] + (0.05 * dy) / l];
    }

    const asFn = (v) => (typeof v === "function" ? v : () => v);

    /* Push a 2D polygon in the (y, z) plane along x. Each end, x0 and x1, is a
     * number or a function of y, so an end can follow a curved wall. */
    function prismX(mesh, poly, x0, x1) {
        const f0 = asFn(x0), f1 = asFn(x1);
        mesh.solid();
        const first = poly[0];
        if (signedArea(poly) < 0) poly = poly.slice().reverse();
        const P = densify(poly, 0.4), Q = fanCenter(P, first), n = P.length;
        const at = (p, f) => [f(p[0]), p[0], p[1]];
        for (let i = 0; i < n; i++) {
            const p = P[i], q = P[(i + 1) % n];
            mesh.quad(at(p, f0), at(q, f0), at(q, f1), at(p, f1));
            mesh.tri(at(Q, f1), at(p, f1), at(q, f1));
            mesh.tri(at(Q, f0), at(q, f0), at(p, f0));
        }
    }

    /* Push a 2D polygon in the (x, y) plane up from a floor that follows
     * zBottom(x, y) to the height zTop. */
    function prismZ(mesh, poly, zBottom, zTop) {
        mesh.solid();
        const first = poly[0];
        if (signedArea(poly) < 0) poly = poly.slice().reverse();
        const P = densify(poly, 0.4), Q = fanCenter(P, first), n = P.length;
        const lo = (p) => [p[0], p[1], zBottom(p[0], p[1])], hi = (p) => [p[0], p[1], zTop];
        for (let i = 0; i < n; i++) {
            const p = P[i], q = P[(i + 1) % n];
            mesh.quad(lo(p), lo(q), hi(q), hi(p));
            mesh.tri(hi(Q), hi(p), hi(q));
            mesh.tri(lo(Q), lo(q), lo(p));
        }
    }

    // Points along an arc around center c, from angle a0 to a1, both ends included
    function arc(c, r, a0, a1, seg) {
        const pts = [];
        for (let k = 0; k <= seg; k++) {
            const a = a0 + ((a1 - a0) * k) / seg;
            pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
        }
        return pts;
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

        // Body: walls, stacking lip, floor, floor fillet and the first row's
        // finger scoop, in one sweep
        const A = (gx * PITCH) / 2 - GAP; // half sizes of the outside
        const B = (gy * PITCH) / 2 - GAP;
        const zTop = u * UNIT; // the height the bin is named for
        const ny = Math.round(clamp(o.divY, 1, 20));
        // Scoop radius grows with the bin's height, up to about half the first row's depth
        const rowDepth = (2 * (B - t)) / ny - (ny > 1 ? DIVIDER / 2 : 0) - SCOOP_WALL;
        const scoopR = solid ? 0 : clamp(o.scoop, 0, 1) * Math.min(SCOOP_RATIO * (zTop - Z_FLOOR), 0.45 * rowDepth);
        const levels = bodyLevels(t, zTop, o.lip, solid, scoopR > 0.5 ? scoopR : 0);
        mesh.solid();
        const rings = sweepLevels(mesh, A, B, R_OUT, levels);
        fanCap(mesh, rings[0], false);
        fanCap(mesh, rings[rings.length - 1], true);

        if (!solid) compartments(mesh, o, A, B, t, zTop);

        const top = o.lip ? zTop + 3.55 : zTop;
        return { mesh: mesh, size: [2 * A, 2 * B, top], name: "gridfinity-bin-" + gx + "x" + gy + "x" + u };
    }

    /* The body's profile, as levels {z, ins: [right, back, left, front]}:
     * up the outside, over the rounded rim, down the inside of the stacking
     * lip, down the inner walls and out across the floor fillets (or the
     * finger scoop, on the front) to the floor. */
    function bodyLevels(t, zTop, lip, solid, scoopR) {
        const L = [];
        const add = (d, z) => L.push({ z: z, ins: Array.isArray(d) ? d : [d, d, d, d] });
        add(0, Z_FEET_TOP);
        if (lip) {
            // Rounded rim (0.6 mm), then a pocket that matches the base profile:
            // 45-degree chamfer, 1.8 mm straight, 0.7 mm chamfer, 1.2 mm straight
            const zc = zTop + 2.95;
            add(0, zc);
            arc([0.6, zc], 0.6, Math.PI, Math.PI / 4, 8).slice(1).forEach((p) => add(p[0], p[1]));
            add(1.9, zTop + 2.5);
            add(1.9, zTop + 0.7);
            add(2.6, zTop);
            if (solid) return L;
            add(2.6, zTop - 1.2);
        } else {
            add(0, zTop);
            if (solid) return L;
        }
        const zStart = lip ? zTop - 1.2 : zTop;
        const front = scoopR > 0 ? t + SCOOP_WALL : t;
        const sides = [t, t, t, front].map((w, k) =>
            sideProfile(w, lip, zStart, k === 3 && scoopR > 0 ? scoopR : FLOOR_FILLET, k === 3 && scoopR > 0 ? 24 : 12)
        );
        // Sample every side at the same heights, so the rings line up
        // (with a lip, the ring at zStart is already there, at inset 2.6 on every side)
        const zMax = lip ? zStart - 1e-3 : zStart;
        let zs = [zMax, Z_FLOOR];
        sides.forEach((sd) => { zs = zs.concat(sd.zs); });
        zs = zs.filter((z) => z <= zMax && z >= Z_FLOOR).sort((a, b) => b - a);
        zs.forEach(function (z, i) {
            if (i > 0 && zs[i - 1] - z < 1e-3) return; // merge near-equal heights (no slivers)
            add(sides.map((sd) => sd.d(z)), z);
        });
        return L;
    }

    /* One inner wall of the body, as its inset d(z) from the outside, from
     * the bottom of the lip (zStart) down to the floor: the lip's 45-degree
     * support and its fillet, the wall (thickness w), then a fillet of radius
     * rBot into the floor. zs are the heights where its curves need points. */
    function sideProfile(w, lip, zStart, rBot, seg) {
        const zf = Z_FLOOR;
        let support = null;
        if (lip && w < 2.6) {
            const zInt = zStart - (2.6 - w); // where the support would meet the wall
            const tan = Math.tan(Math.PI / 8);
            const r = Math.min(LIP_FILLET, ((2.6 - w) * Math.SQRT2) / tan);
            const zB = zInt - r * tan; // fillet meets the wall
            support = { r: r, zB: zB, zA: zB + r * Math.SQRT1_2 };
        }
        // A wall thicker than the lip's pocket steps in under it with a 45-degree
        // chamfer (printable, and no flat ledge level with the pocket's bottom)
        const ledge = lip && w > 2.6 ? zStart - (w - 2.6) : null;
        const wallTop = support ? support.zB : ledge !== null ? ledge : zStart;
        rBot = Math.min(rBot, wallTop - zf - 0.1);
        const zs = [];
        if (support) {
            zs.push(support.zA);
            for (let k = 0; k <= 6; k++) zs.push(support.zB + support.r * Math.sin(((Math.PI / 4) * k) / 6));
        }
        if (ledge !== null) zs.push(ledge);
        for (let k = 0; k <= seg; k++) zs.push(zf + rBot * (1 - Math.cos(((Math.PI / 2) * k) / seg)));
        function d(z) {
            if (ledge !== null && z > ledge) return 2.6 + (zStart - z);
            if (support && z >= support.zA) return 2.6 - (zStart - z);
            if (support && z > support.zB) {
                const dz = z - support.zB;
                return w + support.r - Math.sqrt(Math.max(0, support.r * support.r - dz * dz));
            }
            if (z < zf + rBot) {
                const dz = zf + rBot - z;
                return w + rBot - Math.sqrt(Math.max(0, rBot * rBot - dz * dz));
            }
            return w;
        }
        return { d: d, zs: zs };
    }

    // Dividers, label tabs, and finger scoops past the first row
    function compartments(mesh, o, A, B, t, zTop) {
        const nx = Math.round(clamp(o.divX, 1, 20));
        const ny = Math.round(clamp(o.divY, 1, 20));
        const zDiv = zTop - 0.5; // dividers stop below where the next bin's base reaches
        const scoop = clamp(o.scoop, 0, 1);
        const front = scoop > 0 ? t + SCOOP_WALL : t; // first row's front wall
        const ov = t / 2; // how far parts reach into the outer wall
        // Mid-wall outline: parts may reach this far and stay inside the wall
        const mx = A - ov, my = B - ov, mr = R_OUT - ov;
        const wallX = (y) => halfWidthAt(mx, my, mr, y);

        const xs = [], ys = []; // compartment edges (cavity walls and divider faces)
        for (let i = 0; i <= nx; i++) xs.push(-(A - t) + (2 * (A - t) * i) / nx);
        for (let j = 0; j <= ny; j++) ys.push(-(B - front) + ((2 * B - t - front) * j) / ny);
        const hd = DIVIDER / 2;

        for (let i = 1; i < nx; i++) {
            const x = xs[i];
            const reach = Math.min(halfWidthAt(my, mx, mr, x - hd), halfWidthAt(my, mx, mr, x + hd));
            box(mesh, x - hd, x + hd, -reach, reach, Z_FLOOR - 0.2, zDiv);
        }
        for (let j = 1; j < ny; j++) {
            const y = ys[j];
            const reach = Math.min(wallX(y - hd), wallX(y + hd));
            box(mesh, -reach, reach, y - hd, y + hd, Z_FLOOR - 0.2, zDiv);
        }

        for (let i = 0; i < nx; i++) {
            for (let j = 0; j < ny; j++) {
                // Cavity edges of this compartment, and how far each side may overlap
                const x0 = xs[i] + (i === 0 ? 0 : hd), x1 = xs[i + 1] - (i === nx - 1 ? 0 : hd);
                const y0 = ys[j] + (j === 0 ? 0 : hd), y1 = ys[j + 1] - (j === ny - 1 ? 0 : hd);
                // Ends that reach the outer side walls follow their rounded corners
                const end0 = i === 0 ? (y) => -wallX(y) : x0 - hd;
                const end1 = i === nx - 1 ? (y) => wallX(y) : x1 + hd;
                const depth = y1 - y0;

                // Finger scoop for rows past the first (the body has the first row's)
                const rs = scoop * Math.min(SCOOP_RATIO * (zTop - Z_FLOOR), 0.45 * depth);
                if (j > 0 && rs > 0.5) {
                    const zf = Z_FLOOR;
                    const poly = [[y0 - hd, zf - 0.2], [y0 + rs, zf - 0.2]]
                        .concat(arc([y0 + rs, zf + rs], rs, 1.5 * Math.PI, Math.PI, 24))
                        .concat([[y0 - hd, zf + rs]]);
                    prismX(mesh, poly, end0, end1);
                }

                if (o.tab !== "none" && (o.tabAll || (i === 0 && j === ny - 1))) {
                    labelTab(mesh, o, { x0: x0, x1: x1, y1: y1, end0: end0, end1: end1 }, j === ny - 1 ? ov : hd, depth, zTop);
                }
            }
        }
    }

    /* A label tab: a shelf hanging off the compartment's back (+y) wall, with
     * a 36-degree support filleted into the wall, and a fillet where a free
     * end meets the wall. Its top is level with the bottom of the lip. */
    function labelTab(mesh, o, c, ob, depth, zTop) {
        const yb = c.y1; // the back wall's inside face
        let dep = Math.min(TAB_DEPTH, depth * 0.6, (zTop - TAB_EDGE - Z_FLOOR - 4) / TAB_SLOPE);
        if (dep < 3) return;
        const alpha = Math.atan(TAB_SLOPE);
        const zInt = zTop - TAB_EDGE - dep * TAB_SLOPE; // where the support would meet the wall
        const r = TAB_FILLET, lt = r * Math.tan((Math.PI / 2 - alpha) / 2);
        const ctr = [yb - r, zInt - lt]; // center of the fillet under the tab
        const fillet = arc(ctr, r, Math.PI / 2 - alpha, 0, 10); // from the support down to the wall
        const zWall = zInt - lt;
        const poly = [[yb + ob, zTop], [yb - dep, zTop], [yb - dep, zTop - TAB_EDGE]].concat(fillet, [[yb + ob, zWall]]);

        // Underside height at y, for the end fillets to sit on
        const yT = fillet[0][0];
        function under(y) {
            if (y >= yb) return zWall;
            if (y > yT) {
                const dy = y - ctr[0];
                return ctr[1] + Math.sqrt(Math.max(0, r * r - dy * dy));
            }
            return zTop - TAB_EDGE - (y - (yb - dep)) * TAB_SLOPE;
        }

        const w = Math.min(clamp(o.tabWidth, 5, 400), c.x1 - c.x0);
        let a = c.x0, b = c.x1;
        if (o.tab === "left") b = c.x0 + w;
        else if (o.tab === "right") a = c.x1 - w;
        else if (o.tab === "center") { a = (c.x0 + c.x1 - w) / 2; b = a + w; }
        const freeA = a > c.x0 + 1e-6, freeB = b < c.x1 - 1e-6;
        prismX(mesh, poly, freeA ? a : c.end0, freeB ? b : c.end1);

        // Fillets where a free end meets the back wall
        const rf = TAB_FILLET;
        if (freeB && b + rf < c.x1) {
            prismZ(mesh, [[b - 0.3, yb + ob], [b - 0.3, yb - rf]].concat(arc([b + rf, yb - rf], rf, Math.PI, Math.PI / 2, 10), [[b + rf, yb + ob]]),
                (x, y) => under(y), zTop);
        }
        if (freeA && a - rf > c.x0) {
            prismZ(mesh, [[a + 0.3, yb + ob], [a + 0.3, yb - rf]].concat(arc([a - rf, yb - rf], rf, 0, Math.PI / 2, 10), [[a - rf, yb + ob]]),
                (x, y) => under(y), zTop);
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
                // Which of this cell's corners (in roundedRect order) are the plate's
                // own outside corners, which get rounded
                const right = i === gx - 1, left = i === 0, back = j === gy - 1, front = j === 0;
                const round = [right && back, left && back, left && front, right && front];
                // The opening: walking down its wall keeps the plate on the left
                const rings = sweep(mesh, cx, cy, h, h, PLATE_R, PLATE_PROFILE);
                squareAnnulus(mesh, rings[0], cx, cy, h, [0, 0, 1], round);
                squareAnnulus(mesh, rings[rings.length - 1], cx, cy, h, [0, 0, -1], round);

                // Outside walls on the plate's edges, split where the faces above meet
                // them; a rounded corner replaces the piece of wall at its end
                const s = h - PLATE_R; // straight part of the opening's sides (same at every inset)
                const ts = [-h, -s, s, h];
                const sides = [];
                // [outward normal, rounded at the -t end, rounded at the +t end]
                if (right) sides.push([[1, 0], round[3], round[0]]);
                if (left) sides.push([[-1, 0], round[2], round[1]]);
                if (back) sides.push([[0, 1], round[1], round[0]]);
                if (front) sides.push([[0, -1], round[2], round[3]]);
                sides.forEach(function (sd) {
                    const n = sd[0];
                    for (let k = 0; k < 3; k++) {
                        if ((k === 0 && sd[1]) || (k === 2 && sd[2])) continue;
                        const p = (tt, z) => n[0] ? [cx + n[0] * h, cy + tt, z] : [cx + tt, cy + n[1] * h, z];
                        const a = p(ts[k], 0), b = p(ts[k + 1], 0), c = p(ts[k + 1], top), d = p(ts[k], top);
                        mesh.triFacing(a, b, c, [n[0], n[1], 0]);
                        mesh.triFacing(a, c, d, [n[0], n[1], 0]);
                    }
                });
                // Rounded outside corners: a curved wall from the bottom to the top
                round.forEach(function (r, k) {
                    if (!r) return;
                    const o = roundedRect(cx, cy, h, h, PLATE_R, ARC_SEG).slice(k * (ARC_SEG + 1), (k + 1) * (ARC_SEG + 1));
                    const c = [cx + QUARTER_SIGNS[k][0] * s, cy + QUARTER_SIGNS[k][1] * s];
                    for (let m = 0; m < ARC_SEG; m++) {
                        const a = o[m], b = o[m + 1];
                        const out = [(a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1], 0];
                        mesh.triFacing([a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], top], out);
                        mesh.triFacing([a[0], a[1], 0], [b[0], b[1], top], [a[0], a[1], top], out);
                    }
                });
            }
        }
        return { mesh: mesh, size: [gx * PITCH, gy * PITCH, top], name: "gridfinity-baseplate-" + gx + "x" + gy };
    }

    // The flat face between a square cell outline and a rounded-rectangle ring
    // inside it (a ring from roundedRect, lifted to 3D). Corners flagged in
    // `round` follow the plate's rounded outside corner instead of the square.
    function squareAnnulus(mesh, ring, cx, cy, h, dir, round) {
        const seg = ARC_SEG, z = ring[0][2];
        const corners = [[cx + h, cy + h], [cx - h, cy + h], [cx - h, cy - h], [cx + h, cy - h]];
        // Project a point straight out to the square side in direction q
        const proj = (p, q) => q[0] !== 0 ? [cx + q[0] * h, p[1], z] : [p[0], cy + q[1] * h, z];
        const parts = [];
        for (let k = 0; k < 4; k++) {
            const arc = ring.slice(k * (seg + 1), (k + 1) * (seg + 1));
            const Q = [corners[k][0], corners[k][1], z];
            parts.push({ start: arc[0], end: arc[seg], pin: proj(arc[0], QUARTER[k]), pout: proj(arc[seg], QUARTER[(k + 1) % 4]) });
            if (round && round[k]) {
                // A strip between the opening's corner and the plate's rounded corner
                const o = roundedRect(cx, cy, h, h, PLATE_R, seg).slice(k * (seg + 1), (k + 1) * (seg + 1));
                for (let j = 0; j < seg; j++) {
                    const a = arc[j], b = arc[j + 1], c = [o[j + 1][0], o[j + 1][1], z], d = [o[j][0], o[j][1], z];
                    mesh.triFacing(a, b, c, dir);
                    mesh.triFacing(a, c, d, dir);
                }
                continue;
            }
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
