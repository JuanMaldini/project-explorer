"""Qwen3-VL: a detailed description of each render, and answers to questions about it.

The 4B model is loaded in 4-bit (bitsandbytes NF4, ~3 GB of VRAM) so it fits a
10 GB card. During indexing the other models are unloaded first; for live
questions it shares the card with SigLIP and Florence.

Descriptions are asked for as JSON so the parts can be searched and shown
separately. They are written in English, which is what SigLIP and the rest of
the index read best; questions are answered in the language they are asked in.
"""

from __future__ import annotations

import json
import os
import re
import threading

import torch
from PIL import Image

MODEL_ID = os.environ.get("PE_VISION_DESCRIBER", "Qwen/Qwen3-VL-4B-Instruct")
PROMPT_VERSION = "p1"
VERSION = f"{MODEL_ID.split('/')[-1].lower()}:nf4:{PROMPT_VERSION}"

# Qwen3-VL turns every 32x32 pixels into one visual token: ~1 MP -> ~1000 tokens.
MAX_PIXELS = 1024 * 1024
MIN_PIXELS = 256 * 256

DESCRIBE_PROMPT = """You are cataloguing architectural visualization renders for a design studio.
Look at this render and answer with a single JSON object, no other text:
{
  "description": "4-6 sentences: what the space or building is, its layout, materials and finishes, furniture, lighting, colours, mood and the camera view",
  "summary_es": "one sentence in Spanish summarising the image",
  "space": "the type of space or building, e.g. open office, airport concourse, hotel lobby, bathroom, school classroom",
  "style": ["design styles"],
  "materials": ["visible materials and finishes"],
  "lighting": "natural, artificial, mixed, night, dusk...",
  "camera": "eye level, aerial, close-up detail, wide interior, elevation...",
  "people": "none, few or many",
  "text": ["any readable text, signage or logos"],
  "keywords": ["8-15 search keywords"]
}"""

FIELDS = ("description", "summary_es", "space", "style", "materials", "lighting", "camera", "people", "text", "keywords")
LIST_FIELDS = {"style", "materials", "text", "keywords"}


def _parse(raw: str) -> dict:
    """Best-effort JSON from the model; falls back to the raw text as the description."""
    text = raw.strip()
    text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.MULTILINE).strip()
    start, end = text.find("{"), text.rfind("}")
    data: dict = {}
    if start >= 0 and end > start:
        try:
            data = json.loads(text[start : end + 1])
        except ValueError:
            data = {}
    if not isinstance(data, dict) or not data.get("description"):
        data = {"description": text}
    clean: dict = {}
    for key in FIELDS:
        value = data.get(key)
        if key in LIST_FIELDS:
            if isinstance(value, str):
                value = [part for part in re.split(r"\s*[,;]\s*", value)]
            items = value if isinstance(value, list) else []
            clean[key] = [str(v).strip() for v in items if str(v).strip()]
        else:
            if isinstance(value, list):
                value = ", ".join(str(v).strip() for v in value if str(v).strip())
            clean[key] = str(value).strip() if value is not None else ""
    return clean


def to_search_text(data: dict) -> str:
    """Everything worth matching by words, flattened."""
    parts: list[str] = []
    for key in FIELDS:
        value = data.get(key)
        if isinstance(value, list):
            parts.extend(value)
        elif value:
            parts.append(value)
    return " ".join(parts)


class Describer:
    def __init__(self, device: str = "cuda"):
        from transformers import AutoModelForImageTextToText, AutoProcessor, BitsAndBytesConfig

        if not torch.cuda.is_available():
            raise RuntimeError("Describing images needs an NVIDIA GPU")
        self.device = device
        quant = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=torch.bfloat16,
            bnb_4bit_use_double_quant=True,
        )
        self.model = AutoModelForImageTextToText.from_pretrained(
            MODEL_ID, quantization_config=quant, dtype=torch.bfloat16, device_map={"": 0}
        ).eval()
        self.processor = AutoProcessor.from_pretrained(MODEL_ID, min_pixels=MIN_PIXELS, max_pixels=MAX_PIXELS)
        self.processor.tokenizer.padding_side = "left"
        self.lock = threading.Lock()

    @torch.inference_mode()
    def _generate(self, images: list[Image.Image], prompts: list[str], max_new_tokens: int) -> list[str]:
        messages = [
            [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt}]}]
            for prompt in prompts
        ]
        texts = [
            self.processor.apply_chat_template(m, tokenize=False, add_generation_prompt=True) for m in messages
        ]
        with self.lock:
            inputs = self.processor(
                text=texts, images=[image.convert("RGB") for image in images], padding=True, return_tensors="pt"
            ).to(self.device)
            output = self.model.generate(**inputs, max_new_tokens=max_new_tokens, do_sample=False)
            output = output[:, inputs["input_ids"].shape[1] :]
            return [t.strip() for t in self.processor.batch_decode(output, skip_special_tokens=True)]

    def describe(self, images: list[Image.Image]) -> list[dict]:
        raws = self._generate(images, [DESCRIBE_PROMPT] * len(images), max_new_tokens=420)
        return [_parse(raw) for raw in raws]

    def ask(self, image: Image.Image, question: str) -> str:
        prompt = (
            "This is an architectural visualization render. Answer the question about it briefly and "
            "precisely, in the same language as the question. If it cannot be told from the image, say so.\n\n"
            f"Question: {question.strip()}"
        )
        return self._generate([image], [prompt], max_new_tokens=300)[0]
