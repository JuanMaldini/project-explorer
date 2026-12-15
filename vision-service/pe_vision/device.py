"""Where the models run: the GPU only when this torch build can really use it.

torch.cuda.is_available() is True on any NVIDIA card with a recent driver, but
the CUDA 13 wheels have no kernels for older cards (before Turing, compute 7.5):
the first real operation then fails with "no kernel image is available". So
the GPU counts only if its architecture is in the build and a small op runs.
"""

from __future__ import annotations

from functools import lru_cache

import torch


@lru_cache(maxsize=1)
def cuda_ok() -> bool:
    if not torch.cuda.is_available():
        return False
    try:
        major, minor = torch.cuda.get_device_capability(0)
        built = {a for a in torch.cuda.get_arch_list() if a.startswith("sm_")}
        if built and f"sm_{major}{minor}" not in built:
            return False
        probe = torch.ones(8, device="cuda", dtype=torch.float16)
        return float((probe @ probe).item()) == 8.0
    except Exception:  # noqa: BLE001 - any failure means: use the CPU
        return False


def device() -> str:
    return "cuda" if cuda_ok() else "cpu"


def describe() -> str:
    """'NVIDIA GeForce RTX 3080' or 'CPU (<reason>)', for logs and the installer."""
    if cuda_ok():
        return torch.cuda.get_device_name(0)
    if torch.cuda.is_available():
        major, minor = torch.cuda.get_device_capability(0)
        return f"CPU ({torch.cuda.get_device_name(0)}, compute {major}.{minor}, is not supported by this build)"
    return "CPU"
