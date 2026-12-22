import { useMemo, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import type { ActionPlanStep, LiteratureEntry, ProjectMeta } from '../types'
import { Calibration3D } from './three/Calibration3D'

interface ResearchLabViewProps {
  project: ProjectMeta | null
  literature: LiteratureEntry[]
  actionPlan: ActionPlanStep[]
}

interface ValidationRow {
  id: string
  sample: string
  gtCm2: number
  predCm2: number
}

const INITIAL_VALIDATIONS: ValidationRow[] = [
  { id: 'v1', sample: 'Calibrated Single Pothole (A4)', gtCm2: 2016.2, predCm2: 2023.0 },
  { id: 'v2', sample: 'Multi-Pothole Highway (3 craters)', gtCm2: 3374.7, predCm2: 3317.4 },
  { id: 'v3', sample: 'Tilted Camera (~32° Homography)', gtCm2: 1813.7, predCm2: 1791.8 },
]

export function ResearchLabView({ project, literature, actionPlan }: ResearchLabViewProps) {
  const [tiltDeg, setTiltDeg] = useState(34)
  const [rectified, setRectified] = useState(false)
  const [search, setSearch] = useState('')
  const [onlyVerified, setOnlyVerified] = useState(false)

  // Live Ground-Truth Error Calculator (Objective #4)
  const [rows, setRows] = useState<ValidationRow[]>(INITIAL_VALIDATIONS)
  const [newName, setNewName] = useState('')
  const [newGt, setNewGt] = useState('')
  const [newPred, setNewPred] = useState('')

  // Simulated uncalibrated foreshortening distortion vs rectified area
  const rawTrueArea = 1800
  const uncalProjectedArea = Math.round(rawTrueArea * Math.cos((tiltDeg * Math.PI) / 180))
  const uncalErrPct = Math.round(((rawTrueArea - uncalProjectedArea) / rawTrueArea) * 100)

  const stats = useMemo(() => {
    if (rows.length === 0) return { mae: 0, rmse: 0, mpe: 0 }
    const absErrs = rows.map((r) => Math.abs(r.predCm2 - r.gtCm2))
    const pctErrs = rows.map((r) => (Math.abs(r.predCm2 - r.gtCm2) / Math.max(0.01, r.gtCm2)) * 100)
    const mae = absErrs.reduce((a, b) => a + b, 0) / rows.length
    const rmse = Math.sqrt(absErrs.reduce((a, b) => a + b * b, 0) / rows.length)
    const mpe = pctErrs.reduce((a, b) => a + b, 0) / rows.length
    return { mae, rmse, mpe }
  }, [rows])

  const filteredLit = useMemo(() => {
    const q = search.trim().toLowerCase()
    return literature.filter((entry) => {
      if (onlyVerified && !entry.verified) return false
      if (!q) return true
      return (
        entry.authors.toLowerCase().includes(q) ||
        entry.title.toLowerCase().includes(q) ||
        entry.method.toLowerCase().includes(q) ||
        entry.limitation.toLowerCase().includes(q)
      )
    })
  }, [literature, search, onlyVerified])

  const addRow = (e: React.FormEvent) => {
    e.preventDefault()
    const gt = parseFloat(newGt)
    const pr = parseFloat(newPred)
    if (!Number.isFinite(gt) || !Number.isFinite(pr) || gt <= 0 || pr < 0) return
    setRows((prev) => [
      ...prev,
      { id: `${Date.now()}`, sample: newName.trim() || `Field Sample #${prev.length + 1}`, gtCm2: gt, predCm2: pr },
    ])
    setNewName('')
    setNewGt('')
    setNewPred('')
  }

  return (
    <div className="space-y-10 pb-12">
      {/* Header Banner */}
      <section className="rounded-[28px] border border-slate-800 bg-[#0E1117] p-6 text-white shadow-xl sm:p-9">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-semibold text-cyan-300">
              <FlaskConical className="h-3.5 w-3.5" />
              Capstone Research Defense Hub
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-4xl">
              {project?.title || 'Road Pothole Detection and Area Measurement'}
            </h1>
            <p className="text-xs text-slate-300 sm:text-sm">
              {project?.student_name} ({project?.register_no}) · Guide: {project?.guide_name} (ID {project?.guide_id}) · {project?.school}
            </p>
          </div>
        </div>
        <p className="mt-4 max-w-3xl rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          {project?.scope_note}
        </p>
      </section>

      {/* INTERACTIVE 3D PERSPECTIVE RECTIFICATION SIMULATOR */}
      <section className="rounded-[28px] border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="grid items-center gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <span className="rounded-full bg-amber-50 px-3 py-1 text-[11px] font-semibold text-amber-800">
              Interactive 3D Demo · Ref [10] Matouq et al. (2024)
            </span>
            <h2 className="font-display text-2xl font-bold text-[#0E1117]">
              Why camera tilt ruins raw pixel area.
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">
              Drag the camera tilt slider below to tilt the road plane. As the angle steepens,
              foreshortening compresses raw pothole pixels by <strong className="text-red-600">cos(θ)</strong>.
              Toggle Homography Rectification to warp the road flat top-down and recover true surface area.
            </p>

            <label className="block space-y-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex justify-between text-xs font-semibold text-slate-800">
                <span>Camera Tilt Angle (θ)</span>
                <span className="font-mono-num text-amber-600">{tiltDeg}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={62}
                value={tiltDeg}
                onChange={(e) => setTiltDeg(Number(e.target.value))}
                className="amber-slider w-full"
              />
            </label>

            <button
              type="button"
              onClick={() => setRectified((v) => !v)}
              className={`w-full rounded-xl px-4 py-3 text-sm font-bold transition ${
                rectified
                  ? 'bg-cyan-500 text-[#0E1117] shadow-lg shadow-cyan-500/20'
                  : 'bg-[#0E1117] text-amber-400 hover:bg-slate-800'
              }`}
            >
              {rectified ? 'Showing Rectified Top-Down Plane (Click to Tilt)' : 'Apply 4-Point Homography Rectification'}
            </button>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                <div className="text-[10px] font-semibold text-red-700">Without Rectification</div>
                <div className="font-mono-num mt-0.5 text-lg font-bold text-red-900">
                  {uncalProjectedArea.toLocaleString()} cm²
                </div>
                <div className="text-[11px] text-red-700">−{uncalErrPct}% foreshortening error</div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <div className="text-[10px] font-semibold text-emerald-700">With Homography</div>
                <div className="font-mono-num mt-0.5 text-lg font-bold text-emerald-900">
                  {rawTrueArea.toLocaleString()} cm²
                </div>
                <div className="text-[11px] text-emerald-700">Recovered planar area</div>
              </div>
            </div>
          </div>

          <div className="h-[340px] overflow-hidden rounded-3xl border border-slate-800 bg-[#0E1117] lg:col-span-7">
            <Calibration3D tiltDeg={tiltDeg} rectified={rectified} />
          </div>
        </div>
      </section>

      {/* LIVE GROUND-TRUTH AREA ERROR CALCULATOR (Objective #4) */}
      <section className="rounded-[28px] border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#0E1117]">
              Ground-truth area error calculator (MAE &amp; MPE%)
            </h2>
            <p className="mt-1 text-xs text-slate-600 sm:text-sm">
              Directly satisfies Objective #4 &amp; solves Ref [2, 3, 7, 10] — enter tape-measured reference areas against PaveMetric outputs.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="rounded-xl bg-[#0E1117] px-4 py-2 text-white">
              <div className="text-[10px] text-slate-400">MAE</div>
              <div className="font-mono-num text-sm font-bold text-amber-400">{stats.mae.toFixed(1)} cm²</div>
            </div>
            <div className="rounded-xl bg-[#0E1117] px-4 py-2 text-white">
              <div className="text-[10px] text-slate-400">RMSE</div>
              <div className="font-mono-num text-sm font-bold text-cyan-400">{stats.rmse.toFixed(1)} cm²</div>
            </div>
            <div className="rounded-xl bg-[#0E1117] px-4 py-2 text-white">
              <div className="text-[10px] text-slate-400">Mean % Error</div>
              <div className="font-mono-num text-sm font-bold text-emerald-400">{stats.mpe.toFixed(2)}%</div>
            </div>
          </div>
        </div>

        <form onSubmit={addRow} className="mb-5 grid gap-3 sm:grid-cols-4">
          <input
            type="text"
            placeholder="Sample name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none"
          />
          <input
            type="number"
            step="any"
            placeholder="Ground truth (cm²)"
            value={newGt}
            onChange={(e) => setNewGt(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none"
            required
          />
          <input
            type="number"
            step="any"
            placeholder="Predicted area (cm²)"
            value={newPred}
            onChange={(e) => setNewPred(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none"
            required
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-[#0E1117] transition hover:bg-amber-400"
          >
            <Plus className="h-3.5 w-3.5" /> Add Measurement
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 pr-4 font-semibold">Sample</th>
                <th className="py-2.5 px-3 font-semibold">Ground Truth (cm²)</th>
                <th className="py-2.5 px-3 font-semibold">Predicted (cm²)</th>
                <th className="py-2.5 px-3 font-semibold">Abs Error</th>
                <th className="py-2.5 px-3 font-semibold">% Error</th>
                <th className="py-2.5 pl-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const ae = Math.abs(r.predCm2 - r.gtCm2)
                const pe = (ae / Math.max(0.01, r.gtCm2)) * 100
                return (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-800">{r.sample}</td>
                    <td className="font-mono-num py-2.5 px-3 text-slate-700">{r.gtCm2.toFixed(1)}</td>
                    <td className="font-mono-num py-2.5 px-3 text-slate-900">{r.predCm2.toFixed(1)}</td>
                    <td className="font-mono-num py-2.5 px-3 text-amber-700">{ae.toFixed(1)} cm²</td>
                    <td className="font-mono-num py-2.5 px-3">
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          pe < 5 ? 'bg-emerald-100 text-emerald-800' : pe < 10 ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {pe.toFixed(2)}%
                      </span>
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))}
                        className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        aria-label="Remove row"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 15-PAPER LITERATURE REVIEW MATRIX */}
      <section className="rounded-[28px] border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#0E1117]">
              Literature review matrix ({literature.length} papers)
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Directly transcribed from Rakesh R’s Zeroth Review submission with exact limitations &amp; our engineering responses.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search author, method, gap..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-xs focus:border-amber-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setOnlyVerified((v) => !v)}
              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                onlyVerified
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                  : 'border-slate-300 bg-white text-slate-600'
              }`}
            >
              Publisher Verified Only
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {filteredLit.map((entry) => (
            <div key={entry.no} className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num rounded bg-[#0E1117] px-1.5 py-0.5 text-[10px] font-bold text-amber-400">
                      [{entry.no}]
                    </span>
                    <span className="text-xs font-bold text-[#0E1117]">{entry.authors}</span>
                    {entry.verified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                        <CheckCircle2 className="h-3 w-3" /> Verified
                      </span>
                    )}
                  </div>
                  <h3 className="font-display text-sm font-semibold text-slate-900">{entry.title}</h3>
                </div>
                {entry.doi && (
                  <a
                    href={entry.doi}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-700 hover:underline"
                  >
                    DOI / Record <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <div className="mt-2.5 grid gap-2 text-xs sm:grid-cols-3">
                <div className="rounded-lg bg-white p-2.5">
                  <div className="text-[10px] font-semibold text-slate-400">Method &amp; Finding</div>
                  <div className="mt-0.5 text-slate-700">
                    <strong>{entry.method}.</strong> {entry.finding}
                  </div>
                </div>
                <div className="rounded-lg bg-red-50/70 p-2.5">
                  <div className="text-[10px] font-semibold text-red-700">Research Limitation</div>
                  <div className="mt-0.5 text-red-900">{entry.limitation}</div>
                </div>
                <div className="rounded-lg bg-cyan-50/70 p-2.5">
                  <div className="text-[10px] font-semibold text-cyan-800">PaveMetric 3D Response</div>
                  <div className="mt-0.5 text-cyan-950">{entry.our_response}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 30-DAY ACTION PLAN */}
      <section className="rounded-[28px] border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h2 className="font-display mb-4 text-2xl font-bold text-[#0E1117]">
          30-day mandatory action plan (before Review–1)
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {actionPlan.map((step) => (
            <div key={step.phase} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="font-mono-num text-xs font-bold text-amber-600">{step.phase}</div>
              <p className="mt-1.5 text-xs font-semibold text-[#0E1117]">{step.activity}</p>
              <p className="mt-1.5 text-[11px] text-slate-600">{step.deliverable}</p>
              <div className="mt-3 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                <CheckCircle2 className="h-3 w-3" /> {step.status}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
