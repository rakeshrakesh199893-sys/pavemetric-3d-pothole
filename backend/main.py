"""
FastAPI backend for PaveMetric 3D — Road Pothole Detection & Area Measurement Platform.
Serves hybrid YOLOv8 + Multi-Cue OpenCV segmentation, 4-point homography calibration,
video multi-frame IoU tracking, real-time camera frame analysis, SQLite scan history
& manual overrides, full 15-paper literature matrix, and the built React 3D web app.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from knowledge_base import (
    ACTION_PLAN_30_DAY,
    CALIBRATION_PRESETS,
    EVALUATION_BENCHMARK,
    FALSE_POSITIVE_GUIDE,
    LIMITATIONS_SOLVED,
    LITERATURE_MATRIX,
    PROJECT_META,
    SEVERITY_RULES,
)
from pothole_engine import PotholeMeasurementEngine

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent
SAMPLE_DIR = PROJECT_ROOT / "sample_media"
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
DB_PATH = BASE_DIR / "pothole_history.db"
EVAL_OUTPUT_JSON = PROJECT_ROOT / "ml" / "evaluation_results.json"

app = FastAPI(
    title="PaveMetric 3D — Road Pothole Detection & Area Measurement API",
    description=(
        "REST API for irregular pothole instance segmentation, perspective homography calibration, "
        "false-positive rejection, video tracking, and ground-truth error auditing."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_engine: Optional[PotholeMeasurementEngine] = None


def _get_engine() -> PotholeMeasurementEngine:
    global _engine
    if _engine is None:
        _engine = PotholeMeasurementEngine()
    return _engine


def _init_db() -> None:
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS scans (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            input_type TEXT NOT NULL,
            filename TEXT NOT NULL,
            is_calibrated INTEGER NOT NULL,
            calibration_method TEXT,
            pothole_count INTEGER NOT NULL,
            rejected_count INTEGER NOT NULL,
            total_area_px INTEGER NOT NULL,
            total_area_cm2 REAL,
            overestimation_saved_pct REAL NOT NULL,
            avg_confidence_pct REAL NOT NULL,
            processing_ms REAL NOT NULL,
            engine_name TEXT NOT NULL,
            severity_json TEXT NOT NULL,
            potholes_json TEXT NOT NULL,
            thumbnail_data_url TEXT
        )
        """
    )
    conn.commit()
    conn.close()


_init_db()


def _save_scan(input_type: str, res: Dict[str, Any]) -> str:
    scan_id = str(uuid.uuid4())[:8]
    created_at = datetime.now(timezone.utc).isoformat()
    if input_type == "video":
        pothole_count = int(res.get("unique_pothole_count", 0))
        rejected_count = sum(t.get("rejected_count", 0) for t in res.get("timeline", []))
        tracks = res.get("unique_tracks", [])
        total_area_px = sum(int(t.get("peak_area_px", 0)) for t in tracks)
        cm2_vals = [t["peak_area_cm2"] for t in tracks if t.get("peak_area_cm2") is not None]
        total_area_cm2 = round(sum(cm2_vals), 2) if cm2_vals else None
        is_cal = 1 if total_area_cm2 is not None else 0
        cal_method = "Video Tracking" + (" (Auto-Calibrated)" if is_cal else " (px²)")
        avg_conf = round(float(np.mean([t["peak_confidence"] for t in tracks])) * 100.0, 1) if tracks else 0.0
        sev_counts = {"Low": 0, "Moderate": 0, "Severe": 0}
        for t in tracks:
            lvl = t.get("severity", {}).get("level", "Low")
            sev_counts[lvl] = sev_counts.get(lvl, 0) + 1
        overest_pct = float(res.get("peak_frame", {}).get("overestimation_saved_pct", 0.0) or 0.0)
        thumb = (res.get("keyframes") or [{}])[0].get("image")
        payload_potholes = tracks
        engine_name = _get_engine().model_name
    else:
        pothole_count = int(res.get("pothole_count", 0))
        rejected_count = int(res.get("rejected_count", 0))
        total_area_px = int(res.get("total_area_px", 0))
        total_area_cm2 = res.get("total_area_cm2")
        cal = res.get("calibration", {})
        is_cal = 1 if cal.get("is_calibrated") else 0
        cal_method = cal.get("method_label", "Uncalibrated")
        avg_conf = float(res.get("avg_confidence_pct", 0.0))
        sev_counts = res.get("severity_counts", {"Low": 0, "Moderate": 0, "Severe": 0})
        overest_pct = float(res.get("overestimation_saved_pct", 0.0))
        thumb = res.get("annotated_image")
        payload_potholes = res.get("potholes", [])
        engine_name = res.get("engine", "Hybrid CV")

    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """
        INSERT INTO scans (
            id, created_at, input_type, filename, is_calibrated, calibration_method,
            pothole_count, rejected_count, total_area_px, total_area_cm2,
            overestimation_saved_pct, avg_confidence_pct, processing_ms, engine_name,
            severity_json, potholes_json, thumbnail_data_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            scan_id,
            created_at,
            input_type,
            res.get("filename", "scan"),
            is_cal,
            cal_method,
            pothole_count,
            rejected_count,
            total_area_px,
            total_area_cm2,
            overest_pct,
            avg_conf,
            float(res.get("processing_ms", 0.0)),
            engine_name,
            json.dumps(sev_counts),
            json.dumps(payload_potholes),
            thumb,
        ),
    )
    conn.commit()
    conn.close()
    return scan_id


def _decode_image_bytes(raw: bytes) -> np.ndarray:
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Invalid or unreadable image file.")
    return img


def _parse_cal_points(cal_points_json: Optional[str]) -> Optional[List[List[float]]]:
    if not cal_points_json:
        return None
    try:
        pts = json.loads(cal_points_json)
        if isinstance(pts, list) and len(pts) in (2, 4):
            return [[float(p[0]), float(p[1])] for p in pts]
    except Exception:
        pass
    return None


@app.get("/api/health")
def api_health() -> Dict[str, Any]:
    return _get_engine().health()


@app.get("/api/meta")
def api_meta() -> Dict[str, Any]:
    return {
        "project": PROJECT_META,
        "calibration_presets": CALIBRATION_PRESETS,
        "severity_rules": SEVERITY_RULES,
        "limitations_solved": LIMITATIONS_SOLVED,
        "literature_matrix": LITERATURE_MATRIX,
        "action_plan_30_day": ACTION_PLAN_30_DAY,
        "false_positive_guide": FALSE_POSITIVE_GUIDE,
    }


@app.get("/api/evaluation")
def api_evaluation() -> Dict[str, Any]:
    if EVAL_OUTPUT_JSON.exists():
        try:
            with open(EVAL_OUTPUT_JSON, "r", encoding="utf-8") as fp:
                data = json.load(fp)
            data["is_live_eval"] = True
            return data
        except Exception:
            pass
    return EVALUATION_BENCHMARK


@app.get("/api/samples")
def api_samples() -> Dict[str, Any]:
    gt_path = SAMPLE_DIR / "ground_truth.json"
    gt = {}
    if gt_path.exists():
        with open(gt_path, "r", encoding="utf-8") as fp:
            gt = json.load(fp)
    images = []
    if SAMPLE_DIR.exists():
        for p in sorted(SAMPLE_DIR.glob("*.jpg")):
            meta = gt.get(p.name, {})
            images.append(
                {
                    "filename": p.name,
                    "title": meta.get("title", p.stem.replace("_", " ").title()),
                    "description": meta.get("description", "Sample road inspection image."),
                    "ground_truth_area_cm2": meta.get("ground_truth_area_cm2"),
                    "ground_truth_count": meta.get("ground_truth_count"),
                    "has_a4": bool(meta.get("has_a4", False)),
                    "cal_mode": meta.get("cal_mode", "auto"),
                    "url": f"/api/samples/{p.name}",
                }
            )
    videos = []
    vid_file = SAMPLE_DIR / "sample_road_pass.mp4"
    if vid_file.exists():
        videos.append(
            {
                "filename": vid_file.name,
                "title": "Sample Road Inspection Pass (6s MP4)",
                "description": "Overhead moving pass containing 3 distinct potholes and an A4 sheet for testing video IoU tracking.",
                "url": f"/api/samples/{vid_file.name}",
            }
        )
    return {"images": images, "videos": videos}


@app.get("/api/samples/{filename}")
def api_get_sample(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    target = SAMPLE_DIR / filename
    if not target.exists():
        raise HTTPException(status_code=404, detail="Sample file not found.")
    return FileResponse(target)


@app.post("/api/detect-reference")
async def api_detect_reference(
    file: Optional[UploadFile] = File(default=None),
    sample_name: Optional[str] = Form(default=None),
) -> Dict[str, Any]:
    if file is not None:
        img = _decode_image_bytes(await file.read())
    elif sample_name:
        target = SAMPLE_DIR / sample_name
        if not target.exists():
            raise HTTPException(status_code=404, detail="Sample not found.")
        img = cv2.imread(str(target))
    else:
        raise HTTPException(status_code=400, detail="Provide file or sample_name.")
    det = _get_engine().detect_reference_quad(img)
    return {"found": det is not None, "reference": det, "width": img.shape[1], "height": img.shape[0]}


@app.post("/api/analyze-image")
async def api_analyze_image(
    file: Optional[UploadFile] = File(default=None),
    sample_name: Optional[str] = Form(default=None),
    conf_threshold: float = Form(default=0.40),
    cal_mode: str = Form(default="auto"),
    cal_points_json: Optional[str] = Form(default=None),
    ref_width_cm: float = Form(default=21.0),
    ref_height_cm: float = Form(default=29.7),
    apply_clahe: bool = Form(default=True),
    reject_shadows: bool = Form(default=True),
    reject_puddles: bool = Form(default=True),
    reject_cracks: bool = Form(default=True),
    reject_patches: bool = Form(default=True),
    enable_distractor_mask: bool = Form(default=True),
    save_history: bool = Form(default=True),
) -> Dict[str, Any]:
    if file is not None:
        raw = await file.read()
        img = _decode_image_bytes(raw)
        fname = file.filename or "upload.jpg"
    elif sample_name:
        if "/" in sample_name or "\\" in sample_name or ".." in sample_name:
            raise HTTPException(status_code=400, detail="Invalid sample name.")
        target = SAMPLE_DIR / sample_name
        if not target.exists():
            raise HTTPException(status_code=404, detail="Sample image not found.")
        img = cv2.imread(str(target))
        if img is None:
            raise HTTPException(status_code=500, detail="Could not read sample image.")
        fname = sample_name
    else:
        raise HTTPException(status_code=400, detail="Upload an image file or choose a sample scene.")

    cal_points = _parse_cal_points(cal_points_json)
    result = _get_engine().analyze_image(
        img,
        filename=fname,
        conf_threshold=max(0.15, min(0.90, conf_threshold)),
        cal_mode=cal_mode,
        cal_points=cal_points,
        ref_width_cm=ref_width_cm,
        ref_height_cm=ref_height_cm,
        apply_clahe=apply_clahe,
        reject_shadows=reject_shadows,
        reject_puddles=reject_puddles,
        reject_cracks=reject_cracks,
        reject_patches=reject_patches,
        enable_distractor_mask=enable_distractor_mask,
        include_relief=True,
        fast_mode=False,
    )
    if save_history:
        result["scan_id"] = _save_scan("image", result)
    return result


@app.post("/api/analyze-frame")
async def api_analyze_frame(
    file: UploadFile = File(...),
    conf_threshold: float = Form(default=0.40),
    cal_mode: str = Form(default="auto"),
    ref_width_cm: float = Form(default=21.0),
    ref_height_cm: float = Form(default=29.7),
    apply_clahe: bool = Form(default=True),
    reject_shadows: bool = Form(default=True),
    reject_puddles: bool = Form(default=True),
    reject_cracks: bool = Form(default=True),
    reject_patches: bool = Form(default=True),
) -> Dict[str, Any]:
    """Fast real-time frame endpoint for live camera HUD overlays."""
    img = _decode_image_bytes(await file.read())
    return _get_engine().analyze_image(
        img,
        filename="live_frame.jpg",
        conf_threshold=max(0.15, min(0.90, conf_threshold)),
        cal_mode=cal_mode,
        ref_width_cm=ref_width_cm,
        ref_height_cm=ref_height_cm,
        apply_clahe=apply_clahe,
        reject_shadows=reject_shadows,
        reject_puddles=reject_puddles,
        reject_cracks=reject_cracks,
        reject_patches=reject_patches,
        enable_distractor_mask=False,
        include_relief=False,
        fast_mode=True,
    )


@app.post("/api/analyze-batch")
async def api_analyze_batch(
    files: List[UploadFile] = File(...),
    conf_threshold: float = Form(default=0.40),
    cal_mode: str = Form(default="auto"),
    ref_width_cm: float = Form(default=21.0),
    ref_height_cm: float = Form(default=29.7),
    apply_clahe: bool = Form(default=True),
    reject_shadows: bool = Form(default=True),
    reject_puddles: bool = Form(default=True),
    reject_cracks: bool = Form(default=True),
    reject_patches: bool = Form(default=True),
) -> Dict[str, Any]:
    if len(files) > 10:
        raise HTTPException(status_code=400, detail="Batch limit is 10 photos per run.")
    items = []
    for f in files:
        img = _decode_image_bytes(await f.read())
        res = _get_engine().analyze_image(
            img,
            filename=f.filename or "batch_img.jpg",
            conf_threshold=conf_threshold,
            cal_mode=cal_mode,
            ref_width_cm=ref_width_cm,
            ref_height_cm=ref_height_cm,
            apply_clahe=apply_clahe,
            reject_shadows=reject_shadows,
            reject_puddles=reject_puddles,
            reject_cracks=reject_cracks,
            reject_patches=reject_patches,
            include_relief=False,
            fast_mode=False,
        )
        res["scan_id"] = _save_scan("image", res)
        items.append(res)
    return {
        "count": len(items),
        "total_potholes": sum(i["pothole_count"] for i in items),
        "calibrated_count": sum(1 for i in items if i["calibration"]["is_calibrated"]),
        "items": items,
    }


@app.post("/api/analyze-video")
async def api_analyze_video(
    file: Optional[UploadFile] = File(default=None),
    sample_name: Optional[str] = Form(default=None),
    conf_threshold: float = Form(default=0.40),
    sample_fps: float = Form(default=2.0),
    max_frames: int = Form(default=24),
    cal_mode: str = Form(default="auto"),
    ref_width_cm: float = Form(default=21.0),
    ref_height_cm: float = Form(default=29.7),
    apply_clahe: bool = Form(default=True),
    reject_shadows: bool = Form(default=True),
    reject_puddles: bool = Form(default=True),
    reject_cracks: bool = Form(default=True),
    reject_patches: bool = Form(default=True),
) -> Dict[str, Any]:
    if file is not None:
        video_bytes = await file.read()
        fname = file.filename or "road_video.mp4"
    elif sample_name:
        target = SAMPLE_DIR / sample_name
        if not target.exists():
            raise HTTPException(status_code=404, detail="Sample video not found.")
        video_bytes = target.read_bytes()
        fname = sample_name
    else:
        raise HTTPException(status_code=400, detail="Upload a video file or select the sample road video.")

    try:
        res = _get_engine().analyze_video(
            video_bytes,
            filename=fname,
            conf_threshold=max(0.15, min(0.90, conf_threshold)),
            sample_fps=max(0.5, min(6.0, sample_fps)),
            max_frames=max(6, min(48, max_frames)),
            cal_mode=cal_mode,
            ref_width_cm=ref_width_cm,
            ref_height_cm=ref_height_cm,
            apply_clahe=apply_clahe,
            reject_shadows=reject_shadows,
            reject_puddles=reject_puddles,
            reject_cracks=reject_cracks,
            reject_patches=reject_patches,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    res["scan_id"] = _save_scan("video", res)
    return res


class OverridePayload(BaseModel):
    pothole_id: str
    action: str  # "confirm" or "false_positive"


@app.post("/api/scans/{scan_id}/override")
def api_override_pothole(scan_id: str, body: OverridePayload) -> Dict[str, Any]:
    conn = sqlite3.connect(DB_PATH)
    row = conn.execute("SELECT potholes_json FROM scans WHERE id = ?", (scan_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Scan not found.")
    potholes = json.loads(row[0])
    if body.action == "false_positive":
        potholes = [p for p in potholes if p.get("id") != body.pothole_id and p.get("track_id") != body.pothole_id]
    elif body.action == "confirm":
        for p in potholes:
            if p.get("id") == body.pothole_id or p.get("track_id") == body.pothole_id:
                p["verified"] = True
    total_px = sum(int(p.get("area_px", p.get("peak_area_px", 0))) for p in potholes)
    cm2_vals = [p.get("area_cm2", p.get("peak_area_cm2")) for p in potholes]
    valid_cm2 = [float(v) for v in cm2_vals if v is not None]
    total_cm2 = round(sum(valid_cm2), 2) if valid_cm2 else None
    sev_counts = {"Low": 0, "Moderate": 0, "Severe": 0}
    for p in potholes:
        lvl = (p.get("severity") or {}).get("level", "Low")
        sev_counts[lvl] = sev_counts.get(lvl, 0) + 1
    conn.execute(
        """
        UPDATE scans SET pothole_count = ?, total_area_px = ?, total_area_cm2 = ?,
        severity_json = ?, potholes_json = ? WHERE id = ?
        """,
        (len(potholes), total_px, total_cm2, json.dumps(sev_counts), json.dumps(potholes), scan_id),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "pothole_count": len(potholes), "total_area_cm2": total_cm2}


@app.get("/api/history")
def api_history(limit: int = 40) -> Dict[str, Any]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT * FROM scans ORDER BY created_at DESC LIMIT ?", (min(100, max(1, limit)),)
    ).fetchall()
    conn.close()
    items = []
    for r in rows:
        items.append(
            {
                "id": r["id"],
                "created_at": r["created_at"],
                "input_type": r["input_type"],
                "filename": r["filename"],
                "is_calibrated": bool(r["is_calibrated"]),
                "calibration_method": r["calibration_method"],
                "pothole_count": r["pothole_count"],
                "rejected_count": r["rejected_count"],
                "total_area_px": r["total_area_px"],
                "total_area_cm2": r["total_area_cm2"],
                "overestimation_saved_pct": r["overestimation_saved_pct"],
                "avg_confidence_pct": r["avg_confidence_pct"],
                "processing_ms": r["processing_ms"],
                "engine_name": r["engine_name"],
                "severity_counts": json.loads(r["severity_json"]),
                "potholes": json.loads(r["potholes_json"]),
                "thumbnail_data_url": r["thumbnail_data_url"],
            }
        )
    return {"items": items}


@app.delete("/api/history/{scan_id}")
def api_delete_history(scan_id: str) -> Dict[str, Any]:
    conn = sqlite3.connect(DB_PATH)
    conn.execute("DELETE FROM scans WHERE id = ?", (scan_id,))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.get("/api/stats")
def api_stats() -> Dict[str, Any]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute("SELECT * FROM scans ORDER BY created_at ASC").fetchall()
    conn.close()
    if not rows:
        return {
            "total_scans": 0,
            "image_scans": 0,
            "video_scans": 0,
            "total_potholes": 0,
            "total_rejected_fp": 0,
            "calibrated_scans": 0,
            "avg_overestimation_saved_pct": 0.0,
            "total_measured_area_cm2": 0.0,
            "avg_confidence_pct": 0.0,
            "severity_totals": {"Low": 0, "Moderate": 0, "Severe": 0},
            "trend": [],
        }

    sev_totals = {"Low": 0, "Moderate": 0, "Severe": 0}
    trend = []
    cal_cm2_sum = 0.0
    for r in rows:
        sc = json.loads(r["severity_json"])
        for k in ("Low", "Moderate", "Severe"):
            sev_totals[k] += int(sc.get(k, 0))
        if r["total_area_cm2"] is not None:
            cal_cm2_sum += float(r["total_area_cm2"])
        trend.append(
            {
                "label": r["filename"][:14],
                "potholes": r["pothole_count"],
                "rejected": r["rejected_count"],
                "overest_saved": r["overestimation_saved_pct"],
                "area_cm2": r["total_area_cm2"] or 0,
            }
        )

    return {
        "total_scans": len(rows),
        "image_scans": sum(1 for r in rows if r["input_type"] == "image"),
        "video_scans": sum(1 for r in rows if r["input_type"] == "video"),
        "total_potholes": sum(r["pothole_count"] for r in rows),
        "total_rejected_fp": sum(r["rejected_count"] for r in rows),
        "calibrated_scans": sum(1 for r in rows if r["is_calibrated"]),
        "avg_overestimation_saved_pct": round(float(np.mean([r["overestimation_saved_pct"] for r in rows])), 1),
        "total_measured_area_cm2": round(cal_cm2_sum, 1),
        "avg_confidence_pct": round(float(np.mean([r["avg_confidence_pct"] for r in rows if r["pothole_count"] > 0] or [0])), 1),
        "severity_totals": sev_totals,
        "trend": trend[-14:],
    }


# Serve built React SPA + PWA static files
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")
    icons_dir = FRONTEND_DIST / "icons"
    if icons_dir.exists():
        app.mount("/icons", StaticFiles(directory=icons_dir), name="icons")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found.")
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
