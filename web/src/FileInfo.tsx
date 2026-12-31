import {
  Box,
  Aperture,
  Camera,
  ChevronDown,
  Clock3,
  FileText,
  Film,
  Image,
  Music,
  Package,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useT } from './controls'
import { ext, fileSize, timeString } from './model'
import { previewKind } from './storage'
import { request } from './live/api'
import type { FileItem } from './model'

export type FileDetails = {
  width?: number
  height?: number
  mime?: string
  size?: number
  changed?: number
  created?: number
  count?: number
  partial?: boolean
  sample?: string
  make?: string
  model?: string
  lens?: string
  lensMake?: string
  taken?: string
  zone?: string
  exposure?: number
  iso?: number
  focal?: number
  equiv?: number
  aperture?: number
  bias?: number
  flash?: boolean
  whiteAuto?: boolean
  software?: string
  color?: string
  seconds?: number
  fps?: number
  video?: string
  audio?: string
  channels?: number
  sampleRate?: number
  bits?: number
  vertices?: number
  triangles?: number
  meshes?: number
  animations?: number
  pages?: number
  words?: number
  sheets?: number
  slides?: number
  files?: number
  expanded?: number
  encrypted?: boolean
  title?: string
  author?: string
  artist?: string
  album?: string
  encoding?: string
  characters?: number
  lines?: number
}

function rounded(n: number) {
  return String(Math.round(n * 100) / 100)
}
function duration(time: number) {
  const n = Math.max(0, Math.round(time))
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .slice(n >= 3600 ? 0 : 1)
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
}
function combined(make = '', model = '') {
  return model.toLowerCase().startsWith(make.toLowerCase()) ? model : [make, model].filter(Boolean).join(' ')
}
function Group({
  icon: Icon,
  title,
  children,
  collapsible,
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
  collapsible?: boolean
}) {
  const heading = (
    <h3>
      <Icon size={16} strokeWidth={1.8} />
      {title}
      {collapsible && <ChevronDown size={14} />}
    </h3>
  )
  return (
    <section>
      {collapsible ? (
        <details open>
          <summary>{heading}</summary>
          {children}
        </details>
      ) : (
        <>
          {heading}
          {children}
        </>
      )}
    </section>
  )
}
function Row({ title, value }: { title: string; value?: string | number }) {
  if (value === undefined || value === '') return null
  return (
    <div className="inspector-row">
      <dt>{title}</dt>
      <dd dir="auto">{value}</dd>
    </div>
  )
}
export function FileInfo({
  item,
  extra,
  header,
  children,
}: {
  item: FileItem & { rootName?: string; parts?: string[] }
  extra: FileDetails
  header?: (details: FileDetails, pending: boolean) => ReactNode
  children?: ReactNode
}) {
  const t = useT()
  const sidebar = !!header
  const endpoint =
    item.folderInfo ||
    (item.remote?.includes('/clip-file?')
      ? item.remote + '&metadata=1'
      : item.remote?.replace('/file?', '/metadata?'))
  const url = endpoint && endpoint + (sidebar ? '&sample=1' : '')
  // Keep the pane and disclosure controls mounted. A previous request must
  // never contribute a snippet or metadata to the newly selected file.
  const [result, receive] = useState<{ url: string; data?: FileDetails }>()
  const pending = !!url && result?.url !== url
  const data = result?.url === url ? result?.data : undefined
  const error = !!url && !pending && !data
  useEffect(() => {
    if (!url) return
    const ctrl = new AbortController()
    request<FileDetails>(url, undefined, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) receive({ url, data })
      })
      .catch(() => {
        if (!ctrl.signal.aborted) receive({ url })
      })
    return () => ctrl.abort()
  }, [url])
  const d = { ...extra, ...data }
  const kind = previewKind(item)
  const size = d.size ?? item.size
  const count = d.count ?? item.count
  const format = ext(item.name).toUpperCase()
  const camera = combined(d.make, d.model),
    lens = combined(d.lensMake, d.lens)
  const photo = kind === 'image'
  const video = kind === 'video'
  const media = video || kind === 'audio'
  const exif = !!(
    camera ||
    lens ||
    d.taken ||
    d.iso ||
    d.exposure ||
    d.aperture ||
    d.focal ||
    d.equiv ||
    d.flash !== undefined ||
    d.whiteAuto !== undefined ||
    d.bias !== undefined
  )
  const values = [
    d.focal ? [rounded(d.focal) + ' mm', t('焦距', 'Focal length')] : null,
    d.aperture ? ['ƒ/' + rounded(d.aperture), t('光圈', 'Aperture')] : null,
    d.exposure
      ? [
          (d.exposure < 0.5 ? '1/' + Math.round(1 / d.exposure) : rounded(d.exposure)) + ' s',
          t('快门', 'Shutter'),
        ]
      : null,
    d.iso ? [String(d.iso), 'ISO'] : null,
  ].filter(Boolean) as string[][]
  const archive = d.files !== undefined
  const more =
    d.vertices ||
    d.encoding ||
    d.lines !== undefined ||
    d.title ||
    d.author ||
    d.pages ||
    d.words ||
    d.sheets ||
    d.slides ||
    d.artist ||
    d.album
  const properties = (
    <Group
      icon={Clock3}
      collapsible={sidebar}
      title={sidebar ? t('基础信息', 'Basic information') : t('文件属性', 'Properties')}
    >
      <dl>
        {item.folder ? (
          <>
            <Row
              title={t('类型', 'Kind')}
              value={item.parts?.length === 0 ? t('共享文件夹', 'Shared folder') : t('文件夹', 'Folder')}
            />
            {count !== undefined && (
              <Row
                title={t('包含项目', 'Contents')}
                value={(d.partial ? '≥ ' : '') + count + t(' 项', count === 1 ? ' item' : ' items')}
              />
            )}
          </>
        ) : (
          sidebar && (
            <>
              <Row title={t('格式', 'Format')} value={format || d.mime || t('未知', 'Unknown')} />
              <Row title={t('文件大小', 'Size')} value={fileSize(size)} />
            </>
          )
        )}
        {d.created ? <Row title={t('创建时间', 'Created')} value={timeString(d.created)} /> : null}
        <Row title={t('修改时间', 'Modified')} value={timeString(d.changed ?? item.changed)} />
        <Row
          title={t('位置', 'Location')}
          value={
            item.parts?.length === 0
              ? undefined
              : item.rootName
                ? [item.rootName, ...(item.parts || []).slice(0, -1)].join(' / ')
                : item.locationName
          }
        />
        {(item.readOnly || (sidebar && item.access)) && (
          <Row
            title={t('访问权限', 'Access')}
            value={
              item.access === 'edit'
                ? t('读写', 'Read/write')
                : item.access === 'upload'
                  ? t('可上传', 'Upload')
                  : t('只读', 'Read only')
            }
          />
        )}
      </dl>
    </Group>
  )
  return (
    <aside
      aria-label={sidebar ? t('文件预览', 'File preview') : t('文件详情', 'File details')}
      className={'file-inspector' + (sidebar ? ' inspection-pane' : '')}
      aria-busy={pending}
    >
      {header?.(d, pending)}
      {sidebar && properties}
      {photo && exif && (
        <Group collapsible={sidebar} icon={Camera} title={t('拍摄信息', 'Camera')}>
          {camera && <strong className="camera-title">{camera}</strong>}
          {lens && (
            <div className="lens">
              <Aperture size={15} />
              <span>{lens}</span>
            </div>
          )}
          {values.length > 0 && (
            <div className="camera-stats">
              {values.map(([v, k]) => (
                <div key={k}>
                  <strong>{v}</strong>
                  <small>{k}</small>
                </div>
              ))}
            </div>
          )}
          <dl>
            <Row
              title={t('拍摄时间', 'Taken')}
              value={
                d.taken &&
                d.taken.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1/$2/$3') + (d.zone ? ' ' + d.zone : '')
              }
            />
            <Row title={t('等效焦距', '35mm equiv.')} value={d.equiv ? d.equiv + ' mm' : undefined} />
            <Row
              title={t('曝光补偿', 'Exposure bias')}
              value={d.bias !== undefined ? (d.bias > 0 ? '+' : '') + rounded(d.bias) + ' EV' : undefined}
            />
            <Row
              title={t('闪光灯', 'Flash')}
              value={d.flash === undefined ? undefined : d.flash ? t('已闪光', 'Fired') : t('未闪光', 'Off')}
            />
            <Row
              title={t('白平衡', 'White balance')}
              value={
                d.whiteAuto === undefined ? undefined : d.whiteAuto ? t('自动', 'Auto') : t('手动', 'Manual')
              }
            />
          </dl>
        </Group>
      )}
      {!sidebar ||
      d.width ||
      d.color ||
      d.software ||
      d.seconds ||
      d.audio ||
      d.video ||
      archive ||
      more ||
      d.channels ||
      d.sampleRate ||
      d.bits ? (
        <Group
          collapsible={sidebar}
          icon={
            d.vertices ? Box : photo ? Image : video ? Film : media ? Music : archive ? Package : FileText
          }
          title={
            d.vertices
              ? t('三维模型', '3D model')
              : photo
                ? t('图像', 'Image')
                : video
                  ? t('视频', 'Video')
                  : media
                    ? t('音频', 'Audio')
                    : archive
                      ? t('压缩包', 'Archive')
                      : t('文件', 'File')
          }
        >
          <dl>
            {!sidebar && <Row title={t('格式', 'Format')} value={format || d.mime || t('未知', 'Unknown')} />}
            {!sidebar && <Row title={t('大小', 'Size')} value={fileSize(size)} />}
            {d.width && d.height ? (
              <Row title={t('分辨率', 'Resolution')} value={d.width + ' × ' + d.height} />
            ) : null}
            {photo && d.width && d.height ? (
              <Row title={t('像素', 'Pixels')} value={rounded((d.width * d.height) / 1e6) + ' MP'} />
            ) : null}
            <Row title={t('色彩空间', 'Color space')} value={d.color} />
            <Row title={t('软件', 'Software')} value={d.software} />
            {media && (
              <>
                <Row title={t('时长', 'Duration')} value={d.seconds ? duration(d.seconds) : undefined} />
                <Row title={t('视频编码', 'Video codec')} value={d.video} />
                <Row title={t('帧率', 'Frame rate')} value={d.fps ? rounded(d.fps) + ' fps' : undefined} />
                <Row title={t('音频编码', 'Audio codec')} value={d.audio} />
                <Row title={t('声道', 'Channels')} value={d.channels || undefined} />
                <Row
                  title={t('采样率', 'Sample rate')}
                  value={d.sampleRate ? rounded(d.sampleRate / 1000) + ' kHz' : undefined}
                />
                <Row title={t('位深', 'Bit depth')} value={d.bits ? d.bits + ' bit' : undefined} />
                <Row
                  title={t('平均码率', 'Avg. bitrate')}
                  value={d.seconds && size ? Math.round((size * 8) / d.seconds / 1000) + ' kbps' : undefined}
                />
              </>
            )}
            {archive && (
              <>
                <Row title={t('文件数', 'Files')} value={d.files} />
                <Row title={t('解压后', 'Uncompressed')} value={fileSize(d.expanded)} />
                <Row title={t('加密', 'Encrypted')} value={d.encrypted ? t('是', 'Yes') : t('否', 'No')} />
              </>
            )}
            {more ? (
              <>
                <Row title={t('标题', 'Title')} value={d.title} />
                <Row title={t('作者', 'Author')} value={d.author} />
                <Row title={t('艺术家', 'Artist')} value={d.artist} />
                <Row title={t('专辑', 'Album')} value={d.album} />
                <Row title={t('网格', 'Meshes')} value={d.meshes?.toLocaleString()} />
                <Row title={t('顶点', 'Vertices')} value={d.vertices?.toLocaleString()} />
                <Row title={t('三角面', 'Triangles')} value={d.triangles?.toLocaleString()} />
                <Row title={t('动画', 'Animations')} value={d.animations || undefined} />
                <Row title={t('页数', 'Pages')} value={d.pages} />
                <Row title={t('字数', 'Words')} value={d.words} />
                <Row title={t('工作表', 'Sheets')} value={d.sheets} />
                <Row title={t('幻灯片', 'Slides')} value={d.slides} />
                <Row title={t('编码', 'Encoding')} value={d.encoding} />
                <Row title={t('行数', 'Lines')} value={d.lines} />
                <Row title={t('字符数', 'Characters')} value={d.characters?.toLocaleString()} />
              </>
            ) : null}
          </dl>
        </Group>
      ) : null}
      {!sidebar && properties}
      {children && <div className="inspector-tools">{children}</div>}
      {error && (
        <small className="meta-warn">
          {t('暂时无法读取更多属性。', 'Additional details are unavailable.')}
        </small>
      )}
    </aside>
  )
}
