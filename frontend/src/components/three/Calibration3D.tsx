import { useEffect, useRef } from 'react'
import * as THREE from 'three'

interface Calibration3DProps {
  tiltDeg: number
  rectified: boolean
}

export function Calibration3D({ tiltDeg, rectified }: Calibration3DProps) {
  const ref = useRef<HTMLDivElement>(null)
  const propsRef = useRef({ tiltDeg, rectified })
  propsRef.current = { tiltDeg, rectified }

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
    const camera = new THREE.PerspectiveCamera(42, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight), 0.1, 100)
    camera.position.set(0, 3.8, 6.2)
    camera.lookAt(0, 0.4, 0)

    scene.add(new THREE.AmbientLight(0xe2e8f0, 0.9))
    const key = new THREE.DirectionalLight(0xfef3c7, 1.1)
    key.position.set(5, 8, 5)
    scene.add(key)

    // Road Plane Group (pivots to demonstrate tilt/rectification)
    const roadGrp = new THREE.Group()
    const roadPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 3.2),
      new THREE.MeshStandardMaterial({ color: 0x1e2532, roughness: 0.9, side: THREE.DoubleSide })
    )
    roadPlane.rotation.x = -Math.PI / 2
    roadGrp.add(roadPlane)

    const roadGrid = new THREE.GridHelper(4.4, 12, 0x06b6d4, 0x334155)
    roadGrid.scale.set(1, 1, 3.2 / 4.4)
    roadGrid.position.y = 0.015
    roadGrp.add(roadGrid)

    // Pothole marker
    const hole = new THREE.Mesh(
      new THREE.CircleGeometry(0.62, 24),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.8, side: THREE.DoubleSide })
    )
    hole.rotation.x = -Math.PI / 2
    hole.scale.set(1.2, 0.85, 1)
    hole.position.set(-0.65, 0.03, 0.1)
    roadGrp.add(hole)

    // A4 calibration sheet
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(0.65, 0.92),
      new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide })
    )
    sheet.rotation.x = -Math.PI / 2
    sheet.position.set(1.05, 0.03, 0.1)
    roadGrp.add(sheet)
    scene.add(roadGrp)

    // Overhead camera rig
    const camRig = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.44, 4),
      new THREE.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x0891b2, emissiveIntensity: 0.4 })
    )
    camRig.rotation.x = Math.PI
    camRig.rotation.y = Math.PI / 4
    camRig.position.set(0, 3.3, 0)
    scene.add(camRig)

    // Dynamic projection rays line segments
    const rayGeo = new THREE.BufferGeometry()
    const rayMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.55 })
    const rays = new THREE.LineSegments(rayGeo, rayMat)
    scene.add(rays)

    const cornersLocal = [
      new THREE.Vector3(-2.1, 0, -1.5),
      new THREE.Vector3(2.1, 0, -1.5),
      new THREE.Vector3(2.1, 0, 1.5),
      new THREE.Vector3(-2.1, 0, 1.5),
    ]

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
      const { tiltDeg: deg, rectified: rect } = propsRef.current
      const targetAngle = rect ? 0 : THREE.MathUtils.degToRad(deg)
      roadGrp.rotation.x += (targetAngle - roadGrp.rotation.x) * 0.09
      roadGrp.rotation.y = Math.sin(t * 0.4) * 0.16

      // Update projection rays from camera to 4 road corners
      roadGrp.updateMatrixWorld()
      const pts: number[] = []
      cornersLocal.forEach((c) => {
        const w = c.clone().applyMatrix4(roadGrp.matrixWorld)
        pts.push(camRig.position.x, camRig.position.y, camRig.position.z, w.x, w.y, w.z)
      })
      rayGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
      rayMat.color.setHex(rect ? 0x06b6d4 : 0xf59e0b)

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
