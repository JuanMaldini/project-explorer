"""Dominant palette of an image, in CIELAB so distances match perception."""

from __future__ import annotations

import numpy as np
from PIL import Image

_D65 = np.array([0.95047, 1.0, 1.08883])
_M = np.array(
    [
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.0721750],
        [0.0193339, 0.1191920, 0.9503041],
    ]
)


def srgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """rgb: (..., 3) floats in 0..1 -> lab (..., 3)."""
    c = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    xyz = (c @ _M.T) / _D65
    f = np.where(xyz > (6 / 29) ** 3, np.cbrt(xyz), xyz / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack(
        [116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])],
        axis=-1,
    )


def hex_to_lab(value: str) -> np.ndarray:
    value = value.lstrip("#")
    rgb = np.array([int(value[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float64) / 255
    return srgb_to_lab(rgb)


def _kmeans(points: np.ndarray, k: int, iterations: int = 12, seed: int = 7):
    rng = np.random.default_rng(seed)
    # k-means++ seeding: spread-out starts give stable palettes.
    centers = [points[rng.integers(len(points))]]
    for _ in range(1, k):
        d = np.min(((points[:, None, :] - np.array(centers)[None]) ** 2).sum(-1), axis=1)
        total = d.sum()
        if total <= 0:
            break
        centers.append(points[rng.choice(len(points), p=d / total)])
    centers = np.array(centers)
    labels = np.zeros(len(points), dtype=np.int64)
    for _ in range(iterations):
        dist = ((points[:, None, :] - centers[None]) ** 2).sum(-1)
        labels = dist.argmin(1)
        moved = np.array(
            [points[labels == i].mean(0) if np.any(labels == i) else centers[i] for i in range(len(centers))]
        )
        if np.allclose(moved, centers, atol=0.5):
            centers = moved
            break
        centers = moved
    return centers, labels


class Palette:
    def __init__(self, taxonomy_colors: list[dict]):
        self.ids = [c["id"] for c in taxonomy_colors]
        self.labs = np.array([hex_to_lab(c["hex"]) for c in taxonomy_colors]) if taxonomy_colors else np.zeros((0, 3))

    def name_of(self, lab: np.ndarray) -> str:
        if not len(self.ids):
            return ""
        return self.ids[int(((self.labs - lab) ** 2).sum(-1).argmin())]

    def extract(self, image: Image.Image, k: int = 6) -> list[dict]:
        small = image.convert("RGB").resize((96, 96), Image.Resampling.BILINEAR)
        rgb = np.asarray(small, dtype=np.float64).reshape(-1, 3) / 255
        lab = srgb_to_lab(rgb)
        centers, labels = _kmeans(lab, k)
        counts = np.bincount(labels, minlength=len(centers)) / len(labels)

        # Merge clusters that ended up naming the same colour.
        merged: dict[str, dict] = {}
        for index in np.argsort(-counts):
            if counts[index] <= 0:
                continue
            name = self.name_of(centers[index])
            entry = merged.get(name)
            if entry is None:
                rgb_center = rgb[labels == index].mean(0)
                merged[name] = {
                    "name": name,
                    "ratio": float(counts[index]),
                    "lab": centers[index].tolist(),
                    "hex": "#" + "".join(f"{int(round(v * 255)):02x}" for v in np.clip(rgb_center, 0, 1)),
                }
            else:
                entry["ratio"] += float(counts[index])
        return sorted(merged.values(), key=lambda e: -e["ratio"])
