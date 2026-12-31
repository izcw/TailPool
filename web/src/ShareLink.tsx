import { GlassButton } from '@/components/liquid-glass'
import { useEffect, useRef, useState } from 'react'
import { QRCodeCanvas } from 'qrcode.react'
import { ArrowDownToLine, Check, Copy, Download, ShieldCheck } from 'lucide-react'
import { Modal, IconButton, useT } from './controls'
import { FileArt } from './Art'
import type { FileItem } from './model'

// Only encode the clean, same-account file URL. A QR never contains the
// desktop control token or a local path and never leaves the browser.
export function ShareLink({
  item,
  url,
  clip,
  close,
  download,
}: {
  item: FileItem
  url: string
  clip?: boolean
  close: () => void
  download: () => void
}) {
  const t = useT()
  const qr = useRef<HTMLCanvasElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [copied, mark] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => mark(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  const [hint, warn] = useState('')
  const fits = new TextEncoder().encode(url).length <= 2900
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      input.current?.focus()
      input.current?.select()
      let ok = false
      try {
        ok = document.execCommand('copy')
      } catch {
        /* The selected link is still available to copy by hand. */
      }
      if (!ok) {
        warn(t('链接已选中，请手动复制。', 'Link selected. Copy it manually.'))
        return
      }
    }
    warn('')
    mark(true)
  }
  function saveQR() {
    const canvas = qr.current
    if (!canvas) return
    const link = document.createElement('a')
    link.download = 'TailPool-QR.png'
    link.href = canvas.toDataURL('image/png')
    document.body.append(link)
    link.click()
    link.remove()
  }
  return (
    <Modal title={t('分享', 'Share')} close={close} className="share-link">
      <div className="sheet-body">
        <div className="share-tile">
          <div className="share-file-title">
            <span className="art-frame">
              <FileArt item={item} />
            </span>
            <strong dir="auto" title={item.name}>
              {item.name}
            </strong>
            <IconButton
              glassSize="sm"
              icon={ArrowDownToLine}
              size={17}
              label={item.folder ? t('下载 ZIP', 'Download ZIP') : t('下载文件', 'Download file')}
              onClick={download}
            />
          </div>
          {fits ? (
            <>
              <QRCodeCanvas
                ref={qr}
                value={url}
                size={640}
                marginSize={4}
                level={url.length > 2200 ? 'L' : 'M'}
                role="img"
                title={t('分享二维码', 'Share QR code')}
                aria-label={t('分享二维码', 'Share QR code')}
              />
              <GlassButton icon={<Download />} size="md" className="save-qr" onClick={saveQR}>
                {t('下载二维码', 'Save QR code')}
              </GlassButton>
            </>
          ) : (
            <p className="footnote">
              {t('链接过长，请直接复制链接。', 'Link too long for QR. Copy the link below.')}
            </p>
          )}
        </div>
        <div className="share-link-row">
          <input
            ref={input}
            value={url}
            aria-label={t('分享链接', 'Share link')}
            readOnly
            onFocus={(e) => e.target.select()}
          />
          <IconButton
            glassSize="sm"
            icon={copied ? Check : Copy}
            size={17}
            label={copied ? t('已复制', 'Copied') : t('复制链接', 'Copy link')}
            onClick={() => void copy()}
          />
        </div>
        {hint && (
          <p role="status" className="footnote">
            {hint}
          </p>
        )}
        <p className="share-note">
          <ShieldCheck size={15} />
          {clip
            ? t(
                '仅同账号设备可访问，附件随剪贴记录过期或删除。',
                'Only your account can access this attachment until it expires or is deleted.',
              )
            : t(
                '仅同一 Tailscale 账号下有权限的设备可访问。',
                'Only authorized devices on your Tailscale account have access.',
              )}
        </p>
      </div>
    </Modal>
  )
}
