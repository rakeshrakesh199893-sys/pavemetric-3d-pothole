import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { ReliefData } from '../../types'

interface ReliefViewer3DProps {
  relief: ReliefData
  textureDataUrl: string | null
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return arr
}

export function ReliefViewer3D({ relief, textureDataUrl }: ReliefViewer3DProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [viewMode, setViewMode] = useState<'texture' | 'heatmap' | 'wireframe'>('texture')
  const [exaggeration, setExaggeration] = useState(1.25)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let renderer: THREE.WebGLRenderer | null = null
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(el.clientWidth, el.clientHeight)
    el.innerHTML = ''
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(40, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight), 0.1, 100)
    camera.position.set(0, 3.3, 4.4)
    camera.lookAt(0, -0.1, 0)

    scene.add(new THREE.AmbientLight(0xffffff, 0.85))
    const key = new THREE.DirectionalLight(0xfef3c7, 0.9)
    key.position.set(4, 6, 3)
    scene.add(key)

    const cols = relief.cols
    const rows = relief.rows
    const heights = decodeBase64Bytes(relief.heights_b64)
    const masks = decodeBase64Bytes(relief.mask_b64)

    const aspect = cols / Math.max(1, rows)
    const geo = new THREE.PlaneGeometry(4.6, 4.6 / aspect, cols - 1, rows - 1)
    geo.rotateX(-Math.PI / 2)

    const pos = geo.attributes.position
    const colors = new Float32Array(pos.count * 3)
    const cLow = new THREE.Color('#ef4444')
    const cMid = new THREE.Color('#f59e0b')
    const cHigh = new THREE.Color('#06b6d4')
    const cRoad = new THREE.Color('#475569')
    const tmp = new THREE.Color()

    for (let i = 0; i < pos.count; i++) {
      const hVal = heights[i] / 255.0 // 0 deep -> 1 high
      const mVal = masks[i] / 255.0
      const y = (hVal - 0.65) * 1.15 * exaggeration
      pos.setY(i, y)

      if (mVal > 0.35) {
        tmp.copy(cLow).lerp(cMid, Math.min(1, hVal * 1.4))
      } else {
        tmp.copy(cRoad).lerp(cHigh, Math.max(0, Math.min(1, (hVal - 0.45) * 1.5)))
      }
      colors[i * 3] = tmp.r
      colors[i * 3 + 1] = tmp.g
      colors[i * 3 + 2] = tmp.b
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geo.computeVertexNormals()

    let tex: THREE.Texture | null = null
    if (viewMode === 'texture' && textureDataUrl) {
      tex = new THREE.TextureLoader().load(textureDataUrl)
      tex.colorSpace = THREE.SRGBColorSpace
    }

    const mat =
      viewMode === 'texture' && tex
        ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.08, side: THREE.DoubleSide })
        : viewMode === 'wireframe'
          ? new THREE.MeshBasicMaterial({ vertexColors: true, wireframe: true })
          : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide })

    const mesh = new THREE.Mesh(geo, mat)
    scene.add(mesh)

    // Base bounding grid
    const grid = new THREE.GridHelper(5.4, 14, 0x06b6d4, 0x1e293b)
    grid.position.y = -0.88
    scene.add(grid)

    let dragging = false
    let lastX = 0
    let lastY = 0
    let rotY = -0.22
    let rotX = 0.08
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastY = e.clientY }
    const onUp = () => { dragging = false }
    const onMove = (e: PointerEvent) => {
      if (!dragging) return
      rotY += (e.clientX - lastX) * 0.011
      rotX = Math.max(-0.55, Math.min(0.85, rotX + (e.clientY - lastY) * 0.008))
      lastX = e.clientX
      lastY = e.clientY
    }
    el.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointermove', onMove)

    const ro = new ResizeObserver(() => {
      if (!renderer || !el) return
      camera.aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight)
      camera.updateProjectionMatrix()
      renderer.setSize(Math.max(1, el.clientWidth), Math.max(1, el.clientHeight))
    })
    ro.observe(el)

    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      if (!dragging) rotY += 0.0028
      mesh.rotation.y = rotY
      mesh.rotation.x = rotX
      renderer!.render(scene, camera)
    }
    loop()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointermove', onMove)
      geo.dispose()
      mat.dispose()
      tex?.dispose()
      renderer?.dispose()
    }
  }, [relief, textureDataUrl, viewMode, exaggeration])

  return (
    <div className="space-y-3">
      <div className="relative h-[320px] overflow-hidden rounded-2xl border border-slate-700/70 bg-[#0E1117] sm:h-[360px]">
        <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
        <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-full border border-cyan-500/30 bg-[#0E1117]/80 px-3 py-1 text-[11px] font-medium text-cyan-300 backdrop-blur">
          Drag to orbit 3D surface
        </div>
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 rounded-lg bg-[#0E1117]/80 px-3 py-1.5 text-[11px] text-amber-200/90 backdrop-blur">
          {relief.disclaimer}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['texture', 'heatmap', 'wireframe'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setViewMode(m)}
              className={`rounded-md px-3 py-1 text-xs font-semibold capitalize transition ${
                viewMode === m ? 'bg-[#0E1117] text-amber-400 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {m === 'texture' ? 'Photo Mesh' : m === 'heatmap' ? 'Mask Relief' : 'Wireframe'}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2.5 text-xs font-medium text-slate-600">
          <span>Relief depth</span>
          <input
            type="range"
            min={0.4}
            max={2.4}
            step={0.1}
            value={exaggeration}
            onChange={(e) => setExaggeration(parseFloat(e.target.value))}
            className="amber-slider w-24"
          />
          <span className="font-mono-num w-8 text-slate-900">{exaggeration.toFixed(1)}×</span>
        </label>
      </div>
    </div>
  )
}
