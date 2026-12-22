import { useEffect, useRef } from 'react'
import * as THREE from 'three'

interface Pipeline3DProps {
  activeStage: number
}

const STAGE_COLORS = [0x94a3b8, 0x38bdf8, 0x06b6d4, 0xf59e0b, 0x10b981]

export function Pipeline3D({ activeStage }: Pipeline3DProps) {
  const ref = useRef<HTMLDivElement>(null)
  const stageRef = useRef(activeStage)
  stageRef.current = activeStage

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
    const camera = new THREE.PerspectiveCamera(36, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight), 0.1, 100)
    camera.position.set(3.8, 2.9, 4.9)
    camera.lookAt(0, 0.2, 0)

    scene.add(new THREE.AmbientLight(0xe2e8f0, 0.9))
    const key = new THREE.DirectionalLight(0xffffff, 1.0)
    key.position.set(4, 6, 4)
    scene.add(key)

    const grp = new THREE.Group()
    scene.add(grp)

    const plates: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; baseY: number; edge: THREE.LineSegments }[] = []
    STAGE_COLORS.forEach((col, i) => {
      const geo = new THREE.BoxGeometry(2.8, 0.08, 1.95)
      const mat = new THREE.MeshStandardMaterial({
        color: col,
        transparent: true,
        opacity: 0.45,
        roughness: 0.28,
        metalness: 0.3,
      })
      const mesh = new THREE.Mesh(geo, mat)
      const baseY = (i - 2) * 0.56
      mesh.position.y = baseY
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: col })
      )
      mesh.add(edge)
      // Tiny symbolic motif inside each layer
      const core = new THREE.Mesh(
        i === 2 ? new THREE.TorusGeometry(0.45, 0.06, 8, 20) : new THREE.RingGeometry(0.28, 0.48, i === 3 ? 4 : 24),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.72, side: THREE.DoubleSide })
      )
      core.rotation.x = -Math.PI / 2
      core.position.y = 0.048
      mesh.add(core)

      grp.add(mesh)
      plates.push({ mesh, mat, baseY, edge })
    })

    // Vertical connecting fiber pillar
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 3.4, 8),
      new THREE.MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.35 })
    )
    grp.add(pillar)

    const ro = new ResizeObserver(() => {
      if (!renderer || !el) return
      camera.aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight)
      camera.updateProjectionMatrix()
      renderer.setSize(Math.max(1, el.clientWidth), Math.max(1, el.clientHeight))
    })
    ro.observe(el)

    let raf = 0
    const clock = new THREE.Clock()
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const t = clock.getElapsedTime()
      grp.rotation.y = -0.35 + Math.sin(t * 0.32) * 0.28
      const active = stageRef.current
      plates.forEach((p, idx) => {
        const isAct = idx === active
        const offset = isAct ? 0.14 : (idx > active ? 0.16 : -0.16)
        const targetY = p.baseY + offset + Math.sin(t * 1.4 + idx * 0.5) * 0.03
        p.mesh.position.y += (targetY - p.mesh.position.y) * 0.09
        const targetScale = isAct ? 1.12 : 0.96
        p.mesh.scale.x += (targetScale - p.mesh.scale.x) * 0.1
        p.mesh.scale.z += (targetScale - p.mesh.scale.z) * 0.1
        p.mat.opacity += ((isAct ? 0.86 : 0.28) - p.mat.opacity) * 0.1
      })
      renderer!.render(scene, camera)
    }
    loop()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer?.dispose()
    }
  }, [])

  return <div ref={ref} className="h-full w-full" />
}
