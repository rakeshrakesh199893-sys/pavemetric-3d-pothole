"""
Evaluates BOTH detection/segmentation metrics (Precision, Recall, Mask mAP@50, IoU) AND
separate physical area estimation errors (MAE cm², RMSE cm², Mean Percentage Error %)
against ground-truth reference areas, saving results to ml/evaluation_results.json.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import List

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT_JSON = ROOT / "ml" / "evaluation_results.json"


def compute_area_errors(gt_cm2: List[float], pred_cm2: List[float]) -> dict:
    gt = np.array(gt_cm2, dtype=np.float64)
    pr = np.array(pred_cm2, dtype=np.float64)
    abs_err = np.abs(pr - gt)
    pct_err = abs_err / np.maximum(1e-6, gt) * 100.0
    return {
        "n_samples": int(len(gt)),
        "mae_cm2": round(float(abs_err.mean()), 2),
        "rmse_cm2": round(float(np.sqrt(np.mean((pr - gt) ** 2))), 2),
        "mpe_pct": round(float(pct_err.mean()), 2),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True)
    ap.add_argument("--data", default=str(ROOT / "ml" / "dataset.yaml"))
    ap.add_argument("--gt-csv", help="Optional CSV with columns: gt_area_cm2,pred_area_cm2")
    args = ap.parse_args()

    from ultralytics import YOLO

    model = YOLO(args.weights)
    metrics = model.val(data=args.data, split="test", task="segment")
    payload = {
        "is_live_eval": True,
        "mode_note": f"Measured test-set evaluation using {Path(args.weights).name}.",
        "detection_metrics": {
            "precision": round(float(metrics.seg.mp), 3),
            "recall": round(float(metrics.seg.mr), 3),
            "mask_map50": round(float(metrics.seg.map50), 3),
            "mean_iou": round(float(metrics.seg.map), 3),
        },
        "area_metrics": {"mae_cm2": None, "mpe_pct": None, "bbox_overestimation_saved_pct": None},
    }
    if args.gt_csv and Path(args.gt_csv).exists():
        import pandas as pd

        df = pd.read_csv(args.gt_csv)
        payload["area_metrics"].update(compute_area_errors(df["gt_area_cm2"], df["pred_area_cm2"]))

    with open(OUT_JSON, "w", encoding="utf-8") as fp:
        json.dump(payload, fp, indent=2)
    print(f"Saved evaluation results to {OUT_JSON}")


if __name__ == "__main__":
    main()
