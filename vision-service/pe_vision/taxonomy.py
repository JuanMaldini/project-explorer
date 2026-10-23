"""The editable vocabulary in `<library>/config/taxonomy.json`.

Groups with a `prompt` per item are classified zero-shot by SigLIP. The
`objects` group is matched against Florence-2 detections through `aliases`,
and also scored by SigLIP as a backup for small objects the detector misses.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass


@dataclass(frozen=True)
class Item:
    group: str
    id: str
    es: str
    prompt: str
    aliases: tuple[str, ...]


class Taxonomy:
    def __init__(self, raw: dict):
        self.raw = raw or {}
        self.groups: dict[str, dict] = {}
        self.items: list[Item] = []
        for group_id, group in (self.raw.get("groups") or {}).items():
            self.groups[group_id] = {"label": group.get("label", group_id), "multi": bool(group.get("multi"))}
            for entry in group.get("items") or []:
                aliases = tuple(a.lower().strip() for a in entry.get("aliases") or [] if a.strip())
                prompt = entry.get("prompt") or (
                    f"an interior render with a {aliases[0]}" if aliases else entry.get("es", entry["id"])
                )
                self.items.append(Item(group_id, entry["id"], entry.get("es", entry["id"]), prompt, aliases))
        self.colors = list(self.raw.get("colors") or [])
        self.alias_to_object = {
            alias: item.id for item in self.items if item.group == "objects" for alias in item.aliases
        }

    @property
    def fingerprint(self) -> str:
        """Changes when the vocabulary changes, so zero-shot tags get recomputed."""
        text = json.dumps([(i.group, i.id, i.prompt) for i in self.items], sort_keys=True)
        return hashlib.sha1(text.encode()).hexdigest()[:10]

    def group_items(self, group: str) -> list[Item]:
        return [i for i in self.items if i.group == group]

    def map_object(self, raw_label: str) -> str:
        """Maps a free detector label ("office chair") to a taxonomy object id."""
        label = raw_label.lower().strip()
        if label in self.alias_to_object:
            return self.alias_to_object[label]
        words = label.split()
        # "red office chair" -> try the longest alias contained in the label.
        best = ""
        best_len = 0
        for alias, object_id in self.alias_to_object.items():
            if len(alias) > best_len and (f" {alias} " in f" {label} " or alias in words):
                best, best_len = object_id, len(alias)
        return best

    def label_of(self, group: str, item_id: str) -> str:
        for item in self.items:
            if item.group == group and item.id == item_id:
                return item.es
        for color in self.colors:
            if group == "color" and color["id"] == item_id:
                return color.get("es", item_id)
        return item_id

    def to_public(self) -> dict:
        """What the UI needs for facets: group labels and item labels."""
        return {
            "groups": [
                {
                    "id": group_id,
                    "label": meta["label"],
                    "multi": meta["multi"],
                    "items": [{"id": i.id, "label": i.es} for i in self.group_items(group_id)],
                }
                for group_id, meta in self.groups.items()
            ],
            "colors": [{"id": c["id"], "label": c.get("es", c["id"]), "hex": c["hex"]} for c in self.colors],
        }
