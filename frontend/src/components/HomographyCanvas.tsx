import { useRef } from 'react'
import { RotateCcw } from 'lucide-react'

interface HomographyCanvasProps {
  imageUrl: string
  naturalWidth: number
  naturalHeight: number
  mode: 'homography' | 'line'
  points: [number, number][]
  onAddPoint: (pt: [number, number]) => void
  onReset: () => void
}

export function HomographyCanvas({
  imageUrl,
  naturalWidth,
  naturalHeight,
  mode,
  points,
  onAddPoint,
  onReset,
}: HomographyCanvasProps) {
  const imgRef = useRef<HTMLImageElement>(null)
  const required = mode === 'homography' ? 4 : 2

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (points.length >= required) return
    const img = imgRef.current
    if (!img) return
    const rect = img.getBoundingClientRect()
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width)
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height)
    const x = Math.round(Math.max(0, Math.min(naturalWidth, nx * naturalWidth)))
    const y = Math.round(Math.max(0, Math.min(naturalHeight, ny * naturalHeight)))
    onAddPoint([x, y])
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-950">
        <span>
          <strong>{mode === 'homography' ? '4-Point Homography:' : '2-Point Ruler:'}</strong>{' '}
          Click{' '}
          {required - points.length > 0
            ? `${required - points.length} more corner${required - points.length > 1 ? 's' : ''} of the reference object`
            : 'All reference points locked — click Re-analyze to apply rectified cm² calibration!'}
        </span>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1 rounded-lg bg-[#0E1117] px-2.5 py-1 font-semibold text-amber-400 transition hover:bg-slate-800"
        >
          <RotateCcw className="h-3 w-3" /> Reset
        </button>
      </div>

      <div
        onClick={handleClick}
        className="relative cursor-crosshair overflow-hidden rounded-2xl border-2 border-dashed border-cyan-500/70 bg-[#0E1117]"
      >
        <img ref={imgRef} src={imageUrl} alt="Click calibration corners" className="block h-auto w-full select-none" draggable={false} />
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${naturalWidth} ${naturalHeight}`}
          preserveAspectRatio="none"
        >
          {points.length >= 2 && (
            <polygon
              points={points.map((p) => `${p[0]},${p[1]}`).join(' ')}
              fill={mode === 'homography' ? 'rgba(6,182,212,0.22)' : 'none'}
              stroke="#06B6D4"
              strokeWidth={Math.max(3, naturalWidth * 0.004)}
            />
          )}
          {points.map((p, i) => (
            <g key={i}>
              <circle cx={p[0]} cy={p[1]} r={Math.max(8, naturalWidth * 0.011)} fill="#F59E0B" stroke="#0E1117" strokeWidth={3} />
              <text
                x={p[0] + Math.max(12, naturalWidth * 0.015)}
                y={p[1] + 5}
                fill="#FFFFFF"
                fontSize={Math.max(16, naturalWidth * 0.022)}
                fontWeight="700"
              >
                C{i + 1}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}
