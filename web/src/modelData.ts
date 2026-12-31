import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import dracoWasm from 'three/addons/libs/draco/gltf/draco_decoder.wasm?url'
import dracoWrapper from 'three/addons/libs/draco/gltf/draco_wasm_wrapper.js?url'
import { ext, type FileItem } from './model'
import { content } from './storage'

export type Model = { object: T.Object3D; animations: T.AnimationClip[] }
const dataUri = /^data:(application\/(?:octet-stream|gltf-buffer)|image\/(?:png|jpe?g|webp|avif));base64,/i
const limit = 128 * 1024 ** 2
const tooLarge = () => {
  throw Error('size')
}

// A shared model is untrusted. A glTF URI must never read a neighbouring
// share, access another service on the tailnet, or contact the internet.
function preflight(raw: ArrayBuffer) {
  const view = new DataView(raw)
  let json = new Uint8Array(raw)
  if (view.getUint32(0, true) === 0x46546c67) {
    if (
      view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== raw.byteLength ||
      view.getUint32(16, true) !== 0x4e4f534a
    )
      throw Error()
    json = new Uint8Array(raw, 20, view.getUint32(12, true))
  }
  const spec = JSON.parse(new TextDecoder().decode(json))
  if (!/^2\./.test(spec.asset?.version)) throw Error()
  for (const entry of [...(spec.buffers || []), ...(spec.images || [])]) {
    if (entry.uri !== undefined && (typeof entry.uri !== 'string' || !dataUri.test(entry.uri)))
      throw Error('external')
  }
  let bytes = 0
  for (const a of spec.accessors || []) {
    if (!Number.isSafeInteger(a.count) || a.count < 0) throw Error()
    bytes +=
      a.count *
      ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }[String(a.type)] ?? 16) *
      4
  }
  for (const b of spec.bufferViews || []) {
    const m = b.extensions?.EXT_meshopt_compression
    if (m) bytes += m.count * m.byteStride
  }
  if (!Number.isFinite(bytes) || bytes > limit * 3 || (spec.nodes?.length || 0) > 50000) tooLarge()
  return spec
}

async function gltf(buffer: ArrayBuffer, signal: AbortSignal): Promise<Model> {
  const spec = preflight(buffer)
  const manager = new T.LoadingManager()
  const urls = new Map<string, string>()
  manager.setURLModifier((uri) => {
    // GLTFLoader builds object URLs for embedded bufferView images.
    if (uri.startsWith('blob:')) return uri
    const m = dataUri.exec(uri)
    if (!m) throw Error('external')
    if (!urls.has(uri)) {
      const bin = atob(uri.slice(m[0].length))
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bytes.length; i++) bytes[i] = bin.charCodeAt(i)
      urls.set(uri, URL.createObjectURL(new Blob([bytes], { type: m[1] })))
    }
    return urls.get(uri)!
  })
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  let draco: DRACOLoader | undefined
  if (spec.extensionsUsed?.includes('KHR_draco_mesh_compression')) {
    const local = new T.LoadingManager()
    local.setURLModifier((file) => {
      if (file === 'draco_decoder.wasm') return dracoWasm
      if (file === 'draco_wasm_wrapper.js') return dracoWrapper
      throw Error('external')
    })
    draco = new DRACOLoader(local).setWorkerLimit(2)
    loader.setDRACOLoader(draco)
  }
  try {
    signal.throwIfAborted()
    const data = await loader.parseAsync(buffer, '')
    return { object: data.scene, animations: data.animations }
  } finally {
    draco?.dispose()
    for (const url of urls.values()) URL.revokeObjectURL(url)
  }
}

export async function readModel(file: FileItem, signal: AbortSignal): Promise<Model> {
  if ((file.size ?? 0) > limit) tooLarge()
  const blob = await content(file, signal)
  if (blob.size > limit) tooLarge()
  const data = await blob.arrayBuffer()
  signal.throwIfAborted()
  const format = ext(file.name)
  if (format === 'glb' || format === 'gltf') return gltf(data, signal)
  if (format === 'obj') {
    // Only the OBJ's own geometry and vertex colours. No MTL file requests.
    if (data.byteLength > 48 * 1024 ** 2) tooLarge()
    const object = new OBJLoader().parse(new TextDecoder().decode(data))
    object.traverse((n) => {
      if (n instanceof T.Mesh) for (const mat of [n.material].flat()) mat.side = T.DoubleSide
    })
    return { object, animations: [] }
  }
  if (format === 'ply') {
    const header = new TextDecoder().decode(data.slice(0, 65536)).split('end_header')[0]
    for (const row of header.matchAll(/element\s+\S+\s+(\d+)/g)) if (Number(row[1]) > 5000000) tooLarge()
  }
  const geometry = format === 'ply' ? new PLYLoader().parse(data) : new STLLoader().parse(data)
  const vertexColors = !!geometry.getAttribute('color')
  const color = vertexColors ? 0xffffff : 0x80accd
  if (format === 'ply' && !geometry.index)
    return {
      object: new T.Points(
        geometry,
        new T.PointsMaterial({ color, vertexColors, size: 2, sizeAttenuation: false }),
      ),
      animations: [],
    }
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
  return {
    object: new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({ color, vertexColors, side: T.DoubleSide, roughness: 0.7 }),
    ),
    animations: [],
  }
}

export function releaseModel(object: T.Object3D) {
  const closed = new Set<T.Texture>()
  object.traverse((n) => {
    if (n instanceof T.SkinnedMesh) n.skeleton?.dispose()
    if (n instanceof T.Mesh || n instanceof T.Points || n instanceof T.Line) {
      n.geometry.dispose()
      for (const mat of [n.material].flat()) {
        for (const value of Object.values(mat)) {
          if (value instanceof T.Texture && !closed.has(value)) {
            closed.add(value)
            value.dispose()
            value.image?.close?.()
          }
        }
        mat.dispose()
      }
    }
  })
}
