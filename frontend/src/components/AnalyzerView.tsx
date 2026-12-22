import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Camera,
  CheckCircle2,
  Download,
  Film,
  ImagePlus,
  Layers,
  Loader2,
  Play,
  Printer,
  RefreshCw,
  Ruler,
  ScanLine,
  ShieldAlert,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api } from '../api'
import type {
  CalibrationPreset,
  ImageAnalysisResult,
  SampleImage,
  SampleVideo,
  ToastMessage,
  VideoAnalysisResult,
} from '../types'
import { CompareSlider } from './CompareSlider'
import { HomographyCanvas } from './HomographyCanvas'
import { ReliefViewer3D } from './three/ReliefViewer3D'

type InputMode = 'photo' | 'batch' | 'video' | 'camera'
type ResultTab = 'compare' | 'annotated' | 'mask' | 'rectified' | 'relief3d' | 'calibrate'

interface AnalyzerViewProps {
  presets: CalibrationPreset[]
  samples: SampleImage[]
  sampleVideos: SampleVideo[]
  initialMode?: InputMode
  pendingSample: string | null
  pendingFile: File | null
  onClearPending: () => void
  onScanComplete: () => void
  onToast: (text: string, tone?: ToastMessage['tone']) => void
}

export function AnalyzerView({
  presets,
  samples,
  sampleVideos,
  initialMode = 'photo',
  pendingSample,
  pendingFile,
  onClearPending,
  onScanComplete,
  onToast,
}: AnalyzerViewProps) {
  const [inputMode, setInputMode] = useState<InputMode>(initialMode)
  const [resultTab, setResultTab] = useState<ResultTab>('compare')
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Controls
  const [confThr, setConfThr] = useState(0.40)
  const [calMode, setCalMode] = useState<'auto' | 'homography' | 'line' | 'none'>('auto')
  const [presetId, setPresetId] = useState('a4')
  const [customW, setCustomW] = useState(21.0)
  const [customH, setCustomH] = useState(29.7)
  const [applyClahe, setApplyClahe] = useState(true)
  const [rejectShadows, setRejectShadows] = useState(true)
  const [rejectPuddles, setRejectPuddles] = useState(true)
  const [rejectCracks, setRejectCracks] = useState(true)
  const [rejectPatches, setRejectPatches] = useState(true)

  // Photo state
  const [activeFile, setActiveFile] = useState<File | null>(null)
  const [activeSample, setActiveSample] = useState<string | null>(null)
  const [manualPts, setManualPts] = useState<[number, number][]>([])
  const [imgResult, setImgResult] = useState<ImageAnalysisResult | null>(null)

  // Batch state
  const [batchResults, setBatchResults] = useState<ImageAnalysisResult[] | null>(null)

  // Video state
  const [videoFile, setVideoFile] = useState<File | null>(null)
  const [videoSampleFps, setVideoSampleFps] = useState(2.0)
  const [videoResult, setVideoResult] = useState<VideoAnalysisResult | null>(null)

  // Live Camera state
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasCapRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const loopTimerRef = useRef<number | null>(null)
  const [camActive, setCamActive] = useState(false)
  const [camLiveOn, setCamLiveOn] = useState(false)
  const [camOverlay, setCamOverlay] = useState<ImageAnalysisResult | null>(null)
  const [camError, setCamError] = useState<string | null>(null)

  useEffect(() => {
    setInputMode(initialMode)
  }, [initialMode])

  const selectedPreset = presets.find((p) => p.id === presetId) ?? presets[0]
  const refWidthCm = presetId === 'custom' ? customW : selectedPreset?.width_cm ?? 21.0
  const refHeightCm = presetId === 'custom' ? customH : selectedPreset?.height_cm ?? 29.7

  const appendCommonParams = useCallback(
    (fd: FormData, overrideCalMode?: string, pts?: [number, number][]) => {
      fd.append('conf_threshold', String(confThr))
      fd.append('cal_mode', overrideCalMode ?? calMode)
      fd.append('ref_width_cm', String(refWidthCm))
      fd.append('ref_height_cm', String(refHeightCm))
      fd.append('apply_clahe', String(applyClahe))
      fd.append('reject_shadows', String(rejectShadows))
      fd.append('reject_puddles', String(rejectPuddles))
      fd.append('reject_cracks', String(rejectCracks))
      fd.append('reject_patches', String(rejectPatches))
      if (pts && (pts.length === 2 || pts.length === 4)) {
        fd.append('cal_points_json', JSON.stringify(pts))
      }
    },
    [confThr, calMode, refWidthCm, refHeightCm, applyClahe, rejectShadows, rejectPuddles, rejectCracks, rejectPatches]
  )

  const runImageAnalysis = useCallback(
    async (opts?: { file?: File | null; sample?: string | null; overrideCal?: string; pts?: [number, number][] }) => {
      const f = opts?.file !== undefined ? opts.file : activeFile
      const s = opts?.sample !== undefined ? opts.sample : activeSample
      if (!f && !s) {
        onToast('Upload a road photo or select a sample scene first.', 'warning')
        return
      }
      setLoading(true)
      setErrorMsg(null)
      setBatchResults(null)
      try {
        const fd = new FormData()
        if (f) fd.append('file', f)
        else if (s) fd.append('sample_name', s)
        const modeToUse = opts?.overrideCal ?? calMode
        const ptsToUse = opts?.pts ?? manualPts
        appendCommonParams(fd, modeToUse, modeToUse === 'homography' || modeToUse === 'line' ? ptsToUse : undefined)
        const res = await api.analyzeImage(fd)
        setImgResult(res)
        setResultTab('compare')
        onScanComplete()
        onToast(
          `Found ${res.pothole_count} pothole${res.pothole_count === 1 ? '' : 's'} · ${
            res.calibration.is_calibrated && res.total_area_cm2 !== null
              ? `${res.total_area_cm2.toFixed(1)} cm²`
              : `${res.total_area_px.toLocaleString()} px² (uncalibrated)`
          }`,
          res.calibration.is_calibrated ? 'success' : 'info'
        )
      } catch (e: any) {
        setErrorMsg(e?.message || 'Analysis failed.')
        onToast(e?.message || 'Analysis failed.', 'error')
      } finally {
        setLoading(false)
      }
    },
    [activeFile, activeSample, appendCommonParams, calMode, manualPts, onScanComplete, onToast]
  )

  // Handle pending navigation handoff from Home
  useEffect(() => {
    if (pendingFile) {
      setInputMode('photo')
      setActiveFile(pendingFile)
      setActiveSample(null)
      setManualPts([])
      void runImageAnalysis({ file: pendingFile, sample: null })
      onClearPending()
    } else if (pendingSample) {
      setInputMode('photo')
      setActiveSample(pendingSample)
      setActiveFile(null)
      setManualPts([])
      void runImageAnalysis({ file: null, sample: pendingSample })
      onClearPending()
    }
  }, [pendingFile, pendingSample, onClearPending, runImageAnalysis])

  const runBatchAnalysis = async (files: FileList) => {
    const list = Array.from(files).slice(0, 10)
    if (!list.length) return
    setLoading(true)
    setErrorMsg(null)
    setImgResult(null)
    try {
      const fd = new FormData()
      list.forEach((f) => fd.append('files', f))
      appendCommonParams(fd)
      const res = await api.analyzeBatch(fd)
      setBatchResults(res.items)
      onScanComplete()
      onToast(`Batch done: ${res.total_potholes} potholes across ${res.count} photos.`, 'success')
    } catch (e: any) {
      setErrorMsg(e?.message || 'Batch failed.')
    } finally {
      setLoading(false)
    }
  }

  const runVideoAnalysis = async (sampleName?: string) => {
    if (!videoFile && !sampleName) {
      onToast('Upload a video or click Run Sample Video.', 'warning')
      return
    }
    setLoading(true)
    setErrorMsg(null)
    setVideoResult(null)
    try {
      const fd = new FormData()
      if (sampleName) fd.append('sample_name', sampleName)
      else if (videoFile) fd.append('file', videoFile)
      fd.append('sample_fps', String(videoSampleFps))
      fd.append('max_frames', '24')
      appendCommonParams(fd)
      const res = await api.analyzeVideo(fd)
      setVideoResult(res)
      onScanComplete()
      onToast(`Video analyzed: ${res.unique_pothole_count} unique pothole${res.unique_pothole_count === 1 ? '' : 's'} tracked.`, 'success')
    } catch (e: any) {
      setErrorMsg(e?.message || 'Video analysis failed.')
      onToast(e?.message || 'Video analysis failed.', 'error')
    } finally {
      setLoading(false)
    }
  }

  // Live Camera management
  const stopCamera = useCallback(() => {
    if (loopTimerRef.current) {
      window.clearInterval(loopTimerRef.current)
      loopTimerRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    setCamActive(false)
    setCamLiveOn(false)
    setCamOverlay(null)
  }, [])

  useEffect(() => {
    return () => stopCamera()
  }, [stopCamera])

  useEffect(() => {
    if (inputMode !== 'camera') stopCamera()
  }, [inputMode, stopCamera])

  const startCamera = async () => {
    setCamError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setCamActive(true)
      setCamLiveOn(true)
      onToast('Live camera started. Point at road surface or snap a frame.', 'info')
    } catch (err: any) {
      setCamError('Camera permission denied or no camera detected on this device. You can still upload photos or videos.')
    }
  }

  const captureFrameBlob = useCallback(async (quality = 0.76): Promise<Blob | null> => {
    const v = videoRef.current
    const c = canvasCapRef.current
    if (!v || !c || !v.videoWidth) return null
    c.width = v.videoWidth
    c.height = v.videoHeight
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(v, 0, 0, c.width, c.height)
    return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', quality))
  }, [])

  // Periodic live camera frame analysis
  useEffect(() => {
    if (!camActive || !camLiveOn) {
      if (loopTimerRef.current) {
        window.clearInterval(loopTimerRef.current)
        loopTimerRef.current = null
      }
      return
    }
    let busy = false
    loopTimerRef.current = window.setInterval(async () => {
      if (busy) return
      busy = true
      try {
        const blob = await captureFrameBlob(0.65)
        if (blob) {
          const fd = new FormData()
          fd.append('file', blob, 'live.jpg')
          appendCommonParams(fd)
          const res = await api.analyzeFrame(fd)
          setCamOverlay(res)
        }
      } catch {
        // Skip dropped frame quietly
      } finally {
        busy = false
      }
    }, 900)
    return () => {
      if (loopTimerRef.current) {
        window.clearInterval(loopTimerRef.current)
        loopTimerRef.current = null
      }
    }
  }, [camActive, camLiveOn, captureFrameBlob, appendCommonParams])

  const snapAndAnalyzeFull = async () => {
    const blob = await captureFrameBlob(0.92)
    if (!blob) return
    const file = new File([blob], `camera_snap_${Date.now()}.jpg`, { type: 'image/jpeg' })
    stopCamera()
    setInputMode('photo')
    setActiveFile(file)
    setActiveSample(null)
    await runImageAnalysis({ file, sample: null })
  }

  // Override confirm / false positive
  const handleOverride = async (potholeId: string, action: 'confirm' | 'false_positive') => {
    if (!imgResult?.scan_id) return
    try {
      const updated = await api.overridePothole(imgResult.scan_id, potholeId, action)
      setImgResult((prev) => {
        if (!prev) return prev
        const nextPotholes =
          action === 'false_positive'
            ? prev.potholes.filter((p) => p.id !== potholeId)
            : prev.potholes.map((p) => (p.id === potholeId ? { ...p, verified: true } : p))
        return {
          ...prev,
          pothole_count: updated.pothole_count,
          total_area_cm2: updated.total_area_cm2,
          potholes: nextPotholes,
        }
      })
      onScanComplete()
      onToast(action === 'confirm' ? 'Confirmed and saved to audit log.' : 'Removed as false positive.', 'success')
    } catch (e: any) {
      onToast(e?.message || 'Could not update record.', 'error')
    }
  }

  // Export helpers
  const exportJson = () => {
    if (!imgResult) return
    const clean = { ...imgResult, original_image: undefined, annotated_image: undefined, mask_only_image: undefined, rectified_image: undefined, relief: undefined }
    const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `pavemetric_${imgResult.filename}.json`
    a.click()
  }

  const exportCsv = () => {
    if (!imgResult) return
    const header = 'ID,Confidence_Pct,Area_px2,BBox_px2,Overest_Saved_Pct,Area_cm2,Major_cm,Minor_cm,Severity\n'
    const body = imgResult.potholes
      .map(
        (p) =>
          `P${p.index},${(p.confidence * 100).toFixed(1)},${p.area_px},${p.bbox_area_px},${p.overestimation_saved_pct},${p.area_cm2 ?? 'Uncalibrated'},${p.major_axis_cm ?? ''},${p.minor_axis_cm ?? ''},${p.severity.level}`
      )
      .join('\n')
    const blob = new Blob([header + body], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `pavemetric_${imgResult.filename}.csv`
    a.click()
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl">
            Road Damage Analyzer
          </h1>
          <p className="text-xs text-slate-600 sm:text-sm">
            Analyze photos, batches, videos, or live camera feeds with calibrated irregular segmentation and 3D relief.
          </p>
        </div>

        <div className="inline-flex rounded-2xl border border-slate-200 bg-white p-1 shadow-xs">
          {([
            { id: 'photo', label: 'Photo', icon: ImagePlus },
            { id: 'batch', label: 'Batch', icon: Layers },
            { id: 'video', label: 'Video', icon: Video },
            { id: 'camera', label: 'Camera', icon: Camera },
          ] as const).map((tab) => {
            const Icon = tab.icon
            const active = inputMode === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInputMode(tab.id)}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  active ? 'bg-[#0E1117] text-amber-400 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* LEFT SIDEBAR: Calibration & False-Positive Controls */}
        <aside className="space-y-4 lg:col-span-4 xl:col-span-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0E1117]">
              <Ruler className="h-4 w-4 text-amber-500" />
              Scale &amp; Homography
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {([
                { id: 'auto', label: 'Auto A4/Card' },
                { id: 'homography', label: '4-Pt Click' },
                { id: 'line', label: '2-Pt Ruler' },
                { id: 'none', label: 'px² Only' },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setCalMode(m.id)
                    setManualPts([])
                    if ((m.id === 'homography' || m.id === 'line') && imgResult) {
                      setResultTab('calibrate')
                    }
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    calMode === m.id
                      ? 'border-[#0E1117] bg-[#0E1117] text-amber-400'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {calMode !== 'none' && (
              <div className="space-y-2.5">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Reference Object Preset
                  <select
                    value={presetId}
                    onChange={(e) => setPresetId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.width_cm}×{p.height_cm} cm)
                      </option>
                    ))}
                  </select>
                </label>

                {presetId === 'custom' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-slate-600">
                      Width (cm)
                      <input
                        type="number"
                        step="0.1"
                        value={customW}
                        onChange={(e) => setCustomW(parseFloat(e.target.value) || 10)}
                        className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="text-[11px] text-slate-600">
                      Height (cm)
                      <input
                        type="number"
                        step="0.1"
                        value={customH}
                        onChange={(e) => setCustomH(parseFloat(e.target.value) || 10)}
                        className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            <hr className="border-slate-100" />

            {/* Confidence Slider */}
            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs font-semibold text-slate-700">
                <span>Confidence threshold</span>
                <span className="font-mono-num text-amber-600">{Math.round(confThr * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.2}
                max={0.85}
                step={0.05}
                value={confThr}
                onChange={(e) => setConfThr(parseFloat(e.target.value))}
                className="amber-slider w-full"
              />
            </label>

            <hr className="border-slate-100" />

            {/* False-Positive Rejection Filters */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0E1117]">
                <ShieldAlert className="h-3.5 w-3.5 text-cyan-600" />
                False-Positive Filters
              </div>
              {[
                { label: 'CLAHE low-light boost', val: applyClahe, set: setApplyClahe },
                { label: 'Reject cast shadows', val: rejectShadows, set: setRejectShadows },
                { label: 'Reject wet puddles', val: rejectPuddles, set: setRejectPuddles },
                { label: 'Separate linear cracks', val: rejectCracks, set: setRejectCracks },
                { label: 'Reject smooth patches', val: rejectPatches, set: setRejectPatches },
              ].map((t) => (
                <label key={t.label} className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
                  <span>{t.label}</span>
                  <input
                    type="checkbox"
                    checked={t.val}
                    onChange={(e) => t.set(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 accent-amber-500"
                  />
                </label>
              ))}
            </div>

            {inputMode === 'photo' && (activeFile || activeSample) && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void runImageAnalysis()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0E1117] px-4 py-2.5 text-xs font-bold text-amber-400 transition hover:bg-slate-800 disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Re-analyze with Settings
              </button>
            )}
          </div>

          {/* Quick Sample Switcher in Photo Mode */}
          {inputMode === 'photo' && samples.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="mb-2.5 text-xs font-bold text-[#0E1117]">Quick Sample Scenes</div>
              <div className="space-y-1.5">
                {samples.map((s) => (
                  <button
                    key={s.filename}
                    type="button"
                    onClick={() => {
                      setActiveFile(null)
                      setActiveSample(s.filename)
                      setManualPts([])
                      void runImageAnalysis({ file: null, sample: s.filename })
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl border p-1.5 text-left text-[11px] transition ${
                      activeSample === s.filename
                        ? 'border-amber-500 bg-amber-50'
                        : 'border-slate-100 hover:bg-slate-50'
                    }`}
                  >
                    <img src={s.url} alt="" className="h-9 w-12 shrink-0 rounded-lg object-cover" />
                    <span className="line-clamp-2 font-medium text-slate-800">{s.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* RIGHT MAIN WORKSTAGE */}
        <div className="space-y-5 lg:col-span-8 xl:col-span-9">
          {errorMsg && (
            <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
              {errorMsg}
            </div>
          )}

          {/* ---------- PHOTO INPUT MODE ---------- */}
          {inputMode === 'photo' && (
            <div className="space-y-5">
              {/* Upload bar */}
              <label className="flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-slate-300 bg-white px-5 py-4 transition hover:border-amber-400">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0E1117] text-amber-400">
                    <Upload className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[#0E1117]">
                      {activeFile ? activeFile.name : activeSample ? `Sample: ${activeSample}` : 'Upload a road pothole photograph'}
                    </div>
                    <div className="text-xs text-slate-500">JPG, PNG, WEBP · Best with flat A4 sheet or ID card beside pothole</div>
                  </div>
                </div>
                <span className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-[#0E1117]">
                  Choose Photo
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) {
                      setActiveFile(f)
                      setActiveSample(null)
                      setManualPts([])
                      void runImageAnalysis({ file: f, sample: null })
                    }
                  }}
                />
              </label>

              {loading && (
                <div className="relative overflow-hidden rounded-3xl border border-slate-800 bg-[#0E1117] p-16 text-center text-white">
                  <div className="animate-scan-beam pointer-events-none absolute left-0 right-0 h-1 bg-amber-400 shadow-[0_0_24px_rgba(245,158,11,0.95)]" />
                  <Loader2 className="mx-auto h-9 w-9 animate-spin text-amber-400" />
                  <p className="mt-3 font-display text-lg font-bold">Segmenting irregular boundaries &amp; checking calibration...</p>
                  <p className="mt-1 text-xs text-slate-400">Running shadow normalization, aggregate texture check &amp; planar homography</p>
                </div>
              )}

              {!loading && imgResult && (
                <div className="space-y-5">
                  {/* KPI Strip */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="text-[11px] font-medium text-slate-500">Potholes Found</div>
                      <div className="font-mono-num mt-1 text-2xl font-bold text-[#0E1117]">{imgResult.pothole_count}</div>
                      <div className="text-[11px] text-slate-500">{imgResult.processing_ms.toFixed(0)} ms</div>
                    </div>
                    <div className={`rounded-2xl border p-4 ${imgResult.calibration.is_calibrated ? 'border-cyan-300 bg-cyan-50/70' : 'border-amber-300 bg-amber-50/70'}`}>
                      <div className="text-[11px] font-medium text-slate-700">
                        {imgResult.calibration.is_calibrated ? 'Calibrated Surface Area' : 'Uncalibrated Pixel Area'}
                      </div>
                      <div className="font-mono-num mt-1 text-2xl font-bold text-[#0E1117]">
                        {imgResult.calibration.is_calibrated && imgResult.total_area_cm2 !== null
                          ? `${imgResult.total_area_cm2.toFixed(1)} cm²`
                          : `${imgResult.total_area_px.toLocaleString()} px²`}
                      </div>
                      <div className="text-[10px] font-semibold text-slate-600">{imgResult.calibration.method_label}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="text-[11px] font-medium text-slate-500">Box Error Removed</div>
                      <div className="font-mono-num mt-1 text-2xl font-bold text-emerald-700">
                        {imgResult.overestimation_saved_pct.toFixed(1)}%
                      </div>
                      <div className="text-[11px] text-slate-500">vs. rectangular box</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="text-[11px] font-medium text-slate-500">False Positives Filtered</div>
                      <div className="font-mono-num mt-1 text-2xl font-bold text-cyan-700">{imgResult.rejected_count}</div>
                      <div className="text-[11px] text-slate-500">Shadows, puddles, cracks</div>
                    </div>
                  </div>

                  {/* View Mode Tabs + Exports */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
                      {([
                        { id: 'compare', label: 'Compare Slider' },
                        { id: 'annotated', label: 'Full Overlay' },
                        { id: 'mask', label: 'Mask Only' },
                        { id: 'relief3d', label: '3D Relief View' },
                        ...(imgResult.rectified_image ? [{ id: 'rectified', label: 'Rectified Plane' }] : []),
                        { id: 'calibrate', label: 'Manual Calibrate' },
                      ] as { id: ResultTab; label: string }[]).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setResultTab(t.id)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                            resultTab === t.id ? 'bg-[#0E1117] text-amber-400' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex gap-1.5">
                      <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-amber-400">
                        <Download className="h-3.5 w-3.5" /> CSV
                      </button>
                      <button type="button" onClick={exportJson} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-amber-400">
                        <Download className="h-3.5 w-3.5" /> JSON
                      </button>
                      <button type="button" onClick={() => window.print()} className="no-print inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-amber-400">
                        <Printer className="h-3.5 w-3.5" /> Print
                      </button>
                    </div>
                  </div>

                  {/* Calibration Note */}
                  <div className={`rounded-xl border px-4 py-2.5 text-xs ${imgResult.calibration.is_calibrated ? 'border-cyan-200 bg-cyan-50 text-cyan-950' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
                    <strong>Calibration status:</strong> {imgResult.calibration.note}
                  </div>

                  {/* Visual Stage */}
                  <div className="rounded-3xl border border-slate-200 bg-white p-3 shadow-xs">
                    {resultTab === 'compare' && imgResult.original_image && imgResult.annotated_image && (
                      <CompareSlider
                        beforeUrl={imgResult.original_image}
                        afterUrl={imgResult.annotated_image}
                        beforeLabel="Raw Road Image"
                        afterLabel="Irregular Mask + Filtered FP"
                      />
                    )}
                    {resultTab === 'annotated' && imgResult.annotated_image && (
                      <img src={imgResult.annotated_image} alt="Annotated" className="w-full rounded-2xl" />
                    )}
                    {resultTab === 'mask' && imgResult.mask_only_image && (
                      <img src={imgResult.mask_only_image} alt="Mask Only" className="w-full rounded-2xl" />
                    )}
                    {resultTab === 'rectified' && imgResult.rectified_image && (
                      <div className="space-y-2">
                        <img src={imgResult.rectified_image} alt="Homography rectified view" className="w-full rounded-2xl border border-cyan-500/40" />
                        <p className="text-center text-[11px] text-slate-500">Top-down perspective-rectified projection via planar homography.</p>
                      </div>
                    )}
                    {resultTab === 'relief3d' && imgResult.relief && (
                      <ReliefViewer3D relief={imgResult.relief} textureDataUrl={imgResult.annotated_image} />
                    )}
                    {resultTab === 'calibrate' && imgResult.original_image && (
                      <HomographyCanvas
                        imageUrl={imgResult.original_image}
                        naturalWidth={imgResult.width}
                        naturalHeight={imgResult.height}
                        mode={calMode === 'line' ? 'line' : 'homography'}
                        points={manualPts}
                        onAddPoint={(pt) => {
                          const next = [...manualPts, pt]
                          setManualPts(next)
                          const needed = calMode === 'line' ? 2 : 4
                          if (next.length === needed) {
                            const useMode = calMode === 'line' ? 'line' : 'homography'
                            setCalMode(useMode)
                            void runImageAnalysis({ overrideCal: useMode, pts: next })
                          }
                        }}
                        onReset={() => setManualPts([])}
                      />
                    )}
                  </div>

                  {/* Per-Pothole Detailed Cards */}
                  {imgResult.potholes.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="font-display text-lg font-bold text-[#0E1117]">Detected pothole breakdown</h3>
                      <div className="grid gap-3 md:grid-cols-2">
                        {imgResult.potholes.map((p) => (
                          <div key={p.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-display text-base font-bold text-[#0E1117]">Pothole P{p.index}</span>
                                  <span
                                    className="rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white"
                                    style={{ backgroundColor: p.severity.color }}
                                  >
                                    {p.severity.level}
                                  </span>
                                  {p.verified && (
                                    <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                      <CheckCircle2 className="h-3 w-3" /> Verified
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1 text-[11px] text-slate-600">{p.severity.action}</p>
                              </div>
                              <span className="font-mono-num rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold text-slate-800">
                                {Math.round(p.confidence * 100)}%
                              </span>
                            </div>

                            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                              <div className="rounded-xl bg-slate-50 p-2.5">
                                <div className="text-[10px] text-slate-500">Mask Surface Area</div>
                                <div className="font-mono-num font-bold text-[#0E1117]">
                                  {p.area_cm2 !== null ? `${p.area_cm2.toFixed(1)} cm²` : `${p.area_px.toLocaleString()} px²`}
                                </div>
                                <div className="text-[10px] text-slate-400">{p.area_px.toLocaleString()} foreground px</div>
                              </div>
                              <div className="rounded-xl bg-emerald-50 p-2.5">
                                <div className="text-[10px] text-emerald-700">Box Overest. Saved</div>
                                <div className="font-mono-num font-bold text-emerald-900">−{p.overestimation_saved_pct}%</div>
                                <div className="text-[10px] text-emerald-700">Box: {p.bbox_area_px.toLocaleString()} px²</div>
                              </div>
                            </div>

                            {p.major_axis_cm !== null && p.minor_axis_cm !== null && (
                              <div className="font-mono-num mt-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
                                <span>Major: {p.major_axis_cm} cm</span>
                                <span>Minor: {p.minor_axis_cm} cm</span>
                                <span>Perimeter: {p.perimeter_cm} cm</span>
                              </div>
                            )}

                            <div className="mt-3 flex gap-2 border-t border-slate-100 pt-2.5">
                              <button
                                type="button"
                                onClick={() => void handleOverride(p.id, 'confirm')}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-50 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOverride(p.id, 'false_positive')}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-red-50 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> False Positive
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Rejected False Positives Inspector */}
                  {imgResult.rejected_regions.filter((r) => r.reason !== 'low_conf').length > 0 && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <h4 className="mb-2 text-xs font-bold text-[#0E1117]">
                        Filtered false positives (research limitation #2 defense)
                      </h4>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {imgResult.rejected_regions
                          .filter((r) => r.reason !== 'low_conf')
                          .map((r) => (
                            <div key={r.id} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11px]">
                              <span className="font-bold uppercase text-cyan-800">{r.reason}</span>
                              <span className="ml-2 font-mono-num text-slate-500">{r.area_px.toLocaleString()} px²</span>
                              <p className="mt-0.5 text-slate-600">{r.detail}</p>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!loading && !imgResult && (
                <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center">
                  <ScanLine className="mx-auto h-10 w-10 text-amber-500" />
                  <h3 className="mt-3 font-display text-lg font-bold text-[#0E1117]">Ready to inspect road pavement</h3>
                  <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                    Upload your own road photograph above or click any calibrated sample scene on the left to inspect segmentation masks and 3D relief.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ---------- BATCH MODE ---------- */}
          {inputMode === 'batch' && (
            <div className="space-y-5">
              <label className="flex cursor-pointer flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-slate-300 bg-white p-10 text-center transition hover:border-amber-400">
                <Layers className="h-9 w-9 text-amber-500" />
                <div>
                  <div className="text-sm font-bold text-[#0E1117]">Upload up to 10 road photos for batch audit</div>
                  <div className="text-xs text-slate-500">Applies active calibration &amp; false-positive filters to every image</div>
                </div>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => e.target.files && void runBatchAnalysis(e.target.files)}
                />
              </label>

              {loading && (
                <div className="rounded-2xl bg-[#0E1117] p-10 text-center text-white">
                  <Loader2 className="mx-auto h-8 w-8 animate-spin text-amber-400" />
                  <p className="mt-2 text-sm font-semibold">Processing batch photos...</p>
                </div>
              )}

              {batchResults && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {batchResults.map((r, i) => (
                    <button
                      key={`${r.filename}-${i}`}
                      type="button"
                      onClick={() => {
                        setImgResult(r)
                        setInputMode('photo')
                        setResultTab('compare')
                      }}
                      className="overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-xs transition hover:border-amber-400"
                    >
                      {r.annotated_image && <img src={r.annotated_image} alt={r.filename} className="h-40 w-full object-cover" />}
                      <div className="p-3">
                        <div className="truncate text-xs font-bold text-[#0E1117]">{r.filename}</div>
                        <div className="font-mono-num mt-1 text-[11px] text-slate-600">
                          {r.pothole_count} potholes ·{' '}
                          {r.total_area_cm2 !== null ? `${r.total_area_cm2.toFixed(1)} cm²` : `${r.total_area_px.toLocaleString()} px²`}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ---------- VIDEO MODE ---------- */}
          {inputMode === 'video' && (
            <div className="space-y-5">
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#0E1117]">Video road-pass tracker (anti double-count)</h2>
                    <p className="text-xs text-slate-600">
                      Samples frames from MP4, MOV, AVI, or WEBM videos and runs motion-aware IoU tracking so each pothole is counted once.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <span>Sample FPS:</span>
                    <select
                      value={videoSampleFps}
                      onChange={(e) => setVideoSampleFps(parseFloat(e.target.value))}
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                    >
                      <option value={1}>1 fps (fast)</option>
                      <option value={2}>2 fps (balanced)</option>
                      <option value={3}>3 fps (detailed)</option>
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap gap-3">
                  <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 px-4 py-3 text-xs font-semibold text-slate-700 transition hover:border-amber-400">
                    <Film className="h-4 w-4 text-amber-500" />
                    {videoFile ? videoFile.name : 'Select MP4 / MOV / AVI / WEBM'}
                    <input
                      type="file"
                      accept="video/*"
                      className="hidden"
                      onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={loading || !videoFile}
                    onClick={() => void runVideoAnalysis()}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#0E1117] px-5 py-3 text-xs font-bold text-amber-400 disabled:opacity-40"
                  >
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    Analyze Video
                  </button>
                  {sampleVideos[0] && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void runVideoAnalysis(sampleVideos[0].filename)}
                      className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-50 px-4 py-3 text-xs font-bold text-cyan-900 hover:bg-cyan-100"
                    >
                      <Video className="h-4 w-4" />
                      Run 6s Sample Video
                    </button>
                  )}
                </div>
              </div>

              {loading && (
                <div className="rounded-3xl bg-[#0E1117] p-14 text-center text-white">
                  <Loader2 className="mx-auto h-9 w-9 animate-spin text-cyan-400" />
                  <p className="mt-3 font-display text-lg font-bold">Tracking unique potholes across video frames...</p>
                </div>
              )}

              {videoResult && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="text-[11px] text-slate-500">Unique Potholes</div>
                      <div className="font-mono-num text-2xl font-bold text-[#0E1117]">{videoResult.unique_pothole_count}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="text-[11px] text-slate-500">Frames Sampled</div>
                      <div className="font-mono-num text-2xl font-bold text-cyan-700">{videoResult.sampled_frames}</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="text-[11px] text-slate-500">Video Duration</div>
                      <div className="font-mono-num text-2xl font-bold text-[#0E1117]">{videoResult.duration_s}s</div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <div className="text-[11px] text-slate-500">Processing Time</div>
                      <div className="font-mono-num text-2xl font-bold text-amber-600">{(videoResult.processing_ms / 1000).toFixed(1)}s</div>
                    </div>
                  </div>

                  {/* Timeline Chart */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <h3 className="font-display mb-3 text-sm font-bold text-[#0E1117]">Pothole detections over time</h3>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={videoResult.timeline}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="timestamp_s" unit="s" fontSize={11} />
                          <YAxis allowDecimals={false} fontSize={11} />
                          <Tooltip />
                          <Area type="monotone" dataKey="count" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.2} name="Potholes in frame" />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Unique Tracked Potholes Table */}
                  {videoResult.unique_tracks.length > 0 && (
                    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-4">
                      <h3 className="font-display mb-3 text-sm font-bold text-[#0E1117]">Unique tracked potholes (deduplicated)</h3>
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 pr-3">Track</th>
                            <th className="py-2 px-3">Visible Window</th>
                            <th className="py-2 px-3">Frames</th>
                            <th className="py-2 px-3">Peak Area</th>
                            <th className="py-2 px-3">Conf</th>
                            <th className="py-2 px-3">Severity</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {videoResult.unique_tracks.map((tr) => (
                            <tr key={tr.track_id}>
                              <td className="font-mono-num py-2 pr-3 font-bold text-[#0E1117]">{tr.track_id}</td>
                              <td className="font-mono-num py-2 px-3 text-slate-600">{tr.first_seen_s}s – {tr.last_seen_s}s</td>
                              <td className="font-mono-num py-2 px-3">{tr.frames_seen}</td>
                              <td className="font-mono-num py-2 px-3 font-semibold">
                                {tr.peak_area_cm2 !== null ? `${tr.peak_area_cm2.toFixed(1)} cm²` : `${tr.peak_area_px.toLocaleString()} px²`}
                              </td>
                              <td className="font-mono-num py-2 px-3">{Math.round(tr.peak_confidence * 100)}%</td>
                              <td className="py-2 px-3">
                                <span className="rounded-full px-2 py-0.5 text-[10px] font-bold text-white" style={{ backgroundColor: tr.severity.color }}>
                                  {tr.severity.level}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Annotated Keyframes Gallery */}
                  {videoResult.keyframes.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="font-display text-sm font-bold text-[#0E1117]">Annotated keyframes</h3>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {videoResult.keyframes.map((kf) => (
                          <div key={kf.frame_idx} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                            <img src={kf.image} alt={`Frame at ${kf.timestamp_s}s`} className="w-full" />
                            <div className="flex items-center justify-between px-3 py-2 text-[11px]">
                              <span className="font-mono-num font-bold text-[#0E1117]">t = {kf.timestamp_s}s</span>
                              <span className="text-slate-600">{kf.count} pothole{kf.count === 1 ? '' : 's'}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Peak Frame 3D Relief */}
                  {videoResult.peak_frame?.relief && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <h3 className="font-display mb-3 text-sm font-bold text-[#0E1117]">Peak frame — 3D surface relief</h3>
                      <ReliefViewer3D
                        relief={videoResult.peak_frame.relief}
                        textureDataUrl={videoResult.peak_frame.annotated_image}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ---------- LIVE CAMERA MODE ---------- */}
          {inputMode === 'camera' && (
            <div className="space-y-4">
              <div className="relative overflow-hidden rounded-3xl border border-slate-800 bg-[#0E1117] shadow-xl">
                <div className="relative aspect-video w-full bg-black">
                  <video ref={videoRef} playsInline muted className="h-full w-full object-contain" />
                  <canvas ref={canvasCapRef} className="hidden" />

                  {/* Live SVG irregular polygon overlay */}
                  {camActive && camOverlay && (
                    <svg
                      className="pointer-events-none absolute inset-0 h-full w-full"
                      viewBox={`0 0 ${camOverlay.width} ${camOverlay.height}`}
                      preserveAspectRatio="xMidYMid meet"
                    >
                      {camOverlay.potholes.map((p) => (
                        <g key={p.id}>
                          <polygon
                            points={p.polygon.map((pt) => `${pt[0]},${pt[1]}`).join(' ')}
                            fill="rgba(6, 182, 212, 0.28)"
                            stroke={p.severity.color}
                            strokeWidth={4}
                          />
                          <text
                            x={p.bbox[0]}
                            y={Math.max(24, p.bbox[1] - 8)}
                            fill="#FBBF24"
                            fontSize={22}
                            fontWeight="700"
                          >
                            {p.area_cm2 !== null ? `${p.area_cm2.toFixed(0)} cm²` : `${p.area_px.toLocaleString()} px²`}
                          </text>
                        </g>
                      ))}
                    </svg>
                  )}

                  {!camActive && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
                      <Camera className="h-12 w-12 text-amber-400" />
                      <h3 className="font-display text-xl font-bold">Live Road Inspection Camera</h3>
                      <p className="max-w-md text-xs text-slate-300">
                        Use your laptop webcam or smartphone rear camera for real-time pothole polygon overlays. Snap any frame to run full homography &amp; 3D relief inspection.
                      </p>
                      {camError && <p className="rounded-xl bg-red-500/20 px-4 py-2 text-xs text-red-200">{camError}</p>}
                      <button
                        type="button"
                        onClick={() => void startCamera()}
                        className="rounded-xl bg-amber-500 px-6 py-3 text-sm font-bold text-[#0E1117] hover:bg-amber-400"
                      >
                        Start Live Camera
                      </button>
                    </div>
                  )}
                </div>

                {camActive && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-4 py-3 text-xs text-white">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1.5 font-mono-num text-cyan-300">
                        <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                        {camOverlay ? `${camOverlay.pothole_count} pothole(s) · ${camOverlay.processing_ms.toFixed(0)}ms` : 'Scanning...'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setCamLiveOn((v) => !v)}
                        className="rounded-lg border border-slate-700 px-3 py-1.5 font-semibold text-slate-200 hover:border-cyan-400"
                      >
                        {camLiveOn ? 'Pause Live AI' : 'Resume Live AI'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void snapAndAnalyzeFull()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-1.5 font-bold text-[#0E1117] hover:bg-amber-400"
                      >
                        <Camera className="h-3.5 w-3.5" /> Snap &amp; Measure 3D
                      </button>
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-600/80 px-3 py-1.5 font-semibold text-white hover:bg-red-600"
                      >
                        <Square className="h-3 w-3" /> Stop
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
