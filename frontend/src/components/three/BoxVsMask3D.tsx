import { useEffect, useRef } from 'react'
import * as THREE from 'three'

interface BoxVsMask3DProps {
  exploded: boolean
}

export function BoxVsMask3D({ exploded }: BoxVsMask3DProps) {
  const ref = useRef<HTMLDivElement>(null)
  const expRef = useRef(exploded)
  expRef.current = exploded

  useEffect(() => {
    const el = ref.current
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
    camera.position.set(3.2, 3.8, 4.4)
    camera.lookAt(0, 0.45, 0)

    scene.add(new THREE.AmbientLight(0xe2e8f0, 0.85))
    const dl = new THREE.DirectionalLight(0xffffff, 1.1)
    dl.position.set(4, 7, 3)
    scene.add(dl)

    const grp = new THREE.Group()
    scene.add(grp)

    // Base asphalt slab
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(3.8, 0.24, 3.0),
      new THREE.MeshStandardMaterial({ color: 0x1e2532, roughness: 0.9 })
    )
    base.position.y = -0.12
    grp.add(base)

    // Irregular pothole shape
    const shape = new THREE.Shape()
    const pts: THREE.Vector2[] = []
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2
      const r = 0.85 + 0.24 * Math.sin(3 * a) + 0.16 * Math.cos(5 * a + 0.8) + 0.08 * Math.sin(7 * a)
      const x = r * 1.15 * Math.cos(a)
      const y = r * 0.78 * Math.sin(a)
      pts.push(new THREE.Vector2(x, y))
      if (i === 0) shape.moveTo(x, y)
      else shape.lineTo(x, y)
    }
    shape.closePath()

    // Dark recessed pothole print on road
    const recessGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false })
    recessGeo.rotateX(-Math.PI / 2)
    const recess = new THREE.Mesh(recessGeo, new THREE.MeshStandardMaterial({ color: 0x090b0f, roughness: 0.95 }))
    recess.position.y = 0.0
    grp.add(recess)

    // Layer 1: Exact Irregular Polygon Mask Slab (Cyan)
    const maskGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2 })
    maskGeo.rotateX(-Math.PI / 2)
    const maskMesh = new THREE.Mesh(
      maskGeo,
      new THREE.MeshStandardMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.82, roughness: 0.3, metalness: 0.2 })
    )
    maskMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(maskGeo), new THREE.LineBasicMaterial({ color: 0xa5f3fc })))
    grp.add(maskMesh)

    // Layer 2: Oversized Rigid Bounding Box Slab (Red — showing wasted intact pavement!)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    pts.forEach((p) => {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    })
    const boxW = maxX - minX
    const boxD = maxY - minY
    const boxMesh = new THREE.Mesh(
      new THREE.BoxGeometry(boxW, 0.1, boxD),
      new THREE.MeshStandardMaterial({ color: 0xef4444, transparent: true, opacity: 0.36, roughness: 0.4 })
    )
    boxMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(boxW, 0.1, boxD)), new THREE.LineBasicMaterial({ color: 0xfca5a5 })))
    boxMesh.position.set((minX + maxX) / 2, 0.25, -(minY + maxY) / 2)
    grp.add(boxMesh)

    // Drag to orbit
    let dragging = false
    let lastX = 0
    let rotY = -0.35
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX }
    const onUp = () => { dragging = false }
    const onMove = (e: PointerEvent) => {
      if (!dragging) return
      rotY += (e.clientX - lastX) * 0.012
      lastX = e.clientX
    }
    el.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointermove', onMove)

    const ro = new ResizeObserver(() => {
      if (!renderer || !el) return
      const w = Math.max(1, el.clientWidth)
      const h = Math.max(1, el.clientHeight)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    })
    ro.observe(el)

    let raf = 0
    const clock = new THREE.Clock()
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const t = clock.getElapsedTime()
      if (!dragging) rotY += 0.004
      grp.rotation.y = rotY
      const targetMaskY = expRef.current ? 0.52 + Math.sin(t * 1.8) * 0.04 : 0.10
      const targetBoxY = expRef.current ? 1.28 + Math.sin(t * 1.8 + 0.6) * 0.04 : 0.14
      maskMesh.position.y += (targetMaskY - maskMesh.position.y) * 0.08
      boxMesh.position.y += (targetBoxY - boxMesh.position.y) * 0.08
      renderer!.render(scene, camera)
    }
    loop()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointermove', onMove)
      renderer?.dispose()
    }
  }, [])

  return <div ref={ref} className="h-full w-full cursor-grab active:cursor-grabbing" />
}
