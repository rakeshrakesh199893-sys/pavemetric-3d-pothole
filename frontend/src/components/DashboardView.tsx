import { useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Cpu, Download, Printer, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { api } from '../api'
import type { EvaluationData, HealthStatus, HistoryItem, StatsResponse, ToastMessage } from '../types'

interface DashboardViewProps {
  stats: StatsResponse | null
  history: HistoryItem[]
  evaluation: EvaluationData | null
  health: HealthStatus | null
  onRefresh: () => void
  onToast: (text: string, tone?: ToastMessage['tone']) => void
}

export function DashboardView({
  stats,
  history,
  evaluation,
  health,
  onRefresh,
  onToast,
}: DashboardViewProps) {
  const [query, setQuery] = useState('')
  const [lightbox, setLightbox] = useState<HistoryItem | null>(null)

  const sevData = [
    { name: 'Low', value: stats?.severity_totals?.Low ?? 0, color: '#10B981' },
    { name: 'Moderate', value: stats?.severity_totals?.Moderate ?? 0, color: '#F59E0B' },
    { name: 'Severe', value: stats?.severity_totals?.Severe ?? 0, color: '#EF4444' },
  ].filter((d) => d.value > 0)

  const filtered = history.filter((h) =>
    h.filename.toLowerCase().includes(query.trim().toLowerCase())
  )

  const handleDelete = async (id: string) => {
    try {
      await api.deleteHistory(id)
      onRefresh()
      onToast('Audit record deleted.', 'info')
    } catch {
      onToast('Could not delete record.', 'error')
    }
  }

  const exportAllCsv = () => {
    const header = 'ID,Timestamp,Type,Filename,Calibrated,Potholes,Rejected_FP,Area_px2,Area_cm2,Overest_Saved_Pct,Avg_Conf_Pct\n'
    const rows = history
      .map(
        (h) =>
          `${h.id},${h.created_at},${h.input_type},"${h.filename}",${h.is_calibrated},${h.pothole_count},${h.rejected_count},${h.total_area_px},${h.total_area_cm2 ?? 'Uncalibrated'},${h.overestimation_saved_pct},${h.avg_confidence_pct}`
      )
      .join('\n')
    const blob = new Blob([header + rows], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'pavemetric_audit_history.csv'
    a.click()
  }

  return (
    <div className="space-y-8 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl">
            Audit Dashboard &amp; Diagnostics
          </h1>
          <p className="text-xs text-slate-600 sm:text-sm">
            SQLite-persisted road damage measurements, ablation study metrics &amp; active CV engine telemetry.
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-amber-400"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={exportAllCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-amber-400"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E1117] px-3.5 py-2 text-xs font-bold text-amber-400"
          >
            <Printer className="h-3.5 w-3.5" /> Print Report
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: 'Total Audits', val: stats?.total_scans ?? 0, sub: `${stats?.image_scans ?? 0} img · ${stats?.video_scans ?? 0} vid` },
          { label: 'Potholes Logged', val: stats?.total_potholes ?? 0, sub: `${stats?.calibrated_scans ?? 0} calibrated runs` },
          { label: 'Calibrated Area', val: `${(stats?.total_measured_area_cm2 ?? 0).toLocaleString()} cm²`, sub: 'Total damaged opening' },
          { label: 'False Pos. Blocked', val: stats?.total_rejected_fp ?? 0, sub: 'Shadows, puddles, cracks' },
          { label: 'Avg Box Err Saved', val: `${(stats?.avg_overestimation_saved_pct ?? 0).toFixed(1)}%`, sub: 'Irregular mask gain' },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-medium text-slate-500">{k.label}</div>
            <div className="font-mono-num mt-1 text-xl font-bold text-[#0E1117]">{k.val}</div>
            <div className="mt-0.5 text-[10px] text-slate-400">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <h2 className="font-display mb-3 text-base font-bold text-[#0E1117]">Recent scan activity &amp; overestimation saved</h2>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={stats?.trend ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" fontSize={10} />
                <YAxis fontSize={11} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="potholes" stroke="#06B6D4" strokeWidth={2.5} name="Potholes" />
                <Line type="monotone" dataKey="rejected" stroke="#64748B" strokeWidth={2} name="Rejected FP" />
                <Line type="monotone" dataKey="overest_saved" stroke="#F59E0B" strokeWidth={2} name="Box Err Saved %" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <h2 className="font-display mb-3 text-base font-bold text-[#0E1117]">Severity distribution</h2>
          {sevData.length > 0 ? (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={sevData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={86} paddingAngle={4}>
                    {sevData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-60 items-center justify-center text-xs text-slate-400">
              Run an image or video scan to populate severity distribution.
            </div>
          )}
        </div>
      </div>

      {/* Engine Diagnostics & Ablation Comparison */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="rounded-3xl border border-slate-800 bg-[#0E1117] p-6 text-white lg:col-span-5">
          <div className="flex items-center gap-2 text-amber-400">
            <Cpu className="h-5 w-5" />
            <h2 className="font-display text-base font-bold">Active Vision Engine</h2>
          </div>
          <dl className="mt-4 space-y-2.5 text-xs">
            <div className="flex justify-between gap-2 border-b border-slate-800 pb-2">
              <dt className="text-slate-400">Engine</dt>
              <dd className="text-right font-semibold text-white">{health?.model_name ?? 'Loading...'}</dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-800 pb-2">
              <dt className="text-slate-400">Compute Device</dt>
              <dd className="font-mono-num text-cyan-300">{health?.device ?? 'cpu'}</dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-800 pb-2">
              <dt className="text-slate-400">Custom YOLOv8-Seg</dt>
              <dd className={health?.custom_seg_loaded ? 'text-emerald-400' : 'text-amber-300'}>
                {health?.custom_seg_loaded ? 'Loaded' : 'Not yet trained (Hybrid CV active)'}
              </dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-800 pb-2">
              <dt className="text-slate-400">Road Distractor Mask</dt>
              <dd className={health?.distractor_mask_loaded ? 'text-emerald-400' : 'text-slate-400'}>
                {health?.distractor_mask_loaded ? 'YOLOv8n COCO Active' : 'Disabled'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-400">Evaluation Status</dt>
              <dd className="text-amber-300">{evaluation?.is_live_eval ? 'Measured Test Set' : 'Baseline Target'}</dd>
            </div>
          </dl>
          {evaluation?.mode_note && (
            <p className="mt-4 rounded-xl bg-slate-900/80 p-3 text-[11px] leading-relaxed text-slate-300">
              {evaluation.mode_note}
            </p>
          )}
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <h2 className="font-display mb-1 text-base font-bold text-[#0E1117]">
            Ablation comparison: Mean Area Error % (lower is better)
          </h2>
          <p className="mb-3 text-xs text-slate-500">
            Compares traditional thresholding, bounding boxes, unfiltered masks, and PaveMetric’s filtered homography pipeline.
          </p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={evaluation?.ablation ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="stage" fontSize={10} />
                <YAxis unit="%" fontSize={11} />
                <Tooltip />
                <Bar dataKey="mpe_pct" name="Mean % Error" radius={[8, 8, 0, 0]}>
                  {(evaluation?.ablation ?? []).map((_, idx) => (
                    <Cell key={idx} fill={idx === 3 ? '#10B981' : idx === 2 ? '#06B6D4' : '#EF4444'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Audit History Gallery */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-[#0E1117]">Scan history ({filtered.length})</h2>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Filter filename..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-xs"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">No audits logged yet. Run a photo or video analysis to begin.</div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((item) => (
              <div key={item.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
                {item.thumbnail_data_url && (
                  <button type="button" onClick={() => setLightbox(item)} className="block w-full">
                    <img src={item.thumbnail_data_url} alt={item.filename} className="h-36 w-full object-cover" />
                  </button>
                )}
                <div className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-[#0E1117]">{item.filename}</div>
                      <div className="text-[10px] uppercase text-slate-500">{item.input_type} · {item.calibration_method}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="font-mono-num mt-2 flex items-center justify-between text-[11px] font-semibold">
                    <span>{item.pothole_count} pothole(s)</span>
                    <span className={item.is_calibrated ? 'text-cyan-700' : 'text-amber-700'}>
                      {item.total_area_cm2 !== null ? `${item.total_area_cm2.toFixed(1)} cm²` : `${item.total_area_px.toLocaleString()} px²`}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Lightbox Modal */}
      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs" onClick={() => setLightbox(null)}>
          <div className="max-h-[90vh] max-w-3xl overflow-auto rounded-3xl bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <div className="font-display text-sm font-bold text-[#0E1117]">{lightbox.filename}</div>
              <button type="button" onClick={() => setLightbox(null)} className="rounded-lg p-1 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            {lightbox.thumbnail_data_url && <img src={lightbox.thumbnail_data_url} alt="" className="w-full rounded-2xl" />}
          </div>
        </div>
      )}
    </div>
  )
}
