"""
PaveMetric 3D — Streamlit Desktop Prototype (UBCA398J Capstone Deliverable).
Shares the exact same hybrid YOLOv8 + OpenCV homography segmentation engine as the
PaveMetric 3D Web & Mobile platform.

Run with:
    streamlit run streamlit_app.py
"""

from __future__ import annotations

import base64
import sys
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
import streamlit as st

ROOT = Path(__file__).resolve().parent
BACKEND_DIR = ROOT / "backend"
SAMPLE_DIR = ROOT / "sample_media"
sys.path.insert(0, str(BACKEND_DIR))

from knowledge_base import (
    CALIBRATION_PRESETS,
    LITERATURE_MATRIX,
    PROJECT_META,
    SEVERITY_RULES,
)
from pothole_engine import PotholeMeasurementEngine

st.set_page_config(
    page_title="PaveMetric 3D — Pothole Detection & Area Measurement",
    page_icon="🛣️",
    layout="wide",
)


@st.cache_resource
def load_engine() -> PotholeMeasurementEngine:
    return PotholeMeasurementEngine()


def data_url_to_bytes(data_url: str) -> bytes:
    _, encoded = data_url.split(",", 1)
    return base64.b64decode(encoded)


engine = load_engine()

st.title("🛣️ PaveMetric 3D — Road Pothole Detection & Area Measurement")
st.caption(
    f"{PROJECT_META['course']} · Student: {PROJECT_META['student_name']} ({PROJECT_META['register_no']}) "
    f"· Guide: {PROJECT_META['guide_name']}"
)

with st.sidebar:
    st.header("Analysis Controls")
    conf_thr = st.slider("Confidence threshold", 0.20, 0.85, 0.40, 0.05)
    cal_mode = st.selectbox(
        "Calibration mode",
        ["auto", "none", "line"],
        format_func=lambda m: {
            "auto": "Auto-detect A4 / Card Homography",
            "none": "Uncalibrated (px² only)",
            "line": "Linear scale (assumed top-down)",
        }[m],
    )
    preset = st.selectbox(
        "Reference object",
        CALIBRATION_PRESETS,
        format_func=lambda p: f"{p['name']} ({p['width_cm']}×{p['height_cm']} cm)",
    )
    st.subheader("False-Positive Filters")
    apply_clahe = st.toggle("CLAHE low-light enhancement", value=True)
    rej_shadows = st.toggle("Reject cast shadows", value=True)
    rej_puddles = st.toggle("Reject wet puddles", value=True)
    rej_cracks = st.toggle("Separate linear cracks", value=True)
    rej_patches = st.toggle("Reject smooth patches", value=True)
    st.divider()
    st.markdown(f"**Engine:** {engine.model_name}")
    st.markdown(f"**Device:** `{engine.device}`")

tab_img, tab_vid, tab_lit = st.tabs(["Image Analyzer", "Video Tracker", "Research Matrix (15 Papers)"])

with tab_img:
    col_u, col_s = st.columns([1.2, 1])
    with col_u:
        uploaded = st.file_uploader("Upload road photo (JPG, PNG, WEBP)", type=["jpg", "jpeg", "png", "webp"])
    with col_s:
        sample_files = sorted(SAMPLE_DIR.glob("*.jpg")) if SAMPLE_DIR.exists() else []
        chosen = st.selectbox(
            "Or pick a sample road scene",
            options=["None"] + [p.name for p in sample_files],
            index=1 if sample_files else 0,
        )

    img_bgr = None
    fname = "sample.jpg"
    if uploaded is not None:
        buf = np.frombuffer(uploaded.read(), dtype=np.uint8)
        img_bgr = cv2.imdecode(buf, cv2.IMREAD_COLOR)
        fname = uploaded.name
    elif chosen != "None":
        img_bgr = cv2.imread(str(SAMPLE_DIR / chosen))
        fname = chosen

    if img_bgr is not None and st.button("Analyze Road Image", type="primary"):
        with st.spinner("Segmenting irregular pothole boundaries & verifying calibration..."):
            res = engine.analyze_image(
                img_bgr,
                filename=fname,
                conf_threshold=conf_thr,
                cal_mode=cal_mode,
                ref_width_cm=float(preset["width_cm"]),
                ref_height_cm=float(preset["height_cm"]),
                apply_clahe=apply_clahe,
                reject_shadows=rej_shadows,
                reject_puddles=rej_puddles,
                reject_cracks=rej_cracks,
                reject_patches=rej_patches,
            )

        m1, m2, m3, m4 = st.columns(4)
        m1.metric("Potholes Detected", res["pothole_count"])
        if res["calibration"]["is_calibrated"] and res["total_area_cm2"] is not None:
            m2.metric("Total Surface Area", f"{res['total_area_cm2']:.1f} cm²")
        else:
            m2.metric("Total Pixel Area", f"{res['total_area_px']:,} px²")
        m3.metric("Box Overestimation Saved", f"{res['overestimation_saved_pct']:.1f}%")
        m4.metric("False Positives Rejected", res["rejected_count"])

        st.info(f"**Calibration:** {res['calibration']['method_label']} — {res['calibration']['note']}")

        c1, c2 = st.columns(2)
        with c1:
            st.image(data_url_to_bytes(res["original_image"]), caption="Original road frame", use_container_width=True)
        with c2:
            st.image(data_url_to_bytes(res["annotated_image"]), caption="Irregular masks + filtered false positives", use_container_width=True)

        if res["potholes"]:
            rows = []
            for p in res["potholes"]:
                rows.append(
                    {
                        "ID": f"P{p['index']}",
                        "Confidence": f"{p['confidence']*100:.0f}%",
                        "Mask Area (px²)": p["area_px"],
                        "Area (cm²)": p["area_cm2"] if p["area_cm2"] is not None else "Uncalibrated",
                        "Box Overest. Saved": f"{p['overestimation_saved_pct']:.1f}%",
                        "Severity": p["severity"]["level"],
                        "Action": p["severity"]["action"],
                    }
                )
            st.dataframe(pd.DataFrame(rows), use_container_width=True)

with tab_vid:
    vid_upload = st.file_uploader("Upload road inspection video (MP4, MOV, AVI)", type=["mp4", "mov", "avi", "webm"])
    sample_vid = SAMPLE_DIR / "sample_road_pass.mp4"
    use_sample_vid = st.checkbox("Use built-in 6s sample road video", value=vid_upload is None and sample_vid.exists())
    if st.button("Analyze Video & Track Unique Potholes"):
        vbytes = vid_upload.read() if vid_upload else (sample_vid.read_bytes() if use_sample_vid and sample_vid.exists() else None)
        vname = vid_upload.name if vid_upload else "sample_road_pass.mp4"
        if vbytes:
            with st.spinner("Sampling frames & running IoU multi-frame tracking..."):
                vres = engine.analyze_video(
                    vbytes,
                    filename=vname,
                    conf_threshold=conf_thr,
                    cal_mode=cal_mode,
                    ref_width_cm=float(preset["width_cm"]),
                    ref_height_cm=float(preset["height_cm"]),
                )
            st.success(f"Found **{vres['unique_pothole_count']} unique potholes** across {vres['sampled_frames']} sampled frames ({vres['processing_ms']} ms).")
            if vres["unique_tracks"]:
                st.dataframe(pd.DataFrame(vres["unique_tracks"])[["track_id", "first_seen_s", "last_seen_s", "frames_seen", "peak_area_px", "peak_area_cm2", "peak_confidence"]], use_container_width=True)

with tab_lit:
    st.subheader("Preliminary Literature Review Matrix (15 Papers)")
    st.dataframe(
        pd.DataFrame(LITERATURE_MATRIX)[["no", "authors", "title", "method", "finding", "limitation", "verified"]],
        use_container_width=True,
        hide_index=True,
    )
    st.subheader("Severity Grading Rules")
    st.dataframe(pd.DataFrame(SEVERITY_RULES)[["level", "calibrated_range", "uncalibrated_range", "action"]], use_container_width=True, hide_index=True)
