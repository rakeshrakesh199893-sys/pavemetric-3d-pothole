import { useRef, useState } from 'react'
import { MoveHorizontal } from 'lucide-react'

interface CompareSliderProps {
  beforeUrl: string
  afterUrl: string
  beforeLabel?: string
  afterLabel?: string
}

export function CompareSlider({
  beforeUrl,
  afterUrl,
  beforeLabel = 'Original',
  afterLabel = 'Segmented Mask',
}: CompareSliderProps) {
  const [pos, setPos] = useState(56)
  const containerRef = useRef<HTMLDivElement>(null)

  const updatePos = (clientX: number) => {
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100
    setPos(Math.max(2, Math.min(98, pct)))
  }

  return (
    <div
      ref={containerRef}
      onPointerMove={(e) => {
        if (e.buttons === 1) updatePos(e.clientX)
      }}
      onPointerDown={(e) => updatePos(e.clientX)}
      className="relative w-full select-none overflow-hidden rounded-2xl border border-slate-700/60 bg-[#0E1117] touch-none"
    >
      <img src={afterUrl} alt={afterLabel} className="block h-auto w-full object-contain" draggable={false} />
      <div
        className="absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
      >
        <img src={beforeUrl} alt={beforeLabel} className="block h-full w-full object-contain" draggable={false} />
      </div>

      {/* Divider handle */}
      <div
        className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.85)]"
        style={{ left: `${pos}%` }}
      >
        <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-amber-400 bg-[#0E1117] text-amber-400 shadow-lg">
          <MoveHorizontal className="h-4 w-4" />
        </div>
      </div>

      <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-[#0E1117]/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-[#0E1117]/80 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 backdrop-blur">
        {afterLabel}
      </span>
    </div>
  )
}
