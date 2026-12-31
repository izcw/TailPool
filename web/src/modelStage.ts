import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { SVGRenderer } from 'three/addons/renderers/SVGRenderer.js'
import { readModel, releaseModel, type Model } from './modelData'
import type { FileItem } from './model'

function stats(object: T.Object3D, animations: T.AnimationClip[]) {
  let vertices = 0,
    triangles = 0,
    meshes = 0,
    shiny = false
  object.traverse((n) => {
    if (n instanceof T.Mesh || n instanceof T.Points || n instanceof T.Line) {
      const copies = n instanceof T.InstancedMesh ? n.count : 1
      const count = n.geometry.getAttribute('position')?.count || 0
      vertices += count * copies
      meshes += copies
      if (n instanceof T.Mesh) {
        triangles += Math.floor((n.geometry.index?.count ?? count) / 3) * copies
        if ([n.material].flat().some((m) => m.metalness > 0.2)) shiny = true
      }
    }
  })
  if (!vertices) throw Error('empty')
  if (vertices > 10000000 || triangles > 8000000 || meshes > 50000) throw Error('size')
  return { vertices, triangles, meshes, animations: animations.length, shiny }
}

function stage(host: HTMLElement, { object, animations }: Model, compact: boolean, onLoss: () => void) {
  const { shiny, ...summary } = stats(object, animations)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(35, 1, 0.005, 240)
  const bounds = new T.Box3().setFromObject(object)
  const center = bounds.getCenter(new T.Vector3())
  const radius = bounds.getBoundingSphere(new T.Sphere()).radius
  if (!(radius > 0 && Number.isFinite(radius))) throw Error('empty')
  const centered = new T.Group()
  centered.scale.setScalar(1 / radius)
  centered.position.copy(center).multiplyScalar(-1 / radius)
  centered.add(object)
  scene.add(centered)
  const sun = new T.DirectionalLight(0xfff5e8, 2.1)
  sun.position.set(3, 5, 4)
  const rim = new T.DirectionalLight(0xdcedff, 1.35)
  rim.position.set(-4, 2, -3)
  scene.add(sun, rim, new T.HemisphereLight(0xf3f9ff, 0xd8cabf, 1.8))

  const canvas = document.createElement('canvas')
  // Keep the last displayed frame while the camera is idle. WebKit can
  // discard it on compositor updates, including the first layout and rotation.
  // We render on demand rather than running an idle animation loop.
  const context = canvas.getContext('webgl2', {
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'low-power',
  })
  let renderer: T.WebGLRenderer | SVGRenderer
  let env: T.WebGLRenderTarget | undefined
  if (context) {
    renderer = new T.WebGLRenderer({ context, canvas, alpha: true, antialias: true })
    renderer.toneMapping = T.ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.94
    if (shiny) {
      const generator = new T.PMREMGenerator(renderer)
      const room = new RoomEnvironment()
      env = generator.fromScene(room, 0.04)
      scene.environment = env.texture
      room.dispose()
      generator.dispose()
    }
  } else {
    if (summary.triangles > 60000 || summary.vertices > 200000) throw Error('gpu')
    renderer = new SVGRenderer()
    renderer.setPrecision(2)
    scene.add(new T.AmbientLight(0xffffff, 0.55))
    sun.intensity = 0.62
    rim.intensity = 0.35
  }
  const el = renderer.domElement
  el.addEventListener('webglcontextlost', onLoss)
  host.replaceChildren(el)
  const controls = new OrbitControls(camera, host)
  controls.enabled = !compact
  controls.enableDamping = !compact && !!context
  controls.dampingFactor = 0.14
  controls.minDistance = 0.04
  controls.maxDistance = 52
  controls.autoRotateSpeed = 1.45
  const mixer = animations.length ? new T.AnimationMixer(object) : null
  // Play the first authored clip on request. Do not combine unrelated clips.
  const clip = mixer?.clipAction(animations[0])
  let running = false,
    frame = 0,
    previous = 0,
    alive = true,
    fit = 0
  function draw(time: number) {
    frame = 0
    if (!alive) return
    try {
      const dt = previous ? Math.max(0, Math.min((time - previous) / 1000, 0.08)) : 0
      previous = time
      if (running && mixer) mixer.update(dt)
      controls.update(dt)
      renderer.render(scene, camera)
      if (!context) el.style.background = 'transparent'
      if (running) invalidate()
    } catch {
      onLoss()
    }
  }
  function invalidate() {
    if (!frame && alive) frame = requestAnimationFrame(draw)
  }
  const focus = new T.Vector3()
  function home() {
    controls.target.copy(focus)
    camera.position.set(0.58, 0.39, 1).setLength(fit).add(focus)
    controls.update()
    controls.saveState()
    invalidate()
  }
  let lastWidth = 0,
    lastHeight = 0
  function resize() {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h || !alive || (w === lastWidth && h === lastHeight)) return
    lastWidth = w
    lastHeight = h
    camera.aspect = w / h
    const old = fit,
      half = T.MathUtils.degToRad(camera.fov) / 2
    const angle = Math.min(half, Math.atan(Math.tan(half) * camera.aspect))
    // Fit the actual bounding box at the initial viewing angle. Keep the
    // camera's orbit, target and zoom when resizing a window or an inspector.
    const direction = new T.Vector3(0.58, 0.39, 1).normalize()
    const right = new T.Vector3().crossVectors(camera.up, direction).normalize()
    const up = new T.Vector3().crossVectors(direction, right)
    const t = Math.tan(half)
    let left = -Infinity,
      rightEdge = -Infinity,
      top = -Infinity,
      bottom = -Infinity,
      skinned = false
    const p = new T.Vector3()
    object.updateWorldMatrix(true, true)
    object.traverse((n) => {
      if (!(n instanceof T.Mesh || n instanceof T.Line || n instanceof T.Points)) return
      if (n instanceof T.InstancedMesh || n instanceof T.SkinnedMesh) {
        skinned = true
        return
      }
      const attr = n.geometry.getAttribute('position')
      if (!attr) return
      const stride = Math.max(1, Math.floor(attr.count / 60000))
      for (let i = 0; i < attr.count; i += stride) {
        p.fromBufferAttribute(attr, i).applyMatrix4(n.matrixWorld)
        const z = p.dot(direction),
          x = p.dot(right) / (camera.aspect * t),
          y = p.dot(up) / t
        left = Math.max(left, z - x)
        rightEdge = Math.max(rightEdge, z + x)
        top = Math.max(top, z + y)
        bottom = Math.max(bottom, z - y)
      }
    })
    if (skinned) {
      fit = 1 / Math.sin(angle)
    } else {
      fit = Math.max(1, (left + rightEdge) * 0.5, (top + bottom) * 0.5)
      focus
        .copy(right)
        .multiplyScalar((rightEdge - left) * camera.aspect * t * 0.5)
        .addScaledVector(up, (top - bottom) * t * 0.5)
      if (!Number.isFinite(focus.length())) throw Error('empty')
    }
    fit = Math.min(48, fit * (compact ? 1.1 : 1.16))
    if (!Number.isFinite(fit)) throw Error('empty')
    camera.updateProjectionMatrix()
    if (renderer instanceof T.WebGLRenderer) {
      // Bound the retained surface on high-density desktop and phone screens.
      const ratio = Math.min(devicePixelRatio || 1, compact ? 1.5 : 2, Math.sqrt(4_000_000 / (w * h)))
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
    }
    renderer.setSize(w, h)
    if (!old) home()
    else
      camera.position
        .sub(controls.target)
        .multiplyScalar(fit / old)
        .add(controls.target)
    invalidate()
  }
  const observer = new ResizeObserver(resize)
  controls.addEventListener('change', invalidate)
  observer.observe(host)
  function play(value: boolean) {
    running = value
    previous = 0
    if (clip) {
      clip.play()
      clip.paused = !running
    } else controls.autoRotate = running
    invalidate()
  }
  function reset() {
    play(false)
    clip?.stop()
    mixer?.setTime(0)
    controls.reset()
    home()
  }
  function stop() {
    alive = false
    cancelAnimationFrame(frame)
    observer.disconnect()
    controls.removeEventListener('change', invalidate)
    controls.dispose()
    mixer?.stopAllAction()
    mixer?.uncacheRoot(object)
    el.removeEventListener('webglcontextlost', onLoss)
    el.remove()
    env?.dispose()
    if (renderer instanceof T.WebGLRenderer) {
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }
  try {
    resize()
  } catch (e) {
    stop()
    throw e
  }
  return { summary, play, reset, stop, hardware: !!context }
}

export async function mountModel(
  host: HTMLElement,
  item: FileItem,
  compact: boolean,
  signal: AbortSignal,
  onLoss: () => void,
) {
  const model = await readModel(item, signal)
  try {
    signal.throwIfAborted()
    const viewer = stage(host, model, compact, onLoss)
    signal.addEventListener(
      'abort',
      () => {
        viewer.stop()
        releaseModel(model.object)
      },
      { once: true },
    )
    return viewer
  } catch (e) {
    releaseModel(model.object)
    throw e
  }
}
