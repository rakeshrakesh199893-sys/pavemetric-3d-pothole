"""
Prepares polygon-annotated pothole dataset into train / val / test splits (70 / 15 / 15)
for YOLOv8-Seg fine-tuning in Google Colab or local PyTorch.
"""

from __future__ import annotations

import argparse
import random
import shutil
from pathlib import Path


def split_dataset(images_dir: Path, labels_dir: Path, out_dir: Path, seed: int = 42) -> None:
    exts = {".jpg", ".jpeg", ".png", ".webp"}
    images = sorted([p for p in images_dir.iterdir() if p.suffix.lower() in exts])
    if not images:
        raise SystemExit(f"No images found in {images_dir}")

    rng = random.Random(seed)
    rng.shuffle(images)
    n = len(images)
    n_train = int(n * 0.70)
    n_val = int(n * 0.15)
    splits = {
        "train": images[:n_train],
        "val": images[n_train : n_train + n_val],
        "test": images[n_train + n_val :],
    }

    for split_name, files in splits.items():
        img_out = out_dir / "images" / split_name
        lbl_out = out_dir / "labels" / split_name
        img_out.mkdir(parents=True, exist_ok=True)
        lbl_out.mkdir(parents=True, exist_ok=True)
        for img_path in files:
            lbl_path = labels_dir / f"{img_path.stem}.txt"
            shutil.copy2(img_path, img_out / img_path.name)
            if lbl_path.exists():
                shutil.copy2(lbl_path, lbl_out / lbl_path.name)
        print(f"{split_name}: {len(files)} images copied")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", type=Path, required=True)
    ap.add_argument("--labels", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parent / "dataset")
    args = ap.parse_args()
    split_dataset(args.images, args.labels, args.out)
