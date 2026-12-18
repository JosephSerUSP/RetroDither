"""Command line: convert a variant set with a recipe, or check its registration.

  python -m pixelpipe run   --recipe R.json --set SET_DIR --out OUT_DIR
  python -m pixelpipe check --set SET_DIR --out OUT_DIR

A variant set is a folder of PNGs (all members of one monster: base, recolours,
edits, part swaps) on the same source canvas. Members are processed in sorted
filename order with one transform. `run` writes one indexed PNG per member and
OUT_DIR/manifest.json (recipe, recipe hash, transform, hashes). `check` exits 1
if the registration gate fails. Both print JSON.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

from . import __version__, pngio, recipe as recipe_mod, registration, transform
from .passes import PASSES


def run(recipe_path: str, set_dir: str, out_dir: str) -> dict:
    rec, rhash = recipe_mod.load(recipe_path)
    raw = json.loads(Path(recipe_path).read_text(encoding="utf-8"))
    set_dir, out_dir = Path(set_dir), Path(out_dir)
    files = sorted(p for p in set_dir.iterdir() if p.suffix.lower() == ".png")
    if not files:
        raise SystemExit(f"no PNGs in {set_dir}")
    srcs = [pngio.read_rgba(p) for p in files]
    sizes = {s.shape[:2] for s in srcs}
    if len(sizes) != 1:
        raise SystemExit(f"variant set members differ in canvas size {sorted(sizes)}: "
                         "fix the sources; the pipeline never crops or pads per file")
    h, w = srcs[0].shape[:2]
    tr = transform.plan(rec, w, h, transform.set_bbox(srcs))   # once per set
    out_dir.mkdir(parents=True, exist_ok=True)
    members = []
    for p, src in zip(files, srcs):
        img = transform.resample(src, tr)
        idx = None
        for name in rec["passes"]:
            res = PASSES[name](img if idx is None else idx, rec)
            idx = res
        op = out_dir / (p.stem + ".png")
        png = pngio.write_indexed(op, idx, rec["_palette_rgb"])
        members.append({"source": p.name, "source_sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
                        "output": op.name, "png_sha256": hashlib.sha256(png).hexdigest(),
                        "pixel_hash": pngio.pixel_hash(idx, rec["_palette_rgb"])})
    man = {"_doc": "pixelpipe output manifest: one transform for the whole variant set. "
                   "Re-run with the same recipe and sources to reproduce byte-identical PNGs.",
           "tool": f"pixelpipe {__version__}", "recipe_sha256": rhash, "recipe": raw,
           "transform": transform.tr_to_json(tr), "members": members}
    (out_dir / "manifest.json").write_text(json.dumps(man, indent=1, sort_keys=True) + "\n",
                                           encoding="utf-8", newline="\n")
    return {"ok": True, "out": str(out_dir), "transform": man["transform"],
            "members": [{k: m[k] for k in ("output", "png_sha256")} for m in members]}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="pixelpipe", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="convert a variant set")
    r.add_argument("--recipe", required=True); r.add_argument("--set", required=True); r.add_argument("--out", required=True)
    c = sub.add_parser("check", help="registration gate for a converted set")
    c.add_argument("--set", required=True); c.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    if a.cmd == "run":
        res = run(a.recipe, a.set, a.out)
    else:
        res = registration.check(a.set, a.out)
    print(json.dumps(res, indent=1))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
