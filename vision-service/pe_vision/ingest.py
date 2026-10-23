"""One read of each original, everything else from local copies.

For every new or changed file: read the bytes once (read-only), hash them,
decode (JPEG/PNG/TIFF incl. 16-bit, CMYK, alpha), then write
  * a 512px thumbnail into the library (shared, for the grid), and
  * a 1536px preview into this PC's cache (for the models and the viewer),
plus a perceptual hash and the colour palette. The GPU stages only ever read
the local preview, so the server is touched once per file.
"""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps
from scipy.fft import dct

from .colors import Palette
from .library import Library
from .safe_io import read_source_bytes, safe_io

Image.MAX_IMAGE_PIXELS = None  # final renders are routinely 8k+

PREVIEW_SIZE = 1536
THUMB_SIZE = 512


@dataclass
class Ingested:
    hash: str
    width: int
    height: int
    phash: int
    colors: list[dict]


def _to_8bit_rgb(array: np.ndarray) -> Image.Image:
    data = np.asarray(array)
    if data.ndim == 3 and data.shape[0] in (3, 4) and data.shape[-1] not in (3, 4):
        data = np.moveaxis(data, 0, -1)
    if data.dtype != np.uint8:
        data = data.astype(np.float64)
        top = np.percentile(data, 99.9) if data.max() > 1.0 else 1.0
        data = np.clip(data / max(top, 1e-6), 0, 1) * 255
        data = data.astype(np.uint8)
    if data.ndim == 2:
        return Image.fromarray(data, "L").convert("RGB")
    if data.shape[-1] == 4:
        return _flatten(Image.fromarray(data, "RGBA"))
    return Image.fromarray(data[..., :3], "RGB")


def _flatten(image: Image.Image) -> Image.Image:
    """Renders with alpha go on white, the way they are usually presented."""
    background = Image.new("RGB", image.size, (255, 255, 255))
    background.paste(image, mask=image.getchannel("A"))
    return background


def decode(data: bytes, target: int = PREVIEW_SIZE) -> tuple[Image.Image, tuple[int, int]]:
    """Returns (RGB image no larger than ~2x target, original size)."""
    try:
        image = Image.open(io.BytesIO(data))
        size = image.size
        if image.format == "JPEG":
            # Lets libjpeg decode at 1/2, 1/4 or 1/8 scale: big speed-up for 8k renders.
            image.draft("RGB", (target, target))
        image = ImageOps.exif_transpose(image)
        if image.mode in ("RGBA", "LA", "PA") or (image.mode == "P" and "transparency" in image.info):
            image = _flatten(image.convert("RGBA"))
        elif image.mode in ("I;16", "I;16B", "I;16L", "I", "F"):
            image = _to_8bit_rgb(np.asarray(image))
        else:
            image = image.convert("RGB")
        return image, size
    except Exception:
        # 16-bit / float / compressed TIFFs Pillow cannot handle.
        import tifffile

        array = tifffile.imread(io.BytesIO(data))
        while array.ndim > 3:
            array = array[0]
        image = _to_8bit_rgb(array)
        return image, image.size


def _fit(image: Image.Image, size: int) -> Image.Image:
    if max(image.size) <= size:
        return image
    copy = image.copy()
    copy.thumbnail((size, size), Image.Resampling.LANCZOS)
    return copy


def _webp(image: Image.Image, quality: int) -> bytes:
    buffer = io.BytesIO()
    image.save(buffer, "WEBP", quality=quality, method=4)
    return buffer.getvalue()


def phash(image: Image.Image) -> int:
    """64-bit DCT perceptual hash, as a signed int so SQLite can store it."""
    gray = np.asarray(image.convert("L").resize((32, 32), Image.Resampling.LANCZOS), dtype=np.float64)
    coeffs = dct(dct(gray, axis=0, norm="ortho"), axis=1, norm="ortho")[:8, :8]
    # The DC term (overall brightness) is left out of the median.
    bits = (coeffs > np.median(coeffs.ravel()[1:])).ravel()
    value = 0
    for bit in bits:
        value = (value << 1) | int(bit)
    return value - (1 << 64) if value >= (1 << 63) else value


def hamming(a: int, b: int) -> int:
    return bin((a ^ b) & ((1 << 64) - 1)).count("1")


def ingest_file(library: Library, palette: Palette, path: str) -> Ingested:
    data = read_source_bytes(path)
    content_hash = hashlib.blake2b(data, digest_size=16).hexdigest()

    thumb_path = library.thumb_path(content_hash)
    preview_path = library.preview_path(content_hash)

    image, size = decode(data)
    del data
    preview = _fit(image, PREVIEW_SIZE)

    if not preview_path.exists():
        safe_io.write_bytes(preview_path, _webp(preview, 85))
    if not thumb_path.exists():
        safe_io.write_bytes(thumb_path, _webp(_fit(preview, THUMB_SIZE), 78))

    return Ingested(
        hash=content_hash,
        width=size[0],
        height=size[1],
        phash=phash(preview),
        colors=palette.extract(preview),
    )


def load_preview(library: Library, content_hash: str, source_path: str | None = None) -> Image.Image:
    """The local preview; rebuilt from the (read-only) original when this PC lacks it."""
    preview_path = library.preview_path(content_hash)
    if preview_path.exists():
        return Image.open(preview_path).convert("RGB")
    if not source_path:
        raise FileNotFoundError(preview_path)
    image, _ = decode(read_source_bytes(source_path))
    preview = _fit(image, PREVIEW_SIZE)
    safe_io.write_bytes(preview_path, _webp(preview, 85))
    return preview
