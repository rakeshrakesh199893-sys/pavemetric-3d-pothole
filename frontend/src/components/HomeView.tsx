import { useState } from 'react'
import { motion } from 'framer-motion'
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Eye,
  Film,
  FlaskConical,
  Layers,
  Ruler,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Upload,
  Video,
} from 'lucide-react'
import type { LimitationSolved, PageId, SampleImage, StatsResponse } from '../types'
import { HeroRoad3D } from './three/HeroRoad3D'
import { BoxVsMask3D } from './three/BoxVsMask3D'
import { Pipeline3D } from './three/Pipeline3D'

interface HomeViewProps {
  limitations: LimitationSolved[]
  samples: SampleImage[]
  stats: StatsResponse | null
  onNavigate: (page: PageId) => void
  onRunSampleScan: (filename: string) => void
  onQuickUploadFile: (file: File) => void
  onOpenVideoMode: () => void
  onOpenCameraMode: () => void
}

const PIPELINE_STAGES = [
  {
    title: 'Raw Road Frame',
    ref: 'Photo · Video · Camera',
    detail: 'Accepts standard smartphone photos, batch audits, MP4/MOV/WEBM videos, or live camera feeds with zero LiDAR or drone hardware.',
  },
  {
    title: 'Shadow & CLAHE Norm',
    ref: 'Solves Ref [9, 14]',
    detail: 'CIELAB illumination-field subtraction neutralizes sunlight gradients and cast shadows while optional CLAHE restores low-light potholes.',
  },
  {
    title: 'Multi-Cue Segmentation',
    ref: 'Solves Ref [5]',
    detail: 'Fuses multi-scale Black-Hat cavity response, local depression, aggregate roughness, and YOLOv8 road-distractor masking into irregular polygons.',
  },
  {
    title: 'Homography Rectification',
    ref: 'Solves Ref [10]',
    detail: 'Warps tilted camera planes flat top-down using an auto-detected A4/card marker, manual 4-point quad, or 2-point known ruler segment.',
  },
  {
    title: 'Calibrated Area & Audit',
    ref: 'Strict px² Guardrail',
    detail: 'Computes rectified mask cm², major/minor axes, severity & overestimation % saved. Uncalibrated inputs strictly report px² only.',
  },
]

export function HomeView({
  limitations,
  samples,
  stats,
  onNavigate,
  onRunSampleScan,
  onQuickUploadFile,
  onOpenVideoMode,
  onOpenCameraMode,
}: HomeViewProps) {
  const [showBbox, setShowBbox] = useState(true)
  const [showMask, setShowMask] = useState(true)
  const [showRays, setShowRays] = useState(true)
  const [exploded, setExploded] = useState(true)
  const [activeStage, setActiveStage] = useState(2)
  const [dragOver, setDragOver] = useState(false)

  return (
    <div className="space-y-16 pb-12">
      {/* FULL-WIDTH 3D HERO ROAD SCANNER */}
      <section className="survey-grid relative overflow-hidden rounded-[32px] border border-slate-800 bg-[#0E1117] px-5 py-8 text-white shadow-2xl shadow-slate-900/25 sm:px-9 sm:py-11 lg:px-12 lg:py-12">
        <div className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-amber-500/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 right-12 h-80 w-80 rounded-full bg-cyan-500/15 blur-3xl" />

        <div className="relative grid items-center gap-8 lg:grid-cols-12">
          {/* Left Copy Column */}
          <div className="space-y-6 lg:col-span-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              UBCA398J Capstone · Camera-Only 3D Metrology
            </div>

            <h1 className="font-display text-3xl font-bold leading-[1.08] tracking-tight sm:text-5xl">
              Measure every pothole boundary in 3D precision.
            </h1>

            <p className="max-w-lg text-sm leading-relaxed text-slate-300 sm:text-base">
              Irregular polygon instance segmentation, shadow &amp; puddle rejection, and
              4-point perspective homography — turning ordinary photos, videos, and live
              camera feeds into calibrated physical surface area without LiDAR or drones.
            </p>

            {/* Primary Action CTAs */}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onNavigate('scan')}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-[#0E1117] shadow-lg shadow-amber-500/20 transition hover:bg-amber-400"
              >
                <ScanLine className="h-4 w-4" />
                Open Analyzer
              </button>
              <button
                type="button"
                onClick={onOpenVideoMode}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-3 text-sm font-semibold text-white transition hover:border-cyan-400/50 hover:bg-slate-800"
              >
                <Video className="h-4 w-4 text-cyan-400" />
                Video Tracker
              </button>
              <button
                type="button"
                onClick={onOpenCameraMode}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-3 text-sm font-semibold text-white transition hover:border-amber-400/50 hover:bg-slate-800"
              >
                <Camera className="h-4 w-4 text-amber-400" />
                Live Camera
              </button>
            </div>

            {/* Quick Dropzone */}
            <label
              onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragOver(false)
                const f = e.dataTransfer.files?.[0]
                if (f) onQuickUploadFile(f)
              }}
              className={`flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed px-4 py-3 text-xs transition ${
                dragOver
                  ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700 bg-slate-900/60 text-slate-300 hover:border-cyan-400/60'
              }`}
            >
              <Upload className="h-4 w-4 shrink-0 text-cyan-400" />
              <span>
                <strong className="text-white">Quick drop</strong> a road photo (JPG, PNG, WEBP) to launch instant segmentation
              </span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) onQuickUploadFile(f)
                }}
              />
            </label>
          </div>

          {/* Right Interactive 3D Canvas */}
          <div className="lg:col-span-7">
            <div className="relative h-[340px] overflow-hidden rounded-3xl border border-slate-700/80 bg-[#0B0E14] shadow-inner sm:h-[420px]">
              <HeroRoad3D showBbox={showBbox} showMask={showMask} showRays={showRays} />

              {/* Overlay HUD Readout */}
              <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap gap-2">
                <span className="font-mono-num rounded-full border border-cyan-500/40 bg-[#0E1117]/80 px-3 py-1 text-[11px] font-medium text-cyan-300 backdrop-blur">
                  Mask: 1,792 cm²
                </span>
                <span className="font-mono-num rounded-full border border-red-500/40 bg-[#0E1117]/80 px-3 py-1 text-[11px] font-medium text-red-300 backdrop-blur">
                  Box: 2,684 cm² (+33% err)
                </span>
              </div>

              {/* Layer Toggle Controls */}
              <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowMask((v) => !v)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold backdrop-blur transition ${
                      showMask ? 'bg-cyan-500/90 text-[#0E1117]' : 'bg-slate-800/85 text-slate-300'
                    }`}
                  >
                    Polygon Mask
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBbox((v) => !v)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold backdrop-blur transition ${
                      showBbox ? 'bg-red-500/90 text-white' : 'bg-slate-800/85 text-slate-300'
                    }`}
                  >
                    Bounding Box
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRays((v) => !v)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold backdrop-blur transition ${
                      showRays ? 'bg-amber-500/90 text-[#0E1117]' : 'bg-slate-800/85 text-slate-300'
                    }`}
                  >
                    Homography Rays
                  </button>
                </div>
                <span className="rounded-full bg-[#0E1117]/75 px-2.5 py-1 text-[10px] text-slate-400 backdrop-blur">
                  Move cursor to orbit 3D
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Live Session Summary Strip */}
        <div className="relative mt-8 grid grid-cols-2 gap-3 border-t border-slate-800 pt-6 sm:grid-cols-4">
          {[
            { label: 'Audits completed', value: stats?.total_scans ?? 0, hint: 'Images & videos logged' },
            { label: 'Potholes measured', value: stats?.total_potholes ?? 0, hint: 'Irregular masks counted' },
            { label: 'False positives filtered', value: stats?.total_rejected_fp ?? 0, hint: 'Shadows, puddles, cracks' },
            { label: 'Avg box error removed', value: `${(stats?.avg_overestimation_saved_pct || 33.0).toFixed(1)}%`, hint: 'Mask vs. bounding box' },
          ].map((m) => (
            <div key={m.label} className="rounded-2xl border border-slate-800 bg-slate-900/50 px-4 py-3">
              <div className="font-mono-num text-xl font-bold text-white sm:text-2xl">{m.value}</div>
              <div className="text-xs font-medium text-amber-400">{m.label}</div>
              <div className="text-[11px] text-slate-400">{m.hint}</div>
            </div>
          ))}
        </div>
      </section>

      {/* INTERACTIVE 3D BOX VS MASK COMPARISON */}
      <section className="grid items-center gap-8 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            Core Limitation Solved — Ref [5] Durgapoorani et al. (2026)
          </div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl">
            Why bounding boxes overestimate real road damage.
          </h2>
          <p className="text-sm leading-relaxed text-slate-600">
            Conventional object detectors wrap irregular craters inside rigid rectangles,
            counting healthy surrounding asphalt as damaged pavement. PaveMetric segments
            exact cavity contours and displays both measurements side-by-side on every scan.
          </p>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setExploded((v) => !v)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0E1117] px-4 py-2.5 text-xs font-bold text-amber-400 transition hover:bg-slate-800"
            >
              <Layers className="h-4 w-4" />
              {exploded ? 'Merge Layers' : 'Explode 3D Layers'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('lab')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-amber-600"
            >
              Open Research Lab <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="lg:col-span-7">
          <div className="relative h-[320px] overflow-hidden rounded-3xl border border-slate-200 bg-[#0E1117] shadow-xl">
            <BoxVsMask3D exploded={exploded} />
            <div className="pointer-events-none absolute left-4 top-4 space-y-1.5 text-[11px]">
              <div className="flex items-center gap-2 rounded-full bg-[#0E1117]/80 px-3 py-1 text-red-300 backdrop-blur">
                <span className="h-2.5 w-2.5 rounded-xs bg-red-500/70" /> Rigid Bounding Box (includes intact tarmac)
              </div>
              <div className="flex items-center gap-2 rounded-full bg-[#0E1117]/80 px-3 py-1 text-cyan-300 backdrop-blur">
                <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" /> Irregular Polygon Mask (true cavity pixels)
              </div>
            </div>
            <div className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-[#0E1117]/80 px-2.5 py-1 text-[10px] text-slate-400">
              Drag to rotate 3D
            </div>
          </div>
        </div>
      </section>

      {/* 3D EXPLODED CV PIPELINE */}
      <section className="overflow-hidden rounded-[28px] border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl">
              Five-stage measurement pipeline
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Click any stage to isolate its 3D processing layer and see which research limitation it solves.
            </p>
          </div>
          <span className="font-mono-num rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
            Area = rectified_mask_px × (cm/px)²
          </span>
        </div>

        <div className="grid items-center gap-8 lg:grid-cols-12">
          <div className="h-[320px] overflow-hidden rounded-2xl border border-slate-800 bg-[#0E1117] lg:col-span-6">
            <Pipeline3D activeStage={activeStage} />
          </div>
          <div className="space-y-2.5 lg:col-span-6">
            {PIPELINE_STAGES.map((st, idx) => {
              const active = activeStage === idx
              return (
                <button
                  key={st.title}
                  type="button"
                  onClick={() => setActiveStage(idx)}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    active
                      ? 'border-[#0E1117] bg-[#0E1117] text-white shadow-md'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-amber-400/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold">{st.title}</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        active ? 'bg-amber-500/20 text-amber-300' : 'bg-white text-slate-500'
                      }`}
                    >
                      {st.ref}
                    </span>
                  </div>
                  {active && (
                    <motion.p
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      className="mt-2 text-xs leading-relaxed text-slate-300"
                    >
                      {st.detail}
                    </motion.p>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* RESEARCH LIMITATIONS MATRIX */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl">
              Research limitations addressed
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Every engineering module maps directly to a documented gap from the 15-paper literature survey.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('lab')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition hover:border-amber-500"
          >
            <FlaskConical className="h-3.5 w-3.5 text-amber-500" />
            Explore All 15 Papers
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {limitations.map((item) => (
            <div
              key={item.id}
              className="card-3d flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {item.ref_tags.map((tag) => (
                    <span key={tag} className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {tag}
                    </span>
                  ))}
                </div>
                <p className="text-xs font-medium text-red-700">Gap: {item.limitation}</p>
                <h3 className="font-display text-base font-bold text-[#0E1117]">{item.solution}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{item.how_we_solve}</p>
              </div>
              <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3 text-[11px] font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{item.metric}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* TRY SAMPLE ROAD SCENES */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl">
              Test on calibrated sample scenes
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Each sample includes exact mathematical ground-truth areas, tilted camera warps, shadows, or puddles to verify accuracy live.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenVideoMode}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E1117] px-4 py-2 text-xs font-semibold text-cyan-300 transition hover:bg-slate-800"
          >
            <Film className="h-3.5 w-3.5" />
            Try 6s Sample Road Video
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {samples.map((s) => (
            <button
              key={s.filename}
              type="button"
              onClick={() => onRunSampleScan(s.filename)}
              className="card-3d group overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-xs transition hover:border-amber-400"
            >
              <div className="relative h-44 overflow-hidden bg-slate-900">
                <img
                  src={s.url}
                  alt={s.title}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
                <div className="absolute left-3 top-3 flex gap-1.5">
                  {s.has_a4 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#0E1117]/85 px-2.5 py-0.5 text-[10px] font-semibold text-cyan-300 backdrop-blur">
                      <Ruler className="h-3 w-3" /> A4 Reference
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#0E1117]/85 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300 backdrop-blur">
                      <Eye className="h-3 w-3" /> px² Guardrail
                    </span>
                  )}
                </div>
              </div>
              <div className="space-y-1.5 p-4">
                <h3 className="font-display text-sm font-bold text-[#0E1117] group-hover:text-amber-600">
                  {s.title}
                </h3>
                <p className="text-xs text-slate-600">{s.description}</p>
                {s.ground_truth_area_cm2 && (
                  <p className="font-mono-num pt-1 text-[11px] font-semibold text-emerald-700">
                    Ground truth: {s.ground_truth_area_cm2.toLocaleString()} cm²
                  </p>
                )}
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
