"""
Fine-tunes YOLOv8-Seg for irregular polygon road pothole instance segmentation.
Exports weights directly to backend/models/pothole_yolov8_seg_best.pt so PaveMetric 3D
automatically upgrades from hybrid CV to deep-learning instance segmentation on restart.

Usage (local or Google Colab):
    python ml/train_yolov8_seg.py --data ml/dataset.yaml --epochs 60 --imgsz 640
"""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "backend" / "models" / "pothole_yolov8_seg_best.pt"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="yolov8n-seg.pt")
    ap.add_argument("--data", default=str(ROOT / "ml" / "dataset.yaml"))
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--batch", type=int, default=8)
    args = ap.parse_args()

    from ultralytics import YOLO

    model = YOLO(args.model)
    results = model.train(
        data=args.data,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        task="segment",
        project=str(ROOT / "ml" / "runs"),
        name="pothole_yolov8_seg",
        exist_ok=True,
    )
    best = Path(results.save_dir) / "weights" / "best.pt"
    if best.exists():
        DEST.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(best, DEST)
        print(f"Exported custom YOLOv8-Seg weights to: {DEST}")


if __name__ == "__main__":
    main()
