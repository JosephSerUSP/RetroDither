"""Registration QA gate for a converted variant set.

Passes when:
  1. every output has the same canvas, the one recorded in the set manifest;
  2. every member was produced with the one set transform and recipe hash, and
     its source still matches the recorded hash and size;
  3. for every pair of members, each output pixel whose source footprint is
     identical in both sources has the same palette index in both outputs.

(3) is the definition of "shared regions land on the same pixels". Footprints
come from the same exact area weights the converter uses, so the check knows
which source pixels feed each output pixel. Two source pixels count as equal
when their premultiplied RGBA is equal (fully transparent pixels are all equal).
The check does not trust the converter: it reads the PNGs back from disk.
"""

from __future__ import annotations

import hashlib
import itertools
import json
from pathlib import Path

import numpy as np

from . import pngio, transform


def _premult(rgba: np.ndarray) -> np.ndarray:
    a = rgba[:, :, 3:4].astype(np.int64)
    return np.concatenate([rgba[:, :, :3].astype(np.int64) * a, a], axis=2)


def check(set_dir: str | Path, out_dir: str | Path) -> dict:
    set_dir, out_dir = Path(set_dir), Path(out_dir)
    man = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    tr = transform.tr_from_json(man["transform"])
    cw, ch = tr["canvas"]
    errors: list[str] = []
    srcs, outs, names = [], [], []
    for m in man["members"]:
        sp, op = set_dir / m["source"], out_dir / m["output"]
        sb = sp.read_bytes()
        if hashlib.sha256(sb).hexdigest() != m["source_sha256"]:
            errors.append(f"{m['source']}: source changed since conversion")
        src = pngio.read_rgba(sp)
        if [src.shape[1], src.shape[0]] != tr["source_size"]:
            errors.append(f"{m['source']}: source canvas {src.shape[1]}x{src.shape[0]} != set {tr['source_size']}")
        out = pngio.read_indexed(op)
        if out.shape != (ch, cw):
            errors.append(f"{m['output']}: canvas {out.shape[1]}x{out.shape[0]} != set {cw}x{ch}")
        srcs.append(src); outs.append(out); names.append(m["source"])
    if not errors:
        from . import recipe as recipe_mod
        rec = recipe_mod.validate(man["recipe"])
        expect = transform.plan(rec, srcs[0].shape[1], srcs[0].shape[0], transform.set_bbox(srcs))
        if transform.tr_to_json(expect) != man["transform"]:
            errors.append("recorded transform is not the set transform recomputed from all members")
    pairs = []
    if not errors:
        Wx, _, Wy, _ = transform.weights_for(tr)
        Fy, Fx = (Wy > 0).astype(np.int64), (Wx > 0).astype(np.int64)
        pm = [_premult(s) for s in srcs]
        for i, j in itertools.combinations(range(len(srcs)), 2):
            diff = np.any(pm[i] != pm[j], axis=2).astype(np.int64)
            touched = (Fy @ diff @ Fx.T) > 0         # output pixels fed by any differing source pixel
            shared = ~touched
            bad = shared & (outs[i] != outs[j])
            pairs.append({"a": names[i], "b": names[j], "shared_px": int(shared.sum()),
                          "differing_px": int(touched.sum()), "mismatched_shared_px": int(bad.sum())})
            if bad.any():
                ys, xs = np.nonzero(bad)
                errors.append(f"{names[i]} vs {names[j]}: {int(bad.sum())} shared output pixels differ "
                              f"(first at x={int(xs[0])}, y={int(ys[0])})")
    return {"ok": not errors, "canvas": [cw, ch], "members": len(names), "pairs": pairs, "errors": errors}
