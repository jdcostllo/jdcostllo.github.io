/* Gridfinity geometry for gridfinity.html - plain JavaScript, no libraries.
 *
 * Builds Gridfinity bins and baseplates as triangle meshes, ready for the
 * preview and for STL export. There is no CAD kernel here: every shape is made
 * from a few simple building blocks.
 *
 *   - sweep:  a 2D profile (inset, height) swept around a rounded rectangle.
 *             The bin walls, stacking lip, base feet and baseplate openings
 *             are all sweeps, so their corners stay round at every height.
 *   - liner:  one per compartment. A solid filling the compartment's share of
 *             the bin's inside, with a rounded pocket swept into it: rounded
 *             corners, floor fillets and a finger scoop. Dividers are where
 *             neighbouring liners meet.
 *   - prism:  a 2D polygon pushed along x (label tabs) or z (the fillet at a
 *             label tab's end). A prism's ends can follow a curved wall.
 *   - caps:   flat faces, including a foot's bottom face with magnet holes
 *             cut in it (triangulated by ear clipping, below).
 *
 * Without boolean operations, extra parts (compartment liners, tabs, the feet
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
    const DIVIDER = 1.22; // divider wall thickness

    // Inside the bin, measured from a Gridfinity Rebuilt bin
    const LIP_FILLET = 2.4; // where the lip's 45-degree support meets the wall
    const FLOOR_FILLET = 2.8; // every edge of a pocket: floor, corners, scoop ends
    const SCOOP_WALL = 1.4; // extra front wall thickness above the finger scoop
    const SCOOP_RATIO = 0.5; // scoop radius per mm of height above the feet (18.625 mm at 6 units)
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

    /* A rounded rectangle from x0..x1, y0..y1 with its own radius at each
     * corner (in roundedRect order: +x+y, -x+y, -x-y, +x-y). A radius of 0
     * gives a square corner (its seg + 1 points all land on the corner). */
    function rectRing(x0, x1, y0, y1, radii, seg) {
        const pts = [];
        for (let k = 0; k < 4; k++) {
            const r = radii[k];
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
        magnets: "none", // holes | none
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

        // Body: outside walls, stacking lip and floor, in one sweep. Inside it,
        // each compartment gets a liner with its own rounded, filleted pocket.
        const A = (gx * PITCH) / 2 - GAP; // half sizes of the outside
        const B = (gy * PITCH) / 2 - GAP;
        const zTop = u * UNIT; // the height the bin is named for
        const zLiner = o.lip ? zTop : zTop - 0.1; // top of the liners (and dividers)
        mesh.solid();
        const rings = sweepLevels(mesh, A, B, R_OUT, bodyLevels(t, zTop, o.lip, solid));
        fanCap(mesh, rings[0], false);
        fanCap(mesh, rings[rings.length - 1], true);

        if (!solid) compartments(mesh, o, A, B, t, zTop, zLiner);

        const top = o.lip ? zTop + 3.55 : zTop;
        return { mesh: mesh, size: [2 * A, 2 * B, top], name: "gridfinity-bin-" + gx + "x" + gy + "x" + u };
    }

    /* The body's profile, as levels {z, ins: [right, back, left, front]}:
     * up the outside, over the rounded rim, down the inside of the stacking
     * lip and its filleted support, then down the inner wall to the floor.
     * Below the lip, the compartment liners make the surfaces you see, so
     * there the body's wall steps back 0.1 mm behind them, and its floor sits
     * 0.1 mm under theirs (no two solids share a face). */
    function bodyLevels(t, zTop, lip, solid) {
        const L = [];
        const add = (d, z) => L.push({ z: z, ins: [d, d, d, d] });
        add(0, Z_FEET_TOP);
        let jog;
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
            const zStart = zTop - 1.2;
            add(2.6, zStart);
            const sp = lipSupport(t, zStart);
            sp.zs.filter((z) => z < zStart - 1e-3 && z > sp.wallTop + 1e-3)
                .sort((a, b) => b - a)
                .forEach((z, i, zs) => { if (i === 0 || zs[i - 1] - z >= 1e-3) add(sp.d(z), z); });
            add(t, sp.wallTop);
            jog = sp.wallTop;
        } else {
            add(0, zTop);
            if (solid) return L;
            add(t, zTop);
            jog = zTop - 0.1; // the liners' top
            add(t, jog);
        }
        add(t - 0.1, jog - 0.1);
        add(t - 0.1, Z_FLOOR - 0.1);
        return L;
    }

    /* The lip's 45-degree support under its pocket, filleted into a wall of
     * thickness w, as the inset d(z) from the outside, from the bottom of the
     * pocket (zStart) down to wallTop, where it meets the wall. zs are the
     * heights where its curve needs points. */
    function lipSupport(w, zStart) {
        let support = null;
        if (w < 2.6) {
            const zInt = zStart - (2.6 - w); // where the support would meet the wall
            const tan = Math.tan(Math.PI / 8);
            const r = Math.min(LIP_FILLET, ((2.6 - w) * Math.SQRT2) / tan);
            const zB = zInt - r * tan; // fillet meets the wall
            support = { r: r, zB: zB, zA: zB + r * Math.SQRT1_2 };
        }
        // A wall thicker than the lip's pocket steps in under it with a 45-degree
        // chamfer (printable, and no flat ledge level with the pocket's bottom)
        const ledge = w > 2.6 ? zStart - (w - 2.6) : null;
        const wallTop = support ? support.zB : ledge !== null ? ledge : zStart;
        const zs = [];
        if (support) {
            zs.push(support.zA);
            for (let k = 0; k <= 6; k++) zs.push(support.zB + support.r * Math.sin(((Math.PI / 4) * k) / 6));
        }
        function d(z) {
            if (ledge !== null) return 2.6 + (zStart - z);
            if (z >= support.zA) return 2.6 - (zStart - z);
            const dz = z - support.zB;
            return w + support.r - Math.sqrt(Math.max(0, support.r * support.r - dz * dz));
        }
        return { d: d, zs: zs, wallTop: wallTop };
    }

    /* Compartments: one liner each (pocket, floor fillets, scoop), and label tabs.
     * The inside of the bin is split evenly; a divider is centered on each split.
     * Each compartment's cell runs from the middle of the outer wall, or from a
     * split (plus 0.01 mm, so neighbours overlap rather than touch). */
    function compartments(mesh, o, A, B, t, zTop, zLiner) {
        const ix = A - t, iy = B - t; // half sizes of the bin's inside
        // At least 4 mm per compartment
        const nx = Math.round(clamp(o.divX, 1, Math.max(1, Math.floor((2 * ix) / 4))));
        const ny = Math.round(clamp(o.divY, 1, Math.max(1, Math.floor((2 * iy) / 4))));
        const scoop = clamp(o.scoop, 0, 1);
        const hd = DIVIDER / 2, ov = t / 2, ovl = 0.01;
        const mr = R_OUT - ov; // mid-wall corner radius
        const wallX = (y) => halfWidthAt(A - ov, B - ov, mr, y);
        const zTab = zLiner - 0.01; // just under the divider tops, so no faces coincide

        const xs = [], ys = [];
        for (let i = 0; i <= nx; i++) xs.push(-ix + (2 * ix * i) / nx);
        for (let j = 0; j <= ny; j++) ys.push(-iy + (2 * iy * j) / ny);

        for (let i = 0; i < nx; i++) {
            for (let j = 0; j < ny; j++) {
                const outer = [i === nx - 1, j === ny - 1, i === 0, j === 0]; // right, back, left, front
                // The cell, from mid-wall or from just past a split
                const cell = {
                    x0: outer[2] ? -(A - ov) : xs[i] - ovl, x1: outer[0] ? A - ov : xs[i + 1] + ovl,
                    y0: outer[3] ? -(B - ov) : ys[j] - ovl, y1: outer[1] ? B - ov : ys[j + 1] + ovl,
                };
                // The pocket's walls, inset from the cell: half the outer wall, or half
                // a divider. The front wall thickens above the first row's finger
                // scoop; a scoop behind a divider starts right at its face.
                const base = outer.map((isOuter) => (isOuter ? ov : hd + ovl));
                if (scoop > 0 && outer[3]) base[3] += SCOOP_WALL;
                const w = cell.x1 - cell.x0 - base[0] - base[2], d = cell.y1 - cell.y0 - base[1] - base[3];
                const rf = Math.max(0, Math.min(FLOOR_FILLET, w / 2 - 0.5, d / 2 - 0.5));
                let rs = scoop * Math.min(SCOOP_RATIO * (zTop - Z_FEET_TOP), 0.5 * d, d - rf - 0.5, zLiner - Z_FLOOR - 1);
                if (rs < rf + 0.5) rs = 0;
                // Outer corners of the bin are rounded like the body; others are square
                const round = [outer[0] && outer[1], outer[1] && outer[2], outer[2] && outer[3], outer[3] && outer[0]].map((r) => (r ? mr : 0));
                liner(mesh, cell, round, base, rf, rs, zLiner);

                if (o.tab !== "none" && (o.tabAll || (i === 0 && j === ny - 1))) {
                    const c = {
                        x0: cell.x0 + base[2], x1: cell.x1 - base[0], y1: cell.y1 - base[1],
                        // Ends that reach the outer side walls follow their rounded corners
                        end0: outer[2] ? (y) => -wallX(y) : cell.x0 + ovl,
                        end1: outer[0] ? (y) => wallX(y) : cell.x1 - ovl,
                    };
                    labelTab(mesh, o, c, base[1] - (outer[1] ? 0 : ovl), d, zTab);
                }
            }
        }
    }

    /* A compartment liner: the cell (a rectangle, `round` giving each
     * corner's radius) from just under the floor up to zTop, with a pocket
     * swept down into it. The pocket's walls are inset `base` from the cell.
     *
     * Like Gridfinity Rebuilt, the pocket is a core rolled round by a ball of
     * radius `rho`: the core is a profile across y (floor, back wall, and a
     * front that is the finger scoop when rs > 0) pushed along x between flat
     * ends. Every point of the pocket's surface is rho from the core, so the
     * floor, the upright corners and the scoop all get the same fillet, and
     * where the scoop meets a side wall the fillet turns into a torus around
     * the scoop's axis: seen from above, those corners stretch along y where
     * the scoop slopes. (Rounding each level's corners by a circle instead
     * leaves a crease where the scoop runs into the side walls.) */
    function liner(mesh, cell, round, base, rho, rs, zTop) {
        const zf = Z_FLOOR, zb = Z_FLOOR - 0.3;
        const R = [rho, rho, rho, rs > rho ? rs : rho]; // each side's floor radius: right, back, left, front
        // How far a side sits in from its wall, at height z, where the pocket is
        // q from the core across y (a fillet of radius r about an axis along x)
        function inset(r, q, z) {
            const zc = zf + r;
            if (z >= zc) return rho - q;
            const k = r - rho + q, h = zc - z;
            return r - Math.sqrt(Math.max(0, k * k - h * h));
        }
        let zs = [zTop, zf];
        R.forEach(function (r, k) {
            const seg = k === 3 && rs > rho ? 24 : 12;
            for (let m = 0; m <= seg; m++) zs.push(zf + r * (1 - Math.cos(((Math.PI / 2) * m) / seg)));
        });
        zs = zs.filter((z) => z <= zTop && z >= zf).sort((a, b) => b - a)
            .filter((z, i, a) => i === 0 || a[i - 1] - z >= 1e-3);
        if (zs[zs.length - 1] !== zf) zs[zs.length - 1] = zf;

        const X0 = cell.x0 + base[2], X1 = cell.x1 - base[0];
        const Y0 = cell.y0 + base[3], Y1 = cell.y1 - base[1];
        const pocket = zs.map(function (z) {
            const h = Math.max(0, zf + rho - z); // depth into the floor fillet
            // The farthest a side reaches past the core: none on the floor, where
            // each corner closes to a point
            const D = z <= zf ? 0 : Math.sqrt(Math.max(0, rho * rho - h * h));
            const pts = [];
            for (let k = 0; k < 4; k++) {
                // Corner k runs from side k to side k + 1. Along it, dx is how far
                // the ball reaches past the core's end, q how far across y.
                for (let j = 0; j <= ARC_SEG; j++) {
                    const cs = cosSin(0, j, ARC_SEG);
                    const dx = D * (k % 2 === 0 ? cs[0] : cs[1]);
                    const q = Math.sqrt(Math.max(0, rho * rho - dx * dx));
                    const x = k === 0 || k === 3 ? X1 - (rho - dx) : X0 + (rho - dx);
                    const y = k < 2 ? Y1 - inset(R[1], q, z) : Y0 + inset(R[3], q, z);
                    pts.push([x, y, z]);
                }
            }
            return pts;
        });
        const ring = rectRing(cell.x0, cell.x1, cell.y0, cell.y1, round, ARC_SEG);
        const top = ring.map((p) => [p[0], p[1], zTop]), bot = ring.map((p) => [p[0], p[1], zb]);

        mesh.solid();
        const n = ring.length;
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            mesh.quad(bot[i], bot[j], top[j], top[i]); // outside
            mesh.quad(top[i], top[j], pocket[0][j], pocket[0][i]); // top, around the pocket
            for (let k = 0; k + 1 < pocket.length; k++) {
                mesh.quad(pocket[k][i], pocket[k][j], pocket[k + 1][j], pocket[k + 1][i]); // pocket walls
            }
        }
        fanCap(mesh, pocket[pocket.length - 1], true); // pocket floor
        fanCap(mesh, bot, false);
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

    // A baseplate is either a set number of grid units, or (fit: "drawer") as
    // many whole units as fit a drawer, with padding filling the rest. alignX
    // and alignY say where the grid sits in the drawer, as a percent from -100
    // (against the left / front) through 0 (centered) to 100 (against the
    // right / back). Clearance comes off every side of the drawer.
    const MAX_PLATE = 30;

    function baseplate(opts) {
        const o = Object.assign({ gridX: 3, gridY: 3, fit: "grid", drawerX: 175, drawerY: 150, clearance: 0.5, alignX: 0, alignY: 0 }, opts);
        let gx, gy;
        const pad = { left: 0, right: 0, front: 0, back: 0 };
        if (o.fit === "drawer") {
            const c = clamp(o.clearance, 0, 10);
            const w = clamp(o.drawerX, 1, 2000) - 2 * c, d = clamp(o.drawerY, 1, 2000) - 2 * c;
            gx = clamp(Math.floor(w / PITCH + 1e-9), 1, MAX_PLATE);
            gy = clamp(Math.floor(d / PITCH + 1e-9), 1, MAX_PLATE);
            [pad.left, pad.right] = splitPad(w - gx * PITCH, o.alignX);
            [pad.front, pad.back] = splitPad(d - gy * PITCH, o.alignY);
        } else {
            gx = Math.round(clamp(o.gridX, 1, MAX_PLATE));
            gy = Math.round(clamp(o.gridY, 1, MAX_PLATE));
        }
        const padded = pad.left || pad.right || pad.front || pad.back;

        // The whole plate is centered on the origin; the grid sits inside it.
        // Pads are rounded to 1/1024 mm so every coordinate below is exact and
        // cells and padding meet at identical points.
        const W = gx * PITCH + pad.left + pad.right, D = gy * PITCH + pad.front + pad.back;
        const L = -W / 2 + pad.left, F = -D / 2 + pad.front;
        const cellX = (i) => L + PITCH / 2 + i * PITCH;
        const cellY = (j) => F + PITCH / 2 + j * PITCH;

        const name = "gridfinity-baseplate-" + gx + "x" + gy + (padded ? "-" + mm(W) + "x" + mm(D) + "mm" : "");
        const model = {
            size: [W, D, PLATE_HEIGHT],
            name: name,
            grid: [gx, gy],
            gridOrigin: [L, F], // a corner of the grid, for the preview's grid lines
            pad: pad,
        };

        const whole = { i0: 0, i1: gx - 1, j0: 0, j1: gy - 1 };
        if (!(o.split && o.bedX > 0 && o.bedY > 0)) {
            model.mesh = platePiece(new Mesh(), whole, gx, gy, cellX, cellY, pad);
            return model;
        }

        // Split to fit a print bed: cut along grid lines into columns and rows
        // that each fit the bed, then lay the pieces out with a gap between
        // them for the preview. Each piece is also kept on its own, centered
        // on the origin, for its own STL.
        const cols = splitLine(gx, pad.left, pad.right, o.bedX);
        const rows = splitLine(gy, pad.front, pad.back, o.bedY);
        const GAP_VIEW = 10;
        const pieces = [];
        const all = new Mesh();
        const n = cols.length * rows.length;
        let fits = true;
        rows.forEach(function (row, r) {
            cols.forEach(function (col, c) {
                const b = { i0: col[0], i1: col[1], j0: row[0], j1: row[1] };
                const mesh = platePiece(new Mesh(), b, gx, gy, cellX, cellY, pad);
                // The piece's outline in plate coordinates
                const x0 = cellX(b.i0) - PITCH / 2 - (b.i0 === 0 ? pad.left : 0);
                const x1 = cellX(b.i1) + PITCH / 2 + (b.i1 === gx - 1 ? pad.right : 0);
                const y0 = cellY(b.j0) - PITCH / 2 - (b.j0 === 0 ? pad.front : 0);
                const y1 = cellY(b.j1) + PITCH / 2 + (b.j1 === gy - 1 ? pad.back : 0);
                const shift = [GAP_VIEW * (c - (cols.length - 1) / 2), GAP_VIEW * (r - (rows.length - 1) / 2)];
                const mid = [(x0 + x1) / 2, (y0 + y1) / 2];
                const size = [x1 - x0, y1 - y0, PLATE_HEIGHT];
                if (size[0] > o.bedX + 1e-6 || size[1] > o.bedY + 1e-6) fits = false;
                all.solid();
                translateInto(all, mesh, shift[0], shift[1]);
                pieces.push({
                    mesh: translateInto(new Mesh(), mesh, -mid[0], -mid[1]),
                    size: size,
                    at: [mid[0] + shift[0], mid[1] + shift[1]], // its center in the preview
                    name: name + "-piece-" + (pieces.length + 1) + "of" + n,
                });
            });
        });
        model.mesh = all;
        model.plateSize = model.size; // the whole plate, put back together
        model.size = [W + GAP_VIEW * (cols.length - 1), D + GAP_VIEW * (rows.length - 1), PLATE_HEIGHT];
        model.gridOrigin = null; // the gaps break up the grid, so the preview leaves it out
        model.pieces = pieces;
        model.split = { cols: cols.length, rows: rows.length, fits: fits };
        return model;
    }

    /* Cut a row of n grid units into runs that each fit `limit` mm, using as
     * few runs as possible and keeping the longest one as short as it can be.
     * The first run carries padLo and the last padHi. Returns [first, last]
     * unit indices for each run. If even one unit with its padding is too
     * long, that run is left too long (the caller reports it). */
    function splitLine(n, padLo, padHi, limit) {
        const len = (a, b) => (b - a) * PITCH + (a === 0 ? padLo : 0) + (b === n ? padHi : 0); // units a..b-1
        for (let k = 1; k < n; k++) {
            const r = runs(k, n, len);
            if (r.every((run) => len(run[0], run[1] + 1) <= limit + 1e-6)) return r;
        }
        return runs(n, n, len);
    }

    // Units 0..n-1 split into k runs, with the longest run as short as it
    // can be. len(a, b) is the length of units a..b-1.
    function runs(k, n, len) {
        // cost[kk][b]: the shortest longest run over units 0..b-1 in kk runs;
        // cut[kk][b]: where that split's last run starts
        const cost = [[0].concat(new Array(n).fill(Infinity))], cut = [[]];
        for (let kk = 1; kk <= k; kk++) {
            const c = new Array(n + 1).fill(Infinity), w = new Array(n + 1).fill(-1);
            for (let b = kk; b <= n; b++) {
                for (let a = kk - 1; a < b; a++) {
                    const v = Math.max(cost[kk - 1][a], len(a, b));
                    if (v < c[b]) { c[b] = v; w[b] = a; }
                }
            }
            cost.push(c);
            cut.push(w);
        }
        const out = [];
        for (let kk = k, b = n; kk > 0; kk--) {
            const a = cut[kk][b];
            out.unshift([a, b - 1]);
            b = a;
        }
        return out;
    }

    // Copy a mesh's triangles into `into`, moved across by (dx, dy)
    function translateInto(into, mesh, dx, dy) {
        const t = mesh.tris;
        for (let i = 0; i < t.length; i += 3) into.tris.push(t[i] + dx, t[i + 1] + dy, t[i + 2]);
        return into;
    }

    /* One piece of baseplate: the cells i0..i1 by j0..j1 (b), with the
     * plate's padding on whichever of its sides are the plate's outside
     * edges. Sides inside the plate are cuts: they get a plain straight wall
     * and square corners, so neighbouring pieces butt together. */
    function platePiece(mesh, b, gx, gy, cellX, cellY, platePad) {
        mesh.solid(); // each piece is one solid
        const h = PITCH / 2, top = PLATE_HEIGHT;
        const cut = { left: b.i0 > 0, right: b.i1 < gx - 1, front: b.j0 > 0, back: b.j1 < gy - 1 };
        const pad = {
            left: cut.left ? 0 : platePad.left,
            right: cut.right ? 0 : platePad.right,
            front: cut.front ? 0 : platePad.front,
            back: cut.back ? 0 : platePad.back,
        };

        for (let i = b.i0; i <= b.i1; i++) {
            for (let j = b.j0; j <= b.j1; j++) {
                const cx = cellX(i), cy = cellY(j);
                // Which sides of this cell are the piece's outside edges (no
                // padding there), and which corners (in roundedRect order) are the
                // plate's own outside corners, which get rounded; corners on a
                // cut stay square
                const right = i === b.i1 && !pad.right, left = i === b.i0 && !pad.left;
                const back = j === b.j1 && !pad.back, front = j === b.j0 && !pad.front;
                const rR = right && !cut.right, rL = left && !cut.left, rB = back && !cut.back, rF = front && !cut.front;
                const round = [rR && rB, rL && rB, rL && rF, rR && rF];
                // The opening: walking down its wall keeps the plate on the left
                const rings = sweep(mesh, cx, cy, h, h, PLATE_R, PLATE_PROFILE);
                squareAnnulus(mesh, rings[0], cx, cy, h, [0, 0, 1], round);
                squareAnnulus(mesh, rings[rings.length - 1], cx, cy, h, [0, 0, -1], round);

                // Outside walls on the piece's edges, split where the faces above meet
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
                        const a = p(ts[k], 0), bb = p(ts[k + 1], 0), c = p(ts[k + 1], top), d = p(ts[k], top);
                        mesh.triFacing(a, bb, c, [n[0], n[1], 0]);
                        mesh.triFacing(a, c, d, [n[0], n[1], 0]);
                    }
                });
                // Rounded outside corners: a curved wall from the bottom to the top
                round.forEach(function (r, k) {
                    if (!r) return;
                    const o = roundedRect(cx, cy, h, h, PLATE_R, ARC_SEG).slice(k * (ARC_SEG + 1), (k + 1) * (ARC_SEG + 1));
                    const c = [cx + QUARTER_SIGNS[k][0] * s, cy + QUARTER_SIGNS[k][1] * s];
                    for (let m = 0; m < ARC_SEG; m++) {
                        const a = o[m], bb = o[m + 1];
                        const out = [(a[0] + bb[0]) / 2 - c[0], (a[1] + bb[1]) / 2 - c[1], 0];
                        mesh.triFacing([a[0], a[1], 0], [bb[0], bb[1], 0], [bb[0], bb[1], top], out);
                        mesh.triFacing([a[0], a[1], 0], [bb[0], bb[1], top], [a[0], a[1], top], out);
                    }
                });
            }
        }
        if (pad.left || pad.right || pad.front || pad.back) {
            // Square corners wherever a cut meets the padding: [left-front,
            // right-front, right-back, left-back]
            const square = [cut.left || cut.front, cut.right || cut.front, cut.right || cut.back, cut.left || cut.back];
            paddingRing(mesh, b.i1 - b.i0 + 1, b.j1 - b.j0 + 1, (i) => cellX(b.i0 + i), (j) => cellY(b.j0 + j), pad, top, square);
        }
        return mesh;
    }

    function mm(v) {
        return String(Math.round(v * 10) / 10);
    }

    // Share out the space left over beside the grid, as [low side, high side]
    // (left and right, or front and back). align is a percent: -100 puts the
    // grid against the low side, so all the padding goes on the high side.
    const ALIGN_WORDS = { left: -100, front: -100, center: 0, right: 100, back: 100 }; // older designs

    function splitPad(extra, align) {
        if (typeof align === "string" && align in ALIGN_WORDS) align = ALIGN_WORDS[align];
        const t = (clamp(align, -100, 100) + 100) / 200; // share on the low side
        const q = (v) => Math.round(v * 1024) / 1024;
        const total = q(Math.max(0, extra));
        let lo = q(total * t), hi = total - lo;
        // Leave no slivers of padding a hundredth of a millimetre thick
        if (lo < 0.01) lo = 0;
        if (hi < 0.01) hi = 0;
        return [lo, hi];
    }

    /* The padding: a flat ring between the grid's edge and the plate's outside
     * edge, as thick as the plate. It is a list of [inner, outer] point pairs
     * walked counter-clockwise around the grid. Inner points are on the grid's
     * edge, at every point where a cell's top face meets that edge, so the ring
     * and the cells share edges exactly. Each outer point is its inner point
     * pushed straight out to the plate's edge; at each grid corner one inner
     * point fans out to the plate's rounded corner. Where a side has no
     * padding the pairs collapse to single points, make no faces, and the
     * cells' own walls are the outside wall there. square: corners (left-front,
     * right-front, right-back, left-back) that stay square, where a piece of a
     * split plate was cut. */
    function paddingRing(mesh, gx, gy, cellX, cellY, pad, top, square) {
        const h = PITCH / 2, s = h - PLATE_R;
        const L = cellX(0) - h, R = cellX(gx - 1) + h, F = cellY(0) - h, B = cellY(gy - 1) + h;
        const OL = L - pad.left, OR = R + pad.right, OF = F - pad.front, OB = B + pad.back;
        const mid = [(OL + OR) / 2, (OF + OB) / 2];
        const sq = square || [false, false, false, false];

        // Points along the grid's edge between its corners, as the cells make them
        function along(cell, n) {
            const pts = [];
            for (let i = 0; i < n; i++) {
                const c = cell(i);
                if (i) pts.push(c - h);
                pts.push(c - s, c + s);
            }
            return pts;
        }
        const xs = along(cellX, gx), ys = along(cellY, gy);

        const pairs = [];
        // A grid corner (cx, cy), with the plate's outside to the (sx, sy) side
        // and pads px across x and py across y. xFirst: the walk reaches it
        // along the side that faces x (the left or right side).
        function corner(cx, cy, sx, sy, px, py, xFirst, sq) {
            const C = [cx, cy];
            const r = Math.min(PLATE_R, Math.max(px, py));
            if (r === 0) { pairs.push([C, C]); return; }
            const ox = cx + sx * px, oy = cy + sy * py; // the square corner
            if (sq) {
                // On a cut one pad is 0, so some of these points are the same
                const pts = [];
                [[cx, oy], [ox, oy], [ox, cy]].forEach(function (p) {
                    const last = pts[pts.length - 1];
                    if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
                });
                if (xFirst) pts.reverse();
                pts.forEach((p) => pairs.push([C, p]));
                return;
            }
            const ac = [ox - sx * r, oy - sy * r]; // center of the rounded corner
            const pts = [];
            if (r <= px) pts.push([cx, oy]); // on the y-facing side, level with the grid's corner
            for (let j = 0; j <= ARC_SEG; j++) {
                // From the y-facing side round to the x-facing side
                const t = (j / ARC_SEG) * (Math.PI / 2);
                const sn = j === ARC_SEG ? 1 : Math.sin(t), cs = j === ARC_SEG ? 0 : Math.cos(t);
                pts.push([ac[0] + sx * r * sn, ac[1] + sy * r * cs]);
            }
            if (r <= py) pts.push([ox, cy]); // on the x-facing side, level with the grid's corner
            if (xFirst) pts.reverse();
            pts.forEach((p) => pairs.push([C, p]));
        }

        corner(L, F, -1, -1, pad.left, pad.front, true, sq[0]);
        xs.forEach((x) => pairs.push([[x, F], [x, OF]]));
        corner(R, F, 1, -1, pad.right, pad.front, false, sq[1]);
        ys.forEach((y) => pairs.push([[R, y], [OR, y]]));
        corner(R, B, 1, 1, pad.right, pad.back, true, sq[2]);
        xs.slice().reverse().forEach((x) => pairs.push([[x, B], [x, OB]]));
        corner(L, B, -1, 1, pad.left, pad.back, false, sq[3]);
        ys.slice().reverse().forEach((y) => pairs.push([[L, y], [OL, y]]));

        const flat = (p) => p[0][0] === p[1][0] && p[0][1] === p[1][1];
        const at = (p, z) => [p[0], p[1], z];
        for (let k = 0; k < pairs.length; k++) {
            const a = pairs[k], b = pairs[(k + 1) % pairs.length];
            // Top and bottom faces
            [[top, [0, 0, 1]], [0, [0, 0, -1]]].forEach(function (f) {
                const z = f[0];
                mesh.triFacing(at(a[0], z), at(b[0], z), at(b[1], z), f[1]);
                mesh.triFacing(at(a[0], z), at(b[1], z), at(a[1], z), f[1]);
            });
            // Outside wall, unless a cell's wall is already there
            if (flat(a) && flat(b)) continue;
            const p = a[1], q = b[1];
            const out = [q[1] - p[1], p[0] - q[0], 0];
            if (out[0] * ((p[0] + q[0]) / 2 - mid[0]) + out[1] * ((p[1] + q[1]) / 2 - mid[1]) < 0) {
                out[0] = -out[0];
                out[1] = -out[1];
            }
            mesh.triFacing(at(p, 0), at(q, 0), at(q, top), out);
            mesh.triFacing(at(p, 0), at(q, top), at(p, top), out);
        }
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

    // The STL files a model downloads as: one per piece of a split baseplate,
    // otherwise just the one
    function files(model) {
        return model.pieces ? model.pieces.map((p) => ({ name: p.name, mesh: p.mesh })) : [{ name: model.name, mesh: model.mesh }];
    }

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

    const api = { bin: bin, baseplate: baseplate, toSTL: toSTL, files: files, BIN_DEFAULTS: BIN_DEFAULTS, _triangulate: triangulate };
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.Gridfinity = api;
})(typeof self !== "undefined" ? self : this);
