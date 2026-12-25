#!/usr/bin/env python3
"""Convert STEP AP214 B-Rep CAD files (base.step + top_plate.step) into a compact
WebGL-ready triangulated JSON mesh for the CanSat ground-station 3D attitude viewer.

Uses only Python stdlib + numpy + scipy.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

import numpy as np
from scipy.interpolate import BSpline
from scipy.spatial import Delaunay


def parse_step_entities(path: Path) -> dict[int, tuple[str, str]]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    data = raw.split("DATA;", 1)[1].split("ENDSEC;", 1)[0]
    flat = re.sub(r"\s+", " ", data)
    ents: dict[int, tuple[str, str]] = {}
    for m in re.finditer(r"#(\d+)\s*=\s*([A-Z0-9_]+)\s*\((.*?)\)\s*;", flat):
        ents[int(m.group(1))] = (m.group(2), m.group(3).strip())
    return ents


def split_top_level(s: str) -> list[str]:
    parts: list[str] = []
    cur: list[str] = []
    depth = 0
    in_str = False
    for ch in s:
        if ch == "'":
            in_str = not in_str
            cur.append(ch)
        elif not in_str:
            if ch == "(":
                depth += 1
                cur.append(ch)
            elif ch == ")":
                depth -= 1
                cur.append(ch)
            elif ch == "," and depth == 0:
                parts.append("".join(cur).strip())
                cur = []
            else:
                cur.append(ch)
        else:
            cur.append(ch)
    if cur:
        parts.append("".join(cur).strip())
    return parts


def parse_ref(s: str) -> int:
    return int(s.strip().lstrip("#"))


def parse_ref_list(s: str) -> list[int]:
    s = s.strip()
    if s.startswith("(") and s.endswith(")"):
        s = s[1:-1].strip()
    if not s:
        return []
    return [parse_ref(x) for x in split_top_level(s)]


def parse_float_list(s: str) -> list[float]:
    s = s.strip()
    if s.startswith("(") and s.endswith(")"):
        s = s[1:-1].strip()
    if not s:
        return []
    return [float(x) for x in split_top_level(s)]


def parse_int_list(s: str) -> list[int]:
    s = s.strip()
    if s.startswith("(") and s.endswith(")"):
        s = s[1:-1].strip()
    if not s:
        return []
    return [int(x) for x in split_top_level(s)]


def point_in_poly_2d(pt: np.ndarray, poly: np.ndarray) -> bool:
    x, y = float(pt[0]), float(pt[1])
    n = len(poly)
    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = float(poly[i, 0]), float(poly[i, 1])
        xj, yj = float(poly[j, 0]), float(poly[j, 1])
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-18) + xi):
            inside = not inside
        j = i
    return inside


def signed_area_2d(poly: np.ndarray) -> float:
    x = poly[:, 0]
    y = poly[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def best_angle_branch(thetas: np.ndarray) -> tuple[np.ndarray, bool]:
    """Choose [-pi, pi] or [0, 2*pi] whichever avoids wrapping jump for a partial arc."""
    th_a = np.arctan2(np.sin(thetas), np.cos(thetas))
    th_b = th_a % (2.0 * math.pi)
    if np.ptp(th_b) < np.ptp(th_a) - 0.1:
        return th_b, True
    return th_a, False


class StepTessellator:
    def __init__(self, path: Path) -> None:
        self.ents = parse_step_entities(path)
        self._pts: dict[int, np.ndarray] = {}
        self._dirs: dict[int, np.ndarray] = {}
        for eid, (etype, args) in self.ents.items():
            if etype == "CARTESIAN_POINT":
                p = split_top_level(args)[1]
                self._pts[eid] = np.array(parse_float_list(p), dtype=float)
            elif etype == "DIRECTION":
                p = split_top_level(args)[1]
                v = np.array(parse_float_list(p), dtype=float)
                n = np.linalg.norm(v)
                self._dirs[eid] = v / n if n > 0 else v

    def get_axis2(self, eid: int) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        etype, args = self.ents[eid]
        assert etype == "AXIS2_PLACEMENT_3D", etype
        parts = split_top_level(args)
        origin = self._pts[parse_ref(parts[1])]
        z_dir = self._dirs[parse_ref(parts[2])]
        x_dir = self._dirs[parse_ref(parts[3])]
        z_dir = z_dir / np.linalg.norm(z_dir)
        x_dir = x_dir - np.dot(x_dir, z_dir) * z_dir
        x_dir = x_dir / np.linalg.norm(x_dir)
        y_dir = np.cross(z_dir, x_dir)
        return origin, x_dir, y_dir, z_dir

    def get_vertex(self, eid: int) -> np.ndarray:
        etype, args = self.ents[eid]
        assert etype == "VERTEX_POINT", etype
        return self._pts[parse_ref(split_top_level(args)[1])]

    def sample_edge_curve(self, ec_id: int, forward: bool, arc_segs: int = 36) -> list[np.ndarray]:
        etype, args = self.ents[ec_id]
        assert etype == "EDGE_CURVE", etype
        parts = split_top_level(args)
        v_start = self.get_vertex(parse_ref(parts[1]))
        v_end = self.get_vertex(parse_ref(parts[2]))
        geom_id = parse_ref(parts[3])
        same_sense = parts[4].strip() == ".T."

        gtype, gargs = self.ents[geom_id]
        p0, p1 = (v_start, v_end) if forward else (v_end, v_start)

        if gtype == "LINE":
            dist = float(np.linalg.norm(p1 - p0))
            steps = max(1, min(8, int(dist / 20.0)))
            return [p0 + (p1 - p0) * (i / steps) for i in range(steps + 1)]

        if gtype == "CIRCLE":
            gparts = split_top_level(gargs)
            origin, x_dir, y_dir, _ = self.get_axis2(parse_ref(gparts[1]))
            radius = float(gparts[2])

            def ang(pt: np.ndarray) -> float:
                d = pt - origin
                return math.atan2(float(np.dot(d, y_dir)), float(np.dot(d, x_dir)))

            a_start = ang(v_start)
            a_end = ang(v_end)
            closed = np.linalg.norm(v_start - v_end) < 1e-4

            if closed:
                sweep = 2.0 * math.pi if same_sense else -2.0 * math.pi
            else:
                if same_sense:
                    sweep = (a_end - a_start) % (2.0 * math.pi)
                    if sweep < 1e-6:
                        sweep = 2.0 * math.pi
                else:
                    sweep = -((a_start - a_end) % (2.0 * math.pi))
                    if abs(sweep) < 1e-6:
                        sweep = -2.0 * math.pi

            steps = max(4, int(round(abs(sweep) / (2.0 * math.pi) * arc_segs)))
            angles = np.linspace(a_start, a_start + sweep, steps + 1)
            pts = [origin + radius * (math.cos(a) * x_dir + math.sin(a) * y_dir) for a in angles]
            if not forward:
                pts.reverse()
            return pts

        if gtype == "B_SPLINE_CURVE_WITH_KNOTS":
            gparts = split_top_level(gargs)
            deg = int(gparts[1])
            ctrl_ids = parse_ref_list(gparts[2])
            ctrl = np.array([self._pts[i] for i in ctrl_ids], dtype=float)
            mults = parse_int_list(gparts[6])
            knots_u = parse_float_list(gparts[7])
            knots: list[float] = []
            for kv, mv in zip(knots_u, mults):
                knots.extend([kv] * mv)
            spl = BSpline(np.array(knots), ctrl, deg)
            ts = np.linspace(knots[deg], knots[-deg - 1], 12)
            pts = [spl(t) for t in ts]
            if np.linalg.norm(pts[0] - p0) > np.linalg.norm(pts[-1] - p0):
                pts.reverse()
            return pts

        return [p0, p1]

    def sample_loop(self, bound_id: int, arc_segs: int = 36) -> tuple[bool, np.ndarray]:
        btype, bargs = self.ents[bound_id]
        bparts = split_top_level(bargs)
        loop_id = parse_ref(bparts[1])
        bound_ori = bparts[2].strip() == ".T."
        ltype, largs = self.ents[loop_id]
        assert ltype == "EDGE_LOOP", ltype
        oe_ids = parse_ref_list(split_top_level(largs)[1])

        loop_pts: list[np.ndarray] = []
        for oe_id in oe_ids:
            oetype, oeargs = self.ents[oe_id]
            assert oetype == "ORIENTED_EDGE", oetype
            oparts = split_top_level(oeargs)
            ec_id = parse_ref(oparts[3])
            oe_ori = oparts[4].strip() == ".T."
            pts = self.sample_edge_curve(ec_id, forward=oe_ori, arc_segs=arc_segs)
            if loop_pts and np.linalg.norm(pts[0] - loop_pts[-1]) < 1e-3:
                pts = pts[1:]
            loop_pts.extend(pts)

        if len(loop_pts) > 1 and np.linalg.norm(loop_pts[0] - loop_pts[-1]) < 1e-3:
            loop_pts.pop()

        if not bound_ori:
            loop_pts.reverse()

        is_outer = btype == "FACE_OUTER_BOUND"
        return is_outer, np.array(loop_pts, dtype=float)

    def _triangulate_2d(
        self,
        outer_2d: np.ndarray,
        holes_2d: list[np.ndarray],
        extra_pts: list[np.ndarray],
        lift_fn: Any,
        expected_normal_fn: Any,
    ) -> list[tuple[np.ndarray, np.ndarray, np.ndarray]]:
        all_parts = [outer_2d] + [h for h in holes_2d if len(h) >= 3]
        if extra_pts:
            all_parts.append(np.array(extra_pts, dtype=float))
        pts_cat = np.vstack(all_parts)

        uniq: list[np.ndarray] = []
        for p in pts_cat:
            if not any(np.linalg.norm(p - q) < 1e-4 for q in uniq):
                uniq.append(p)
        if len(uniq) < 3:
            return []
        pts_arr = np.array(uniq, dtype=float)

        try:
            tri = Delaunay(pts_arr)
        except Exception:
            return []

        tris_3d: list[tuple[np.ndarray, np.ndarray, np.ndarray]] = []
        for simplex in tri.simplices:
            p0, p1, p2 = pts_arr[simplex[0]], pts_arr[simplex[1]], pts_arr[simplex[2]]
            area = abs(0.5 * ((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1])))
            if area < 1e-6:
                continue
            centroid = (p0 + p1 + p2) / 3.0
            if not point_in_poly_2d(centroid, outer_2d):
                continue
            if any(point_in_poly_2d(centroid, h) for h in holes_2d):
                continue

            v0 = lift_fn(p0)
            v1 = lift_fn(p1)
            v2 = lift_fn(p2)
            n = np.cross(v1 - v0, v2 - v0)
            if np.linalg.norm(n) < 1e-8:
                continue
            exp_n = expected_normal_fn(centroid, (v0 + v1 + v2) / 3.0)
            if np.dot(n, exp_n) < 0:
                v1, v2 = v2, v1
            tris_3d.append((v0, v1, v2))
        return tris_3d

    def tessellate(self, arc_segs: int = 36) -> list[tuple[np.ndarray, np.ndarray, np.ndarray]]:
        all_tris: list[tuple[np.ndarray, np.ndarray, np.ndarray]] = []

        for _eid, (etype, args) in self.ents.items():
            if etype != "ADVANCED_FACE":
                continue
            parts = split_top_level(args)
            bound_ids = parse_ref_list(parts[1])
            surf_id = parse_ref(parts[2])
            same_sense = parts[3].strip() == ".T."
            stype, sargs = self.ents[surf_id]

            if stype == "PLANE":
                origin, x_dir, y_dir, z_dir = self.get_axis2(parse_ref(split_top_level(sargs)[1]))
                face_n = z_dir if same_sense else -z_dir

                loops_2d: list[np.ndarray] = []
                for bid in bound_ids:
                    _, pts3 = self.sample_loop(bid, arc_segs=arc_segs)
                    if len(pts3) < 3:
                        continue
                    rel = pts3 - origin
                    loops_2d.append(np.column_stack([rel @ x_dir, rel @ y_dir]))

                if not loops_2d:
                    continue
                loops_2d.sort(key=lambda arr: abs(signed_area_2d(arr)), reverse=True)
                outer = loops_2d[0]
                holes = loops_2d[1:]

                all_tris.extend(
                    self._triangulate_2d(
                        outer,
                        holes,
                        [],
                        lambda uv: origin + uv[0] * x_dir + uv[1] * y_dir,
                        lambda _uv, _p: face_n,
                    )
                )

            elif stype in ("CYLINDRICAL_SURFACE", "CONICAL_SURFACE"):
                sparts = split_top_level(sargs)
                origin, x_dir, y_dir, z_dir = self.get_axis2(parse_ref(sparts[1]))
                radius = float(sparts[2])
                semi_angle = float(sparts[3]) if stype == "CONICAL_SURFACE" else 0.0
                r_scale = max(1.0, radius)

                def to_tz(pts3: np.ndarray) -> np.ndarray:
                    rel = pts3 - origin
                    zs = rel @ z_dir
                    xs = rel @ x_dir
                    ys = rel @ y_dir
                    return np.column_stack([np.arctan2(ys, xs), zs])

                def lift_rev(uv_scaled: np.ndarray) -> np.ndarray:
                    th = float(uv_scaled[0]) / r_scale
                    z = float(uv_scaled[1])
                    r = radius + z * math.tan(semi_angle)
                    return origin + z * z_dir + r * (math.cos(th) * x_dir + math.sin(th) * y_dir)

                def rev_normal(uv_scaled: np.ndarray, _p: np.ndarray) -> np.ndarray:
                    th = float(uv_scaled[0]) / r_scale
                    radial = math.cos(th) * x_dir + math.sin(th) * y_dir
                    n = radial * math.cos(semi_angle) - z_dir * math.sin(semi_angle)
                    return n if same_sense else -n

                sampled = [self.sample_loop(bid, arc_segs=arc_segs) for bid in bound_ids]
                sampled = [(o, lp) for o, lp in sampled if len(lp) >= 3]
                if not sampled:
                    continue

                # Case A: Clean full 360-degree cylinder/cone between two flat circles
                if len(sampled) == 2:
                    tz0 = to_tz(sampled[0][1])
                    tz1 = to_tz(sampled[1][1])
                    z0, z1 = float(np.mean(tz0[:, 1])), float(np.mean(tz1[:, 1]))
                    if abs(z1 - z0) > 1e-3 and np.ptp(tz0[:, 1]) < 0.2 and np.ptp(tz1[:, 1]) < 0.2:
                        thetas = np.linspace(0.0, 2.0 * math.pi, arc_segs + 1)
                        for i in range(arc_segs):
                            a0, a1 = thetas[i], thetas[i + 1]
                            v00 = lift_rev(np.array([a0 * r_scale, z0]))
                            v10 = lift_rev(np.array([a1 * r_scale, z0]))
                            v11 = lift_rev(np.array([a1 * r_scale, z1]))
                            v01 = lift_rev(np.array([a0 * r_scale, z1]))
                            mid_n = rev_normal(np.array([((a0 + a1) / 2.0) * r_scale, (z0 + z1) / 2.0]), v00)
                            for tri_v in [(v00, v10, v11), (v00, v11, v01)]:
                                n = np.cross(tri_v[1] - tri_v[0], tri_v[2] - tri_v[0])
                                if np.dot(n, mid_n) < 0:
                                    tri_v = (tri_v[0], tri_v[2], tri_v[1])
                                all_tris.append(tri_v)
                        continue

                # Identify outer loop vs hole loops
                outer_candidates = [lp for is_o, lp in sampled if is_o]
                outer_3d = outer_candidates[0] if outer_candidates else sampled[0][1]
                hole_3ds = [lp for is_o, lp in sampled if lp is not outer_3d]

                outer_tz = to_tz(outer_3d)
                # Detect full 360-degree cylinder with cutouts (spans ~2*pi in both branches)
                th_a = np.arctan2(np.sin(outer_tz[:, 0]), np.cos(outer_tz[:, 0]))
                th_b = th_a % (2.0 * math.pi)
                is_full_360 = (np.ptp(th_a) > 5.5) and (np.ptp(th_b) > 5.5)

                if is_full_360:
                    z_min, z_max = float(outer_tz[:, 1].min()), float(outer_tz[:, 1].max())
                    # Build clean rectangular outer boundary in [-pi, +pi] x [z_min, z_max]
                    th_steps = np.linspace(-math.pi, math.pi, arc_segs + 1)
                    z_steps = np.linspace(z_min, z_max, 5)
                    rect_pts: list[list[float]] = []
                    for th in th_steps[:-1]:
                        rect_pts.append([th * r_scale, z_min])
                    for zv in z_steps[:-1]:
                        rect_pts.append([math.pi * r_scale, zv])
                    for th in th_steps[::-1][:-1]:
                        rect_pts.append([th * r_scale, z_max])
                    for zv in z_steps[::-1][:-1]:
                        rect_pts.append([-math.pi * r_scale, zv])
                    outer_s = np.array(rect_pts, dtype=float)

                    holes_s: list[np.ndarray] = []
                    for h3 in hole_3ds:
                        htz = to_tz(h3)
                        hth, _ = best_angle_branch(htz[:, 0])
                        # Shift into [-pi, pi] if needed
                        if np.mean(hth) > math.pi:
                            hth -= 2.0 * math.pi
                        holes_s.append(np.column_stack([hth * r_scale, htz[:, 1]]))

                    extra: list[np.ndarray] = []
                    for th in np.linspace(-math.pi, math.pi, arc_segs + 1)[1:-1]:
                        for zv in np.linspace(z_min, z_max, 5)[1:-1]:
                            pt = np.array([th * r_scale, zv])
                            if not any(point_in_poly_2d(pt, h) for h in holes_s):
                                extra.append(pt)

                    all_tris.extend(self._triangulate_2d(outer_s, holes_s, extra, lift_rev, rev_normal))
                else:
                    th_chosen, use_2pi = best_angle_branch(outer_tz[:, 0])
                    outer_s = np.column_stack([th_chosen * r_scale, outer_tz[:, 1]])
                    holes_s = []
                    for h3 in hole_3ds:
                        htz = to_tz(h3)
                        hth = (htz[:, 0] % (2.0 * math.pi)) if use_2pi else np.arctan2(np.sin(htz[:, 0]), np.cos(htz[:, 0]))
                        holes_s.append(np.column_stack([hth * r_scale, htz[:, 1]]))

                    th_min, th_max = float(th_chosen.min()), float(th_chosen.max())
                    z_min, z_max = float(outer_tz[:, 1].min()), float(outer_tz[:, 1].max())
                    n_th = max(2, int(round((th_max - th_min) / (2.0 * math.pi) * arc_segs)))
                    extra = []
                    if n_th >= 2:
                        for th in np.linspace(th_min, th_max, n_th + 1)[1:-1]:
                            for zv in np.linspace(z_min, z_max, 4)[1:-1]:
                                pt = np.array([th * r_scale, zv])
                                if point_in_poly_2d(pt, outer_s) and not any(point_in_poly_2d(pt, h) for h in holes_s):
                                    extra.append(pt)

                    all_tris.extend(self._triangulate_2d(outer_s, holes_s, extra, lift_rev, rev_normal))

            elif stype == "B_SPLINE_SURFACE_WITH_KNOTS":
                sparts = split_top_level(sargs)
                u_deg = int(sparts[1])
                v_deg = int(sparts[2])
                grid_str = sparts[3].strip()
                if grid_str.startswith("(") and grid_str.endswith(")"):
                    grid_str = grid_str[1:-1].strip()
                row_strs = split_top_level(grid_str)
                ctrl_grid = np.array(
                    [[self._pts[i] for i in parse_ref_list(r)] for r in row_strs],
                    dtype=float,
                )
                u_mults = parse_int_list(sparts[8])
                v_mults = parse_int_list(sparts[9])
                u_knots_u = parse_float_list(sparts[10])
                v_knots_u = parse_float_list(sparts[11])
                u_knots = [kv for kv, mv in zip(u_knots_u, u_mults) for _ in range(mv)]
                v_knots = [kv for kv, mv in zip(v_knots_u, v_mults) for _ in range(mv)]

                uk = np.array(u_knots, dtype=float)
                vk = np.array(v_knots, dtype=float)
                nu, nv = 6, 6
                us = np.linspace(uk[u_deg], uk[-u_deg - 1], nu)
                vs = np.linspace(vk[v_deg], vk[-v_deg - 1], nv)

                pts_grid = np.zeros((nu, nv, 3), dtype=float)
                for j, vv in enumerate(vs):
                    row_pts = np.array([BSpline(vk, ctrl_grid[r_i], v_deg)(vv) for r_i in range(ctrl_grid.shape[0])])
                    u_spl = BSpline(uk, row_pts, u_deg)
                    for i, uu in enumerate(us):
                        pts_grid[i, j] = u_spl(uu)

                for i in range(nu - 1):
                    for j in range(nv - 1):
                        v00, v10 = pts_grid[i, j], pts_grid[i + 1, j]
                        v11, v01 = pts_grid[i + 1, j + 1], pts_grid[i, j + 1]
                        if not same_sense:
                            all_tris.append((v00, v11, v10))
                            all_tris.append((v00, v01, v11))
                        else:
                            all_tris.append((v00, v10, v11))
                            all_tris.append((v00, v11, v01))

        return all_tris


def build_assembled_mesh(base_step: Path, top_step: Path, out_json: Path) -> dict[str, Any]:
    base_tris = StepTessellator(base_step).tessellate(arc_segs=36)
    top_tris = StepTessellator(top_step).tessellate(arc_segs=36)

    # Convert into dashboard local coordinates where +Y is UP (satellite top):
    # base.step has cylinder axis along +Z (Z in [-8, 100]) -> map (x, y, z) -> (x, z, -y).
    def map_base(p: np.ndarray) -> np.ndarray:
        return np.array([p[0], p[2], -p[1]], dtype=float)

    # top_plate.step has axis along +Y (Y in [0, 3], radius 50 mm).
    # Seat it cleanly at the top rim (Y = 98.5..101.5 mm) so the orange top plate is unmistakable.
    def map_top(p: np.ndarray) -> np.ndarray:
        return np.array([p[0], p[1] + 98.5, p[2]], dtype=float)

    mapped_base = [(map_base(a), map_base(b), map_base(c)) for a, b, c in base_tris]
    mapped_top = [(map_top(a), map_top(b), map_top(c)) for a, b, c in top_tris]

    all_verts = np.array([v for tri in (mapped_base + mapped_top) for v in tri], dtype=float)
    center = (all_verts.min(axis=0) + all_verts.max(axis=0)) / 2.0
    extent = float(np.max(all_verts.max(axis=0) - all_verts.min(axis=0)))
    scale = 2.0 / extent

    def pack_flat(tris: list[tuple[np.ndarray, np.ndarray, np.ndarray]]) -> dict[str, list[float]]:
        positions: list[float] = []
        normals: list[float] = []
        for a, b, c in tris:
            a2 = (a - center) * scale
            b2 = (b - center) * scale
            c2 = (c - center) * scale
            n = np.cross(b2 - a2, c2 - a2)
            nl = float(np.linalg.norm(n))
            if nl < 1e-7:
                continue
            n = n / nl
            nx, ny, nz = round(float(n[0]), 4), round(float(n[1]), 4), round(float(n[2]), 4)
            for v in (a2, b2, c2):
                positions.extend([round(float(v[0]), 4), round(float(v[1]), 4), round(float(v[2]), 4)])
                normals.extend([nx, ny, nz])
        return {"pos": positions, "norm": normals}

    base_flat = pack_flat(mapped_base)
    top_flat = pack_flat(mapped_top)

    mesh = {
        "meta": {
            "base_triangles": len(base_flat["pos"]) // 9,
            "top_triangles": len(top_flat["pos"]) // 9,
            "top_y": round(float((all_verts[:, 1].max() - center[1]) * scale), 4),
            "bot_y": round(float((all_verts[:, 1].min() - center[1]) * scale), 4),
        },
        "base": base_flat,
        "top": top_flat,
    }
    out_json.write_text(json.dumps(mesh, separators=(",", ":")), encoding="utf-8")
    return mesh


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    mesh = build_assembled_mesh(
        root / "cad" / "base.step",
        root / "cad" / "top_plate.step",
        root / "static" / "cansat_model.json",
    )
    print("Generated static/cansat_model.json:", mesh["meta"])
