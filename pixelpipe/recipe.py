"""Recipe loading and validation.

A recipe is one JSON file per pack line. It fixes every choice that affects the
output, so the same recipe on the same sources reproduces the same bytes. The
prototype implements a subset of the format in docs/pixel-pipeline-plan.md;
fields the prototype does not implement are rejected, never silently ignored.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

RECIPE_VERSION = 1
IMPLEMENTED_PASSES = {"palette_dither"}
IMPLEMENTED_DITHER = {"none", "bayer2", "bayer4", "bayer8"}
ANCHORS = {"bottom-center", "center"}
SCALE_MODES = {"fit_set_bbox", "fixed"}
TOP_LEVEL = {"_doc", "recipe_version", "name", "target", "scale", "alpha_threshold",
             "palette", "color_distance", "dither", "passes"}


class RecipeError(ValueError):
    pass


def _hex(c: str) -> tuple[int, int, int]:
    s = c.lstrip("#")
    if len(s) != 6:
        raise RecipeError(f"palette colour {c!r} is not #RRGGBB")
    return int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)


def validate(r: dict) -> dict:
    """Check a parsed recipe and return a normalised copy (palette as RGB tuples)."""
    unknown = set(r) - TOP_LEVEL
    if unknown:
        raise RecipeError(f"unknown recipe fields: {sorted(unknown)}")
    if r.get("recipe_version") != RECIPE_VERSION:
        raise RecipeError(f"recipe_version must be {RECIPE_VERSION}")
    t = r["target"]
    tw, th = t["tiles"]
    if t["tile_px"] <= 0 or tw <= 0 or th <= 0:
        raise RecipeError("target.tile_px and target.tiles must be positive")
    if t.get("anchor", "bottom-center") not in ANCHORS:
        raise RecipeError(f"target.anchor must be one of {sorted(ANCHORS)}")
    sc = r["scale"]
    if sc["mode"] not in SCALE_MODES:
        raise RecipeError(f"scale.mode must be one of {sorted(SCALE_MODES)}")
    if sc["mode"] == "fixed" and not sc.get("source_px_per_output_px", 0) > 0:
        raise RecipeError("scale.mode 'fixed' needs source_px_per_output_px > 0")
    pal = r["palette"]
    if pal.get("transparent_index", 0) != 0:
        raise RecipeError("prototype requires palette.transparent_index == 0")
    colors = [_hex(c) for c in pal["colors"]]
    if not 2 <= len(colors) <= 256:
        raise RecipeError("palette needs 2..256 entries (index 0 is transparent)")
    if r.get("color_distance", "redmean") not in {"redmean", "euclidean"}:
        raise RecipeError("color_distance must be 'redmean' or 'euclidean'")
    d = r["dither"]
    algos = d["algorithms"]
    for a in algos:
        if a["type"] not in IMPLEMENTED_DITHER:
            raise RecipeError(f"dither type {a['type']!r} not implemented in the prototype "
                              f"(implemented: {sorted(IMPLEMENTED_DITHER)}); error diffusion "
                              f"needs the registration-safe variant in the plan")
    if not 0 <= d.get("amount", 0) <= 1:
        raise RecipeError("dither.amount must be in 0..1")
    for p in r["passes"]:
        if p not in IMPLEMENTED_PASSES:
            raise RecipeError(f"pass {p!r} not implemented in the prototype")
    out = dict(r)
    out["_palette_rgb"] = colors
    return out


def load(path: str | Path) -> tuple[dict, str]:
    """Load, validate and hash a recipe. Returns (recipe, sha256 of canonical JSON)."""
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    rec = validate(raw)
    return rec, recipe_hash(raw)


def recipe_hash(raw: dict) -> str:
    """Hash of the recipe's canonical JSON, excluding the free-text _doc field."""
    body = {k: v for k, v in raw.items() if k != "_doc"}
    canon = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canon.encode("ascii")).hexdigest()
