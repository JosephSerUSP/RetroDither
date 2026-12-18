"""pixelpipe: deterministic, non-generative batch conversion of HD art into pixel art.

Prototype of the batch path described in docs/pixel-pipeline-plan.md. It works on
a *variant set* (a folder of same-canvas PNGs of one monster) and applies one
set-wide transform, one locked palette and one dither rule to every member, so
variants stay registered pixel for pixel.

Modules:
  recipe.py        load and validate a recipe JSON; canonical recipe hash
  transform.py     set-wide bbox, scale and grid offset; exact area-resample weights
  passes.py        the passes (prototype: palette_dither only)
  registration.py  the registration QA gate
  pngio.py         PNG read (Pillow) and a deterministic indexed-PNG writer
  cli.py           `python -m pixelpipe run|check`
"""

__version__ = "0.1.0"
