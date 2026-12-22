import { useEffect, useRef } from 'react'
import * as THREE from 'three'

interface HeroRoad3DProps {
  showBbox?: boolean
  showMask?: boolean
  showRays?: boolean
}

function makeAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#1d222b'
  ctx.fillRect(0, 0, 512, 512)
  // Asphalt aggregate grain
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * 512
    const y = Math.random() * 512
    const v = 22 + Math.floor(Math.random() * 44)
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`
    ctx.fillRect(x, y, Math.random() > 0.85 ? 2 : 1, Math.random() > 0.85 ? 2 : 1)
  }
  // Dashed amber highway center line
  ctx.fillStyle = '#f59e0b'
  for (let y = 16; y < 512; y += 96) {
    ctx.fillRect(250, y, 12, 50)
  }
  // Subtle edge shoulder lines
  ctx.fillStyle = 'rgba(226, 232, 240, 0.38)'
  ctx.fillRect(28, 0, 5, 512)
  ctx.fillRect(479, 0, 5, 512)

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 4
  return tex
}

export function HeroRoad3D({ showBbox = true, showMask = true, showRays = true }: HeroRoad3DProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const flagsRef = useRef({ showBbox, showMask, showRays })
  flagsRef.current = { showBbox, showMask, showRays }

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    let renderer: THREE.WebGLRenderer | null = null
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    } catch {
      return
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(el.clientWidth, el.clientHeight)
    el.innerHTML = ''
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(38, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight), 0.1, 100)
    camera.position.set(0.2, 4.4, 5.6)
    camera.lookAt(0, 0, 0)

    // Lighting
    scene.add(new THREE.AmbientLight(0xcbd5e1, 0.72))
    const key = new THREE.DirectionalLight(0xfef3c7, 1.35)
    key.position.set(5, 8, 4)
    scene.add(key)
    const rim = new THREE.DirectionalLight(0x06b6d4, 0.85)
    rim.position.set(-6, 4, -4)
    scene.add(rim)

    const world = new THREE.Group()
    scene.add(world)

    // Sculpted 3D asphalt plane with recessed irregular pothole crater
    const segs = 76
    const roadGeo = new THREE.PlaneGeometry(7.6, 6.2, segs, segs)
    roadGeo.rotateX(-Math.PI / 2)

    const pos = roadGeo.attributes.position
    const colors = new Float32Array(pos.count * 3)
    const cNormal = new THREE.Color('#2b313c')
    const cRim = new THREE.Color('#64748b')
    const cCrater = new THREE.Color('#090b0f')
    const tmp = new THREE.Color()

    const potholeFn = (x: number, z: number) => {
      const dx = (x + 0.35) / 1.28
      const dz = (z - 0.18) / 0.92
      const ang = Math.atan2(dz, dx)
      const rEdge = 1.0 + 0.22 * Math.sin(3 * ang + 0.4) + 0.15 * Math.cos(5 * ang - 0.7) + 0.08 * Math.sin(7 * ang)
      return Math.hypot(dx, dz) / rEdge
    }

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const r = potholeFn(x, z)
      let y = (Math.sin(x * 7.2) * Math.cos(z * 6.8)) * 0.015
      if (r < 1.0) {
        const d = 1.0 - r
        y = -Math.pow(d, 0.65) * 0.62 - Math.random() * 0.035 * d
        tmp.copy(cCrater).lerp(cRim, Math.min(1, r * 0.85))
      } else if (r < 1.14) {
        y += 0.035 * (1.14 - r) / 0.14
        tmp.copy(cNormal).lerp(cRim, 0.55)
      } else {
        tmp.copy(cNormal)
      }
      pos.setY(i, y)
      colors[i * 3] = tmp.r
      colors[i * 3 + 1] = tmp.g
      colors[i * 3 + 2] = tmp.b
    }
    roadGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    roadGeo.computeVertexNormals()

    const asphaltTex = makeAsphaltTexture()
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltTex,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.08,
    })
    const road = new THREE.Mesh(roadGeo, roadMat)
    world.add(road)

    // Subtle precision survey wireframe overlay on road
    const grid = new THREE.GridHelper(7.6, 16, 0x06b6d4, 0x1e293b)
    grid.position.y = 0.012
    const gMats = Array.isArray(grid.material) ? grid.material : [grid.material]
    gMats.forEach((m) => {
      m.transparent = true
      m.opacity = 0.28
    })
    world.add(grid)

    // Irregular Polygon Contour Outline hugging crater rim
    const polyPts: THREE.Vector3[] = []
    const dotGroup = new THREE.Group()
    const nPoly = 36
    const dotGeo = new THREE.SphereGeometry(0.042, 10, 10)
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x06b6d4 })
    for (let i = 0; i <= nPoly; i++) {
      const ang = (i / nPoly) * Math.PI * 2
      const rEdge = 1.0 + 0.22 * Math.sin(3 * ang + 0.4) + 0.15 * Math.cos(5 * ang - 0.7) + 0.08 * Math.sin(7 * ang)
      const px = -0.35 + 1.28 * rEdge * Math.cos(ang)
      const pz = 0.18 + 0.92 * rEdge * Math.sin(ang)
      polyPts.push(new THREE.Vector3(px, 0.06, pz))
      if (i < nPoly && i % 2 === 0) {
        const dot = new THREE.Mesh(dotGeo, dotMat)
        dot.position.set(px, 0.075, pz)
        dotGroup.add(dot)
      }
    }
    const maskGroup = new THREE.Group()
    const polyLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(polyPts),
      new THREE.LineBasicMaterial({ color: 0x06b6d4 })
    )
    maskGroup.add(polyLine)
    maskGroup.add(dotGroup)

    // Filled translucent cyan irregular mask slab hovering inside crater
    const shape = new THREE.Shape()
    polyPts.forEach((pt, idx) => {
      if (idx === 0) shape.moveTo(pt.x, -pt.z)
      else shape.lineTo(pt.x, -pt.z)
    })
    const maskFillGeo = new THREE.ShapeGeometry(shape)
    maskFillGeo.rotateX(-Math.PI / 2)
    const maskFill = new THREE.Mesh(
      maskFillGeo,
      new THREE.MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.28, side: THREE.DoubleSide })
    )
    maskFill.position.y = 0.04
    maskGroup.add(maskFill)
    world.add(maskGroup)

    // Translucent Red Bounding Box slab showing intact pavement overestimation
    const bboxGroup = new THREE.Group()
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    polyPts.forEach((p) => {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z)
    })
    const bw = maxX - minX
    const bd = maxZ - minZ
    const bx = (minX + maxX) / 2
    const bz = (minZ + maxZ) / 2
    const bboxEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(bw, 0.42, bd)),
      new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.85 })
    )
    bboxEdges.position.set(bx, 0.26, bz)
    bboxGroup.add(bboxEdges)
    const bboxCap = new THREE.Mesh(
      new THREE.PlaneGeometry(bw, bd),
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.1, side: THREE.DoubleSide })
    )
    bboxCap.rotation.x = -Math.PI / 2
    bboxCap.position.set(bx, 0.47, bz)
    bboxGroup.add(bboxCap)
    world.add(bboxGroup)

    // Coplanar White A4 Reference Sheet (21 x 29.7 ratio)
    const refSheet = new THREE.Group()
    const paper = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.02, 1.3),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 })
    )
    paper.position.set(2.05, 0.03, 0.42)
    paper.rotation.y = -0.14
    refSheet.add(paper)
    const cornerOffsets = [
      [-0.46, -0.65], [0.46, -0.65], [0.46, 0.65], [-0.46, 0.65],
    ]
    const pinGeo = new THREE.OctahedronGeometry(0.065)
    const pinMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b })
    const cornerWorld: THREE.Vector3[] = []
    cornerOffsets.forEach(([ox, oz]) => {
      const v = new THREE.Vector3(ox, 0.06, oz).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.14).add(new THREE.Vector3(2.05, 0, 0.42))
      const pin = new THREE.Mesh(pinGeo, pinMat)
      pin.position.copy(v)
      refSheet.add(pin)
      cornerWorld.push(v)
    })
    world.add(refSheet)

    // Overhead virtual camera node + perspective calibration rays
    const raysGroup = new THREE.Group()
    const camNode = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.34, 4),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.35 })
    )
    camNode.position.set(0.6, 2.75, 1.15)
    camNode.rotation.x = Math.PI
    camNode.rotation.y = Math.PI / 4
    raysGroup.add(camNode)
    cornerWorld.forEach((cw) => {
      const lg = new THREE.BufferGeometry().setFromPoints([camNode.position, cw])
      raysGroup.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.38 })))
    })
    world.add(raysGroup)

    // Oscillating laser scanning plane sweeping over road
    const laserBar = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    )
    laserBar.rotation.x = -Math.PI / 2
    laserBar.position.y = 0.09
    world.add(laserBar)

    const laserGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 1.05),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.11, side: THREE.DoubleSide })
    )
    laserGlow.rotation.x = -Math.PI / 2
    laserGlow.position.y = 0.075
    world.add(laserGlow)

    // Subtle floating lidar/survey point cloud particles above crater
    const pCount = 90
    const pPos = new Float32Array(pCount * 3)
    for (let i = 0; i < pCount; i++) {
      pPos[i * 3] = (Math.random() - 0.5) * 6.5
      pPos[i * 3 + 1] = 0.15 + Math.random() * 1.9
      pPos[i * 3 + 2] = (Math.random() - 0.5) * 4.8
    }
    const ptsCloud = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pPos, 3)),
      new THREE.PointsMaterial({ color: 0x06b6d4, size: 0.045, transparent: true, opacity: 0.55 })
    )
    world.add(ptsCloud)

    // Pointer parallax
    let targetRx = 0
    let targetRy = 0
    const onMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect()
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5
      targetRy = nx * 0.42
      targetRx = ny * 0.18
    }
    el.addEventListener('pointermove', onMove)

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
    const animate = () => {
      raf = requestAnimationFrame(animate)
      const t = clock.getElapsedTime()
      const { showBbox: sb, showMask: sm, showRays: sr } = flagsRef.current

      world.rotation.y += (targetRy + Math.sin(t * 0.25) * 0.14 - world.rotation.y) * 0.045
      world.rotation.x += (targetRx - world.rotation.x) * 0.045

      const sweepZ = Math.sin(t * 0.9) * 2.45
      laserBar.position.z = sweepZ
      laserGlow.position.z = sweepZ

      maskGroup.visible = sm
      bboxGroup.visible = sb
      raysGroup.visible = sr
      maskFill.position.y = 0.05 + Math.sin(t * 2.2) * 0.025
      bboxGroup.position.y = Math.sin(t * 1.4) * 0.03
      camNode.position.y = 2.75 + Math.sin(t * 1.5) * 0.08
      ptsCloud.rotation.y = t * 0.04

      renderer!.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('pointermove', onMove)
      asphaltTex.dispose()
      roadGeo.dispose()
      renderer?.dispose()
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className="h-full w-full cursor-grab active:cursor-grabbing"
      aria-label="Interactive 3D road pothole scanner visualization"
    />
  )
}
