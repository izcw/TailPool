// Real WebKit, project bundle, app picker adapter, photo packaging and Go
// storage. Only the OS picker and its two local file handles are substituted.
import { expect } from '@playwright/test'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { btn, press, rendering } from './test-rendering.mjs'
import { withLibrary } from './test-library.mjs'
import { makeSession } from '../../iphone/session.ts'
import { phoneEvent, phoneAgent } from '../src/media/bridge.ts'

const still = readFileSync('public/samples/lake.jpg')
const clip = readFileSync('public/samples/waves.mp4')
const original = readFileSync('public/samples/forest.jpg')
const host = 'http://100.90.12.34:8787'
const requests = []
let picks = 0
const data = new Map([
  ['photo', still],
  ['video', clip],
  ['static', original],
])
let destination

class TestFile {
  constructor(uri, name) {
    this.uri = name ? 'cache/' + name : uri
  }
  get size() {
    return data.get(this.uri).length
  }
  get exists() {
    return data.has(this.uri)
  }
  create() {
    data.set(this.uri, Buffer.alloc(0))
  }
  delete() {
    data.delete(this.uri)
  }
  open() {
    const key = this.uri
    return {
      offset: 0,
      async readBytes(count) {
        return Uint8Array.from(data.get(key).subarray(this.offset, this.offset + count))
      },
      writeBytesSync(bytes) {
        data.set(key, Buffer.concat([data.get(key), bytes]))
      },
      close() {},
    }
  }
  async upload(url, options) {
    const u = new URL(url)
    expect(u.origin).toBe(host)
    expect(u.pathname).toBe('/api/upload')
    expect(u.searchParams.get('path')).toBe('项目')
    expect(new URL(destination).hostname).toBe('127.0.0.1')
    const name = u.searchParams.get('name')
    requests.push(name)
    const body = data.get(this.uri)
    if (name === 'IMG_9921.livp') {
      const content = unzipSync(body)
      expect(Buffer.from(content['IMG.jpg']).equals(still)).toBe(true)
      expect(Buffer.from(content['IMG.mov']).equals(clip)).toBe(true)
    }
    const response = await fetch(new URL(u.pathname + u.search, destination), {
      method: options.httpMethod,
      signal: options.signal,
      headers: options.headers,
      body,
      redirect: 'error',
    })
    options.onProgress({ totalBytes: body.length, bytesSent: body.length })
    return { status: response.status, body: await response.text() }
  }
}

globalThis.phoneFixture = {
  File: TestFile,
  async library(options) {
    picks++
    expect(options.mediaTypes).toContain('livePhotos')
    expect(options.allowsMultipleSelection).toBe(true)
    expect(options.allowsEditing).toBe(false)
    expect(options.shouldDownloadFromNetwork).toBe(true)
    if (picks > 1) return { canceled: true }
    return {
      canceled: false,
      assets: [
        {
          type: 'livePhoto',
          uri: 'photo',
          fileName: 'IMG_9921.HEIC',
          pairedVideoAsset: { uri: 'video', fileName: 'Captured.MOV' },
        },
        { type: 'image', uri: 'static', fileName: '文档.jpg' },
      ],
    }
  },
}
const stubs = new Map([
  ['react-native', 'export const ActionSheetIOS={showActionSheetWithOptions:(_,choose)=>choose(0)}'],
  [
    'expo-image-picker',
    'export const UIImagePickerPreferredAssetRepresentationMode={Current:1},VideoExportPreset={Passthrough:0},launchImageLibraryAsync=globalThis.phoneFixture.library',
  ],
  ['expo-document-picker', 'export const getDocumentAsync=()=>{throw Error("wrong picker")}'],
  [
    'expo-file-system',
    'export const Paths={cache:{uri:"cache/"}},File=globalThis.phoneFixture.File,FileMode={ReadOnly:"r",WriteOnly:"w"}',
  ],
])
const hooks = registerHooks({
  resolve(specifier, ctx, next) {
    if (!stubs.has(specifier)) return next(specifier, ctx)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs.get(specifier)) }
  },
})
const { choose } = await import('../../iphone/picker.ts')
hooks.deregister()

await withLibrary(async ({ phone, ios, mobile, desk, shot }) => {
  destination = phone
  const manifest = await fetch(phone, {
    headers: { 'expo-platform': 'ios', accept: 'application/expo+json' },
  })
  expect(manifest.headers.get('expo-protocol-version')).toBe('0')
  const project = await manifest.json()
  expect(project.extra.expoClient.hostUri).toBe(new URL(phone).host)
  expect(new URL(project.launchAsset.url).origin).toBe(new URL(phone).origin)
  const bundle = await (await fetch(project.launchAsset.url)).text()
  expect(bundle.includes(phoneAgent) && bundle.includes('pairedVideoAsset')).toBe(true)
  expect(bundle.includes('/workspace/')).toBe(false)

  const userAgent =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
  const safari = await ios.newPage({ ...mobile, userAgent })
  await rendering(safari)
  await safari.goto(phone)
  await press(safari, '设置')
  await press(safari, '实况照片')
  await expect(safari.getByRole('link', { name: '在 Expo Go 中打开' })).toHaveAttribute(
    'href',
    phone.replace('http:', 'exp:'),
  )
  await shot(safari, 'iphone-setup')
  await safari.close()
  const view = await ios.newPage({ ...mobile, userAgent: userAgent + ' ' + phoneAgent })
  await rendering(view)
  const posted = []
  const errors = []
  const session = makeSession(choose, (_, detail) => {
    posted.push(detail.type)
    view
      .evaluate(({ name, detail }) => window.dispatchEvent(new CustomEvent(name, { detail })), {
        name: phoneEvent,
        detail,
      })
      .catch((e) => errors.push(e.message))
  })
  await view.exposeFunction('nativeMessage', (s) => session.receive(host + '/#/files', s))
  await view.addInitScript(() => {
    window.ReactNativeWebView = { postMessage: (data) => window.nativeMessage(data) }
  })
  view.on('pageerror', (e) => errors.push(e.message))
  view.on('filechooser', () => errors.push('native picker fell through to regular file chooser'))
  await view.goto(phone)
  await view.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
  await press(view, '工作资料')
  await press(view, '项目')
  const upload = async () => {
    await btn(view, '更多').tap()
    await view.getByRole('menuitem', { name: '上传文件', exact: true }).tap()
  }
  await upload()
  await expect(btn(view, 'IMG_9921.livp')).toBeVisible({ timeout: 15000 })
  await expect(btn(view, '文档.jpg')).toBeVisible()
  expect(requests).toEqual(['IMG_9921.livp', '文档.jpg'])
  expect(picks).toBe(1)
  await expect(btn(view, 'Captured.MOV')).toHaveCount(0)
  await expect(view.locator('dialog[open]')).toHaveCount(0)
  await shot(view, 'iphone-uploaded')
  await press(view, 'IMG_9921.livp')
  await btn(view, '播放实况').tap()
  await expect(view.locator('video.live-layer.ready')).toBeVisible()
  await shot(view, 'iphone-live')
  await press(view, '关闭')
  await upload()
  await expect.poll(() => picks).toBe(2)
  await expect(view.locator('.send-progress')).toHaveCount(0)
  await press(desk, '工作资料')
  await press(desk, '项目')
  await expect(btn(desk, 'IMG_9921.livp')).toBeVisible()
  expect(errors).toEqual([])
  expect(requests.length).toBe(2)
  expect(posted).toContain('progress')
  expect(data.size).toBe(3)
  await view.close()
  console.log(
    'PASS picker pair + plain photo, exact originals, no duplicate video, real server, playback and cancellation',
  )
})
