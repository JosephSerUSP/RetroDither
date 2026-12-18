"""Passes. The prototype implements one: palette_dither.

palette_dither: binarise alpha (index 0 = transparent), add an ordered (Bayer)
offset anchored to the output canvas origin, and map each opaque pixel to the
nearest colour of the recipe's locked palette (entries 1..N). Ordered dither is
position-locked and per-pixel, so it is registration-safe: identical input
pixels at the same output position always get the same index. Error diffusion
is not (error leaks from a recoloured region into shared ones); the plan doc
describes the registration-safe variant before it is allowed in a recipe.

All arithmetic is integer; ties go to the lowest palette index.
"""

from __future__ import annotations

import math
from fractions import Fraction

import numpy as np

BAYER = {
    "bayer2": [[0, 2], [3, 1]],
    "bayer4": [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]],
    "bayer8": [
        [0, 48, 12, 60, 3, 51, 15, 63], [32, 16, 44, 28, 35, 19, 47, 31],
        [8, 56, 4, 52, 11, 59, 7, 55], [40, 24, 36, 20, 43, 27, 39, 23],
        [2, 50, 14, 62, 1, 49, 13, 61], [34, 18, 46, 30, 33, 17, 45, 29],
        [10, 58, 6, 54, 9, 57, 5, 53], [42, 26, 38, 22, 41, 25, 37, 21]],
}
SPREAD = 64  # peak-to-peak offset in 0..255 units at amount 1 (as in index.html)


def dither_table(dither: dict) -> np.ndarray:
    """Integer offset per (y mod L, x mod L), mixing the recipe's ordered algorithms by weight."""
    algos = [a for a in dither["algorithms"] if a["type"] != "none"]
    amount = Fraction(str(dither.get("amount", 0)))
    sizes = [len(BAYER[a["type"]]) for a in algos] or [1]
    L = math.lcm(*sizes)
    total_w = sum(Fraction(str(a.get("weight", 1))) for a in dither["algorithms"]) or Fraction(1)
    tab = np.zeros((L, L), dtype=np.int64)
    for y in range(L):
        for x in range(L):
            off = Fraction(0)
            for a in algos:
                m = BAYER[a["type"]]
                n = len(m)
                unit = Fraction(2 * m[y % n][x % n] + 1 - n * n, 2 * n * n)  # in (-1/2, 1/2)
                off += Fraction(str(a.get("weight", 1))) / total_w * unit
            tab[y, x] = round(off * SPREAD * amount)
    return tab


def nearest(rgb: np.ndarray, palette: np.ndarray, metric: str) -> np.ndarray:
    """Index (0-based into `palette`) of the nearest colour for each pixel; rgb is (N, 3) int64."""
    if len(rgb) > 4096:  # bound memory: N x P x 3 int64
        return np.concatenate([nearest(rgb[i:i + 4096], palette, metric) for i in range(0, len(rgb), 4096)])
    d = rgb[:, None, :] - palette[None, :, :]
    if metric == "redmean":
        rmean = (rgb[:, None, 0] + palette[None, :, 0]) // 2
        dist = (((512 + rmean) * d[..., 0] ** 2) >> 8) + 4 * d[..., 1] ** 2 + (((767 - rmean) * d[..., 2] ** 2) >> 8)
    else:
        dist = (d ** 2).sum(-1)
    return np.argmin(dist, axis=1)  # argmin returns the first minimum: deterministic tie-break


def palette_dither(rgba: np.ndarray, recipe: dict) -> np.ndarray:
    """RGBA uint8 at canvas size -> index array uint8 (0 = transparent)."""
    h, w = rgba.shape[:2]
    tab = dither_table(recipe["dither"])
    L = tab.shape[0]
    off = np.tile(tab, (h // L + 1, w // L + 1))[:h, :w]
    rgb = np.clip(rgba[:, :, :3].astype(np.int64) + off[:, :, None], 0, 255).reshape(-1, 3)
    pal = np.array(recipe["_palette_rgb"][1:], dtype=np.int64)
    idx = (nearest(rgb, pal, recipe.get("color_distance", "redmean")) + 1).reshape(h, w)
    idx[rgba[:, :, 3] < recipe["alpha_threshold"]] = 0
    return idx.astype(np.uint8)


PASSES = {"palette_dither": palette_dither}
