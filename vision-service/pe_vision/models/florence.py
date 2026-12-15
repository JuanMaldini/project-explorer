"""Florence-2: object detection with boxes (and a caption, no longer used while indexing)."""

from __future__ import annotations

import re
import threading

import torch
from PIL import Image

MODEL_ID = "florence-community/Florence-2-large"
VERSION = "florence2-large:od3"  # objects only; Qwen3-VL writes the descriptions

OD = "<OD>"
# <MORE_DETAILED_CAPTION> is ~4x slower for little search value on renders.
CAPTION = "<DETAILED_CAPTION>"


class Florence:
    def __init__(self, device: str = "cuda"):
        from transformers import AutoProcessor, Florence2ForConditionalGeneration

        from ..device import cuda_ok

        self.device = device if cuda_ok() else "cpu"
        self.dtype = torch.float16 if self.device == "cuda" else torch.float32
        self.model = (
            Florence2ForConditionalGeneration.from_pretrained(MODEL_ID, dtype=self.dtype)
            .to(self.device)
            .eval()
        )
        self.processor = AutoProcessor.from_pretrained(MODEL_ID)
        self.lock = threading.Lock()

    @torch.inference_mode()
    def _run(self, images: list[Image.Image], task: str, max_new_tokens: int, beams: int) -> list:
        with self.lock:
            inputs = self.processor(text=[task] * len(images), images=images, return_tensors="pt").to(
                self.device
            )
            inputs["pixel_values"] = inputs["pixel_values"].to(self.dtype)
            generated = self.model.generate(
                **inputs, max_new_tokens=max_new_tokens, num_beams=beams, do_sample=False
            )
            texts = self.processor.batch_decode(generated, skip_special_tokens=False)
        return [
            self.processor.post_process_generation(text, task=task, image_size=image.size)[task]
            for text, image in zip(texts, images)
        ]

    def detect(self, images: list[Image.Image]) -> list[list[dict]]:
        """Boxes normalised to 0..1, so they apply to any size of the same image."""
        results = []
        for image, parsed in zip(images, self._run(images, OD, 1024, 3)):
            width, height = image.size
            boxes = []
            for label, (x1, y1, x2, y2) in zip(parsed.get("labels", []), parsed.get("bboxes", [])):
                boxes.append(
                    {
                        "label": str(label).strip(),
                        "x": max(0.0, x1 / width),
                        "y": max(0.0, y1 / height),
                        "w": max(0.0, (x2 - x1) / width),
                        "h": max(0.0, (y2 - y1) / height),
                    }
                )
            results.append(boxes)
        return results

    def caption(self, images: list[Image.Image]) -> list[str]:
        texts = self._run(images, CAPTION, 160, 1)
        return [re.sub(r"</?s>|<pad>", "", str(text)).strip() for text in texts]
