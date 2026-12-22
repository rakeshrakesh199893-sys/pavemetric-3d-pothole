import { CheckCircle2, Ruler, ShieldAlert, Terminal } from 'lucide-react'
import type { CalibrationPreset, FalsePositiveInfo, SeverityRule } from '../types'

interface GuideViewProps {
  presets: CalibrationPreset[]
  severityRules: SeverityRule[]
  falsePositives: FalsePositiveInfo[]
}

export function GuideView({ presets, severityRules, falsePositives }: GuideViewProps) {
  return (
    <div className="space-y-8 pb-12">
      <section className="rounded-[28px] border border-slate-800 bg-[#0E1117] p-6 text-white sm:p-9">
        <h1 className="font-display text-2xl font-bold sm:text-4xl">Field Capture &amp; Calibration Guide</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-300">
          How to achieve under 5% surface area measurement error using only a smartphone camera, plus severity grading rules and custom YOLOv8-Seg training instructions.
        </p>
      </section>

      {/* Calibration Best Practices */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Ruler className="h-5 w-5 text-amber-500" />
          <h2 className="font-display text-xl font-bold text-[#0E1117]">Coplanar reference presets</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {presets.map((p) => (
            <div key={p.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-[#0E1117]">{p.name}</h3>
                <span className="font-mono-num rounded-md bg-[#0E1117] px-2 py-0.5 text-[10px] font-bold text-amber-400">
                  {p.width_cm}×{p.height_cm} cm
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-600">{p.description}</p>
              <p className="mt-2 text-[11px] font-medium text-emerald-700">{p.tolerance_note}</p>
            </div>
          ))}
        </div>

        <div className="mt-5 grid gap-2 sm:grid-cols-3 text-xs">
          {[
            'Place the A4 sheet or card flat on intact pavement right next to (same plane as) the pothole opening.',
            'Keep camera tilt under 40° from vertical; for sharper tilts use 4-Point Homography clicking.',
            'Avoid standing between the sun and the pothole so your own shadow doesn’t soften the rim contrast.',
          ].map((tip) => (
            <div key={tip} className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-amber-950">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{tip}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Severity Matrix */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="font-display mb-4 text-xl font-bold text-[#0E1117]">Pothole severity &amp; repair matrix</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {severityRules.map((rule) => (
            <div key={rule.level} className="rounded-2xl border border-slate-200 p-5" style={{ borderTopWidth: 4, borderTopColor: rule.color }}>
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#0E1117]">{rule.level}</h3>
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: rule.color }} />
              </div>
              <div className="font-mono-num mt-2 text-xs font-bold text-slate-800">{rule.calibrated_range}</div>
              <div className="text-[11px] text-slate-500">Uncalibrated: {rule.uncalibrated_range}</div>
              <p className="mt-3 text-xs text-slate-700"><strong>Action:</strong> {rule.action}</p>
              <p className="mt-1.5 text-xs text-slate-600"><strong>Risk:</strong> {rule.risk}</p>
              <p className="mt-1.5 text-[11px] text-slate-500">{rule.material_hint}</p>
            </div>
          ))}
        </div>
      </section>

      {/* False Positive Guide */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-cyan-600" />
          <h2 className="font-display text-xl font-bold text-[#0E1117]">How false positives are distinguished</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {falsePositives.map((fp) => (
            <div key={fp.type} className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: fp.color }} />
                <span className="font-display text-sm font-bold text-[#0E1117]">{fp.type}</span>
              </div>
              <p className="mt-2 text-slate-600"><strong>Why naive thresholding fails:</strong> {fp.why_it_fools}</p>
              <p className="mt-1 text-cyan-900"><strong>PaveMetric filter:</strong> {fp.how_we_reject}</p>
            </div>
          ))}
        </div>
      </section>

      {/* YOLOv8-Seg Custom Training Pipeline */}
      <section className="rounded-3xl border border-slate-800 bg-[#0E1117] p-6 text-white">
        <div className="mb-3 flex items-center gap-2 text-amber-400">
          <Terminal className="h-5 w-5" />
          <h2 className="font-display text-lg font-bold">Plug in custom fine-tuned YOLOv8-Seg weights (Google Colab)</h2>
        </div>
        <p className="mb-3 text-xs text-slate-300">
          PaveMetric automatically upgrades from hybrid CV to your fine-tuned deep-learning polygon segmentation model the moment you place <code className="text-cyan-300">pothole_yolov8_seg_best.pt</code> inside <code className="text-cyan-300">backend/models/</code>.
        </p>
        <pre className="font-mono-num overflow-x-auto rounded-2xl bg-black/50 p-4 text-[11px] leading-relaxed text-emerald-300">
{`python ml/prepare_dataset.py --images path/to/road_images --labels path/to/polygon_labels
python ml/train_yolov8_seg.py --data ml/dataset.yaml --epochs 60 --imgsz 640
python ml/evaluate_area.py --weights backend/models/pothole_yolov8_seg_best.pt --data ml/dataset.yaml`}
        </pre>
      </section>
    </div>
  )
}
