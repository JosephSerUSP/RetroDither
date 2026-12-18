"""Set-wide placement and exact area resampling.

One transform is computed per variant set and applied unchanged to every member:
    output_x = s * source_x + tx,   output_y = s * source_y + ty
with s, tx, ty exact rationals (fractions.Fraction). Nothing here looks at a
single member on its own: the bounding box is the union over the whole set.

Resampling is an area (box-coverage) filter. Each output pixel's value depends
only on the source pixels its square covers (its *footprint*). Weights are exact
overlaps, quantised to integers once, and all sums run in int64, so the result
is bit-for-bit reproducible. The registration check reuses the same weights to
know which source pixels feed which output pixel.
"""

from __future__ import annotations

import math
from fractions import Fraction

import numpy as np

WEIGHT_Q = 4096  # quantisation of a full source-pixel overlap (2**12)


def set_bbox(members: list[np.ndarray]) -> tuple[int, int, int, int]:
    """Union bounding box (x0, y0, x1, y1), exclusive end, of alpha > 0 over all members."""
    mask = np.zeros(members[0].shape[:2], dtype=bool)
    for m in members:
        mask |= m[:, :, 3] > 0
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        raise ValueError("variant set is fully transparent")
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def plan(recipe: dict, src_w: int, src_h: int, bbox: tuple[int, int, int, int]) -> dict:
    """Compute the set transform from the recipe and the union bbox."""
    t = recipe["target"]
    cw, ch = t["tile_px"] * t["tiles"][0], t["tile_px"] * t["tiles"][1]
    m = t.get("margin_px", 0)
    x0, y0, x1, y1 = bbox
    bw, bh = x1 - x0, y1 - y0
    sc = recipe["scale"]
    if sc["mode"] == "fit_set_bbox":
        s = min(Fraction(cw - 2 * m, bw), Fraction(ch - 2 * m, bh))
    else:
        s = 1 / Fraction(str(sc["source_px_per_output_px"]))
    # Place the set bbox; offsets snapped to whole output pixels (the grid offset).
    tx = math.floor(Fraction(cw, 2) - s * Fraction(x0 + x1, 2) + Fraction(1, 2))
    if t.get("anchor", "bottom-center") == "bottom-center":
        ty = math.floor((ch - m) - s * y1 + Fraction(1, 2))
    else:
        ty = math.floor(Fraction(ch, 2) - s * Fraction(y0 + y1, 2) + Fraction(1, 2))
    return {"canvas": [cw, ch], "source_size": [src_w, src_h], "set_bbox": list(bbox),
            "scale": s, "offset": [tx, ty]}


def axis_weights(n_out: int, n_src: int, s: Fraction, t: int) -> tuple[np.ndarray, np.ndarray]:
    """Quantised overlap weights W[n_out, n_src] and each output's nominal full weight.

    Output pixel j covers source interval [(j - t)/s, (j + 1 - t)/s). The nominal
    weight counts the whole interval, including any part outside the source
    canvas (which is transparent), so edge pixels fade correctly.
    """
    W = np.zeros((n_out, n_src), dtype=np.int64)
    full = np.zeros(n_out, dtype=np.int64)
    for j in range(n_out):
        a, b = (j - t) / s, (j + 1 - t) / s
        for i in range(math.floor(a), math.ceil(b)):
            ov = min(b, Fraction(i + 1)) - max(a, Fraction(i))
            q = math.floor(ov * WEIGHT_Q)
            full[j] += q
            if 0 <= i < n_src and q > 0:
                W[j, i] = q
    return W, full


def weights_for(tr: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    (cw, ch), (sw, sh) = tr["canvas"], tr["source_size"]
    Wx, fx = axis_weights(cw, sw, tr["scale"], tr["offset"][0])
    Wy, fy = axis_weights(ch, sh, tr["scale"], tr["offset"][1])
    return Wx, fx, Wy, fy


def resample(rgba: np.ndarray, tr: dict) -> np.ndarray:
    """Area-resample one member with the set transform. Returns RGBA uint8 at canvas size."""
    Wx, fx, Wy, fy = weights_for(tr)
    a = rgba[:, :, 3].astype(np.int64)
    A = Wy @ a @ Wx.T                                  # alpha-weighted coverage
    full = np.outer(fy, fx)
    out = np.zeros((len(fy), len(fx), 4), dtype=np.uint8)
    out[:, :, 3] = np.clip((A + full // 2) // np.maximum(full, 1), 0, 255)
    safe = np.maximum(A, 1)
    for c in range(3):
        num = Wy @ (a * rgba[:, :, c].astype(np.int64)) @ Wx.T
        out[:, :, c] = np.where(A > 0, (num + safe // 2) // safe, 0)
    return out


def tr_to_json(tr: dict) -> dict:
    """Transform with the rational scale written as a string, for the manifest."""
    d = dict(tr)
    d["scale"] = str(tr["scale"])
    return d


def tr_from_json(d: dict) -> dict:
    t = dict(d)
    t["scale"] = Fraction(d["scale"])
    return t
