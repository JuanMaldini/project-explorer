"""Zero-shot taxonomy tags from SigLIP embeddings.

SigLIP's own sigmoid is calibrated for short captions and stays near zero for
descriptive prompts, so scores here are a softmax *within each group* (which
label fits best), gated by the best raw cosine of the group (does the group
apply at all: a desk on a white background has no "space").

Calibrated on real renders from the server: interiors reach a group cosine of
~0.07-0.15, studio product shots ~0.02-0.05.
"""

from __future__ import annotations

import numpy as np

from .taxonomy import Taxonomy

# Minimum best-cosine for a group to apply to an image. A taxonomy group can
# override it with "minCos".
MIN_COS = {
    "setting": 0.03,
    "time": 0.03,
    "space": 0.08,
    "style": 0.05,
    "material": 0.06,
    "lighting": 0.04,
    "objects": 0.08,
}
DEFAULT_MIN_COS = 0.05
KEEP = 0.05          # softmax below which a label is not stored at all

# "Present" (filters, facets, auto-tags): single-answer groups need a clear
# winner; multi-label groups accept any label holding a real share.
SINGLE_MIN = 0.5
MULTI_MIN = 0.25


class ZeroShot:
    def __init__(self, siglip, taxonomy: Taxonomy):
        self.siglip = siglip
        self.taxonomy = taxonomy
        self.groups = []
        for group_id, meta in taxonomy.groups.items():
            items = taxonomy.group_items(group_id)
            if not items:
                continue
            group_raw = (taxonomy.raw.get("groups") or {}).get(group_id) or {}
            if group_raw.get("source") == "meta":
                continue  # computed from file data, not by SigLIP
            self.groups.append(
                (
                    group_id,
                    meta["multi"],
                    items,
                    siglip.embed_texts([i.prompt for i in items]),
                    float(group_raw.get("minCos", MIN_COS.get(group_id, DEFAULT_MIN_COS))),
                )
            )

    def score(self, image_vecs: np.ndarray) -> list[list[tuple[str, str, float]]]:
        """Per image: [(group, label, score)] worth storing."""
        out: list[list[tuple[str, str, float]]] = [[] for _ in range(len(image_vecs))]
        for group_id, _multi, items, text_vecs, min_cos in self.groups:
            cos = image_vecs @ text_vecs.T
            soft = self.siglip.softmax(image_vecs, text_vecs)
            for row in range(len(image_vecs)):
                if cos[row].max() < min_cos:
                    continue
                top = int(soft[row].argmax())
                for index, item in enumerate(items):
                    value = float(soft[row][index])
                    if index == top or value >= KEEP:
                        out[row].append((group_id, item.id, value))
        return out

    def present(self, scored: list[tuple[str, str, float]], per_group: int = 4) -> list[tuple[str, str, float]]:
        """The subset shown as tags: winners of single groups, strong labels of multi groups."""
        multi = {g: m for g, m, *_ in self.groups}
        by_group: dict[str, list] = {}
        for group, label, value in scored:
            minimum = MULTI_MIN if multi.get(group) else SINGLE_MIN
            if value >= minimum:
                by_group.setdefault(group, []).append((group, label, value))
        result = []
        for entries in by_group.values():
            result += sorted(entries, key=lambda e: -e[2])[:per_group]
        return result
