"""Verify the pixelpipe prototype end to end on a synthetic variant set.

Run from the repo root:  python -B scripts/verify_pixelpipe.py
Needs numpy and Pillow. Writes only to a temporary folder it deletes at the end
(pass --keep to keep it and print its path). Exit 0 = all checks pass.

Synthetic set (drawn here, deterministic, 256x256 source canvas):
  a_base     blob body, dark outline, eye
  b_recolour same shapes, body recoloured (green -> red)
  c_horn     base plus a horn that extends the bounding box upward

Checks:
  1. run twice into two folders -> identical PNG bytes and manifests
  2. registration gate passes on the set
  3. negative: shifting one output by 1 px makes the gate fail
  4. negative: converting a_base alone (per-file framing) gives another
     transform, and dropping that output into the set makes the gate fail
  5. the outputs are 8-bit indexed PNGs with index 0 transparent, 48x48
"""

from __future__ import annotations

import filecmp
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pixelpipe import cli, pngio, registration  # noqa: E402

RECIPE = ROOT / "recipes" / "example-small-monster.json"
N = 256


def draw_set(d: Path) -> None:
    yy, xx = np.mgrid[0:N, 0:N]
    body = ((xx - 128) / 70.0) ** 2 + ((yy - 160) / 55.0) ** 2 <= 1.0
    ring = (((xx - 128) / 78.0) ** 2 + ((yy - 160) / 63.0) ** 2 <= 1.0) & ~body
    shade = body & (yy > 175)
    eye = ((xx - 150) ** 2 + (yy - 145) ** 2) <= 9 ** 2
    horn = (yy >= 50) & (yy < 100) & (np.abs(xx - 110) <= (yy - 50) * 0.25) & ~body & ~ring

    def img(body_rgb, shade_rgb, with_horn=False):
        a = np.zeros((N, N, 4), np.uint8)
        a[ring] = (20, 16, 28, 255)
        a[body] = (*body_rgb, 255)
        a[shade] = (*shade_rgb, 255)
        a[eye] = (242, 240, 230, 255)
        if with_horn:
            a[horn] = (168, 151, 192, 255)
        return a

    green, dgreen = (79, 138, 60), (46, 90, 42)
    red, dred = (154, 58, 52), (90, 30, 36)
    Image.fromarray(img(green, dgreen), "RGBA").save(d / "a_base.png")
    Image.fromarray(img(red, dred), "RGBA").save(d / "b_recolour.png")
    Image.fromarray(img(green, dgreen, True), "RGBA").save(d / "c_horn.png")


def main() -> int:
    keep = "--keep" in sys.argv
    tmp = Path(tempfile.mkdtemp(prefix="pixelpipe-verify-"))
    fails: list[str] = []

    def ok(cond: bool, label: str) -> None:
        print(("PASS " if cond else "FAIL ") + label)
        if not cond:
            fails.append(label)

    try:
        sdir = tmp / "set"; sdir.mkdir()
        draw_set(sdir)
        o1, o2 = tmp / "out1", tmp / "out2"
        r1 = cli.run(str(RECIPE), str(sdir), str(o1))
        cli.run(str(RECIPE), str(sdir), str(o2))
        names = sorted(p.name for p in o1.iterdir())
        same = all(filecmp.cmp(o1 / n, o2 / n, shallow=False) for n in names)
        ok(same and len(names) == 4, "1 deterministic: two runs give byte-identical PNGs and manifest")
        print("     transform:", r1["transform"]["scale"], r1["transform"]["offset"], r1["transform"]["canvas"])

        rep = registration.check(sdir, o1)
        ok(rep["ok"], "2 registration gate passes on the set")
        for p in rep["pairs"]:
            print(f"     {p['a']} vs {p['b']}: shared {p['shared_px']} px, "
                  f"differing {p['differing_px']} px, mismatched shared {p['mismatched_shared_px']}")
        print("     " + "; ".join(rep["errors"]) if rep["errors"] else "", end="")

        o3 = tmp / "shifted"; shutil.copytree(o1, o3)
        idx = pngio.read_indexed(o3 / "b_recolour.png")
        pal = [tuple(c) for c in np.array(Image.open(o3 / "b_recolour.png").getpalette()[:17 * 3]).reshape(-1, 3)]
        pngio.write_indexed(o3 / "b_recolour.png", np.roll(idx, 1, axis=1), pal)
        ok(not registration.check(sdir, o3)["ok"], "3 negative: a 1 px shift fails the gate")

        solo = tmp / "solo_set"; solo.mkdir(); shutil.copy(sdir / "a_base.png", solo)
        rs = cli.run(str(RECIPE), str(solo), str(tmp / "solo_out"))
        o4 = tmp / "mixed"; shutil.copytree(o1, o4)
        shutil.copy(tmp / "solo_out" / "a_base.png", o4 / "a_base.png")
        base_tr = (r1["transform"]["scale"], r1["transform"]["offset"])
        solo_tr = (rs["transform"]["scale"], rs["transform"]["offset"])
        rep4 = registration.check(sdir, o4)
        ok(solo_tr != base_tr and not rep4["ok"],
           f"4 negative: per-file framing {solo_tr} != set {base_tr} and fails the gate")

        with Image.open(o1 / "a_base.png") as im:
            fmt_ok = im.mode == "P" and im.size == (48, 48) and im.info.get("transparency") == 0
        a = pngio.read_indexed(o1 / "a_base.png")
        ok(fmt_ok and a[0, 0] == 0 and (a > 0).any(), "5 output: 48x48 indexed PNG, index 0 transparent")
    finally:
        if keep:
            print("kept:", tmp)
        else:
            shutil.rmtree(tmp, ignore_errors=True)
    print("ALL PASS" if not fails else f"{len(fails)} FAILED")
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
