"""PNG input and deterministic indexed-PNG output.

Reading uses Pillow and always returns RGBA uint8. Writing does not use Pillow:
a hand-rolled writer emits only IHDR, PLTE, tRNS, IDAT and IEND with fixed
filter (none) and fixed zlib level, so bytes depend only on the pixels, the
palette and the zlib build. The manifest also records a pixel hash that does
not depend on zlib at all.
"""

from __future__ import annotations

import hashlib
import struct
import zlib
from pathlib import Path

import numpy as np
from PIL import Image


def read_rgba(path: str | Path) -> np.ndarray:
    with Image.open(path) as im:
        return np.array(im.convert("RGBA"), dtype=np.uint8)


def read_indexed(path: str | Path) -> np.ndarray:
    """Read a paletted PNG's index array (no colour conversion)."""
    with Image.open(path) as im:
        if im.mode != "P":
            raise ValueError(f"{path}: expected an indexed (mode P) PNG, got {im.mode}")
        return np.array(im, dtype=np.uint8)


def _chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_indexed(path: str | Path, idx: np.ndarray, palette: list[tuple[int, int, int]],
                  transparent_index: int = 0) -> bytes:
    """Write an 8-bit paletted PNG with one fully transparent index. Returns the bytes."""
    h, w = idx.shape
    plte = bytes(c for rgb in palette for c in rgb)
    trns = bytes([255] * transparent_index + [0])  # entries after this one default to opaque
    raw = b"".join(b"\x00" + idx[y].astype(np.uint8).tobytes() for y in range(h))
    png = (b"\x89PNG\r\n\x1a\n"
           + _chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0))
           + _chunk(b"PLTE", plte)
           + _chunk(b"tRNS", trns)
           + _chunk(b"IDAT", zlib.compress(raw, 9))
           + _chunk(b"IEND", b""))
    Path(path).write_bytes(png)
    return png


def pixel_hash(idx: np.ndarray, palette: list[tuple[int, int, int]]) -> str:
    """zlib-independent hash of the index array, its shape and the palette."""
    h = hashlib.sha256()
    h.update(struct.pack(">II", *idx.shape))
    h.update(idx.astype(np.uint8).tobytes())
    h.update(bytes(c for rgb in palette for c in rgb))
    return h.hexdigest()
