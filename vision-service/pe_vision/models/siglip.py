"""SigLIP 2: one embedding space for images and (multilingual) text.

Used for similarity search, text search and zero-shot classification against
the taxonomy prompts.
"""

from __future__ import annotations

import threading

import numpy as np
import torch
from PIL import Image

MODEL_ID = "google/siglip2-so400m-patch16-384"
VERSION = "siglip2-so400m-p16-384"


def _tensor(output) -> torch.Tensor:
    # Some transformers versions return a ModelOutput instead of a tensor.
    if isinstance(output, torch.Tensor):
        return output
    for name in ("pooler_output", "image_embeds", "text_embeds"):
        value = getattr(output, name, None)
        if isinstance(value, torch.Tensor):
            return value
    return output[0]


class Siglip:
    def __init__(self, device: str = "cuda"):
        from transformers import AutoModel, AutoProcessor

        self.device = device if torch.cuda.is_available() else "cpu"
        dtype = torch.float16 if self.device == "cuda" else torch.float32
        self.model = AutoModel.from_pretrained(MODEL_ID, dtype=dtype).to(self.device).eval()
        self.processor = AutoProcessor.from_pretrained(MODEL_ID)
        self.dtype = dtype
        self.scale = float(self.model.logit_scale.exp().item())
        self.bias = float(self.model.logit_bias.item())
        self.lock = threading.Lock()

    @torch.inference_mode()
    def embed_images(self, images: list[Image.Image]) -> np.ndarray:
        with self.lock:
            inputs = self.processor(images=images, return_tensors="pt").to(self.device)
            inputs["pixel_values"] = inputs["pixel_values"].to(self.dtype)
            features = _tensor(self.model.get_image_features(**inputs)).float()
        return torch.nn.functional.normalize(features, dim=-1).cpu().numpy()

    @torch.inference_mode()
    def embed_texts(self, texts: list[str]) -> np.ndarray:
        with self.lock:
            inputs = self.processor(
                text=[t.lower() for t in texts],
                padding="max_length",
                max_length=64,
                truncation=True,
                return_tensors="pt",
            ).to(self.device)
            features = _tensor(self.model.get_text_features(**inputs)).float()
        return torch.nn.functional.normalize(features, dim=-1).cpu().numpy()

    def probabilities(self, image_vecs: np.ndarray, text_vecs: np.ndarray) -> np.ndarray:
        """SigLIP's own sigmoid: independent per label, good for multi-label groups."""
        logits = image_vecs @ text_vecs.T * self.scale + self.bias
        return 1.0 / (1.0 + np.exp(-logits))

    def softmax(self, image_vecs: np.ndarray, text_vecs: np.ndarray) -> np.ndarray:
        """Relative choice within a single-answer group (day vs night ...)."""
        logits = image_vecs @ text_vecs.T * self.scale
        logits -= logits.max(axis=1, keepdims=True)
        exp = np.exp(logits)
        return exp / exp.sum(axis=1, keepdims=True)
