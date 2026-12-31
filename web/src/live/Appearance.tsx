import { Security } from './Security'
import { useId, useState } from 'react'
import {
  Server,
  Folder,
  ChevronRight,
  CircleCheck,
  Circle,
  Globe,
  Share2,
  Download,
  Check,
  Monitor,
  MonitorPlay,
  Power,
} from 'lucide-react'
import type { Preferences } from '../model'
import { SettingSelect } from '../GlassUI'
import { Modal, useT } from '../controls'
import { Switch } from './Panel'
import type { Desk } from './Panel'
import { message, request, type WallpaperMode } from './api'
import { DeviceIcon } from './DeviceIcon'

function ThemeArt({ theme }: { theme: Preferences['theme'] }) {
  const id = 'wall' + useId().replace(/\W/g, '')
  const url = (k: string) => 'url(#' + id + k + ')'
  const backdrop = (dark: boolean) => {
    const key = dark ? 'night' : 'day'
    return (
      <g>
        <defs>
          <linearGradient id={id + key + 'sky'} x2=".4" y2="1">
            <stop stopColor={dark ? '#0c112e' : '#d9efff'} />
            <stop offset=".54" stopColor={dark ? '#253266' : '#b4deff'} />
            <stop offset="1" stopColor={dark ? '#333671' : '#f0f6ff'} />
          </linearGradient>
          <linearGradient id={id + key + 'ridge'} x1="1" y1="0" x2=".15" y2=".95">
            <stop stopColor={dark ? '#8a92ff' : '#91cfff'} />
            <stop offset=".58" stopColor={dark ? '#454ba1' : '#61a8f8'} />
            <stop offset="1" stopColor={dark ? '#151942' : '#3968d7'} />
          </linearGradient>
          <linearGradient id={id + key + 'lake'} x1=".34" y1="0" x2=".65" y2="1">
            <stop stopColor={dark ? '#444f9b' : '#edf6ff'} />
            <stop offset=".5" stopColor={dark ? '#232959' : '#bfdcff'} />
            <stop offset="1" stopColor={dark ? '#101433' : '#83b5ff'} />
          </linearGradient>
        </defs>
        <rect width="56" height="90" fill={url(key + 'sky')} />
        <circle cx={19} cy="25" r="8" fill={dark ? '#bcd0ff' : 'white'} />
        <path d="M0 60C26 63 24 29 56 29V87H0Z" fill={url(key + 'ridge')} />
        <path d="M0 39C19 39 26 70 56 70V90H0Z" fill={url(key + 'lake')} />
      </g>
    )
  }
  return (
    <svg
      width="56"
      height="90"
      viewBox="0 0 56 90"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
      className="theme-art"
    >
      {backdrop(theme === 'dark')}
      {theme === 'auto' && (
        <>
          <clipPath id={id + 'split'}>
            <rect x="28" width="28" height="90" />
          </clipPath>
          <g clipPath={url('split')}>{backdrop(true)}</g>
        </>
      )}
    </svg>
  )
}
export function Appearance({
  prefs,
  update,
  desk,
  refresh,
}: {
  prefs: Preferences
  update: (next: Preferences) => void
  desk?: Desk
  refresh: () => void
}) {
  const t = useT()
  const [panel, open] = useState(false)
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const directory = desk?.state.downloadPath
  const systemDirectory = desk?.state.defaultDownloadPath
  const split = desk?.state.byServer ?? true
  const language = prefs.systemLanguage ? 'auto' : prefs.lang
  const heading = t('按服务器分文件夹', 'Group by server')
  async function storage(action: 'pick' | 'clear' | 'group' | 'default') {
    work(true)
    fail('')
    try {
      await request('/api/manage/downloads', { action, byServer: action === 'group' ? !split : split })
      refresh()
      open(false)
    } catch (e) {
      fail(message(e))
    } finally {
      work(false)
    }
  }
  function chooseLanguage(lang: string) {
    update({
      ...prefs,
      systemLanguage: lang === 'auto',
      lang:
        lang === 'auto' ? (navigator.language.startsWith('zh') ? 'zh' : 'en') : lang === 'zh' ? 'zh' : 'en',
    })
  }
  return (
    <div className="preferences">
      <section>
        <h3>{t('外观主题', 'Appearance')}</h3>
        <div className="pref-card theme-options">
          {(
            [
              ['auto', t('跟随系统', 'System')],
              ['light', t('浅色', 'Light')],
              ['dark', t('深色', 'Dark')],
            ] as const
          ).map(([key, label]) => {
            const Checked = prefs.theme === key ? CircleCheck : Circle
            return (
              <button
                key={key}
                aria-pressed={prefs.theme === key}
                onClick={() => update({ ...prefs, theme: key })}
              >
                <ThemeArt theme={key} />
                {label}
                <Checked size={21} strokeWidth={key === prefs.theme ? 2.8 : 1.7} />
              </button>
            )
          })}
        </div>
        <div className="pref-card">
          {desk && (
            <div className="pref-line language-choice wallpaper-choice">
              <DeviceIcon device={desk.status.device} />
              <span className="two-lines">
                <strong>{t('设备图标', 'Device icon')}</strong>
                <small>
                  {desk.state.wallpaper === 'local'
                    ? t('仅本机可见', 'Only on this computer')
                    : desk.state.wallpaper === 'off'
                      ? t('不读取壁纸', 'Wallpaper access off')
                      : t('同账号可见缩略图', 'Thumbnail visible to your devices')}
                </small>
              </span>
              <SettingSelect
                label={t('设备图标', 'Device icon')}
                value={desk.state.wallpaper || 'auto'}
                disabled={desk.busy}
                change={(value) => desk.wallpaper(value === 'auto' ? '' : (value as WallpaperMode))}
                choices={[
                  ['auto', t('跟随本机壁纸', 'Use wallpaper')],
                  ['local', t('仅本机显示', 'This computer only')],
                  ['off', t('默认图标', 'Default icon')],
                ]}
              />
            </div>
          )}
          <div className="pref-line language-choice">
            <Globe size={21} />
            {t('语言', 'Language')}
            <SettingSelect
              label={t('语言', 'Language')}
              value={language}
              change={chooseLanguage}
              choices={[
                ['auto', t('跟随系统', 'System')],
                ['zh', '简体中文'],
                ['en', 'English'],
              ]}
            />
          </div>
        </div>
      </section>
      <section>
        <h3>{t('下载与存储', 'Downloads & storage')}</h3>
        <div className="pref-card">
          <button
            className="pref-line"
            aria-label={t('下载路径', 'Download folder')}
            onClick={() => {
              fail('')
              open(true)
            }}
          >
            <Folder size={21} />
            <span className="two-lines">
              <strong>{t('下载路径', 'Download folder')}</strong>
              <small title={directory}>{directory || t('浏览器默认', 'Browser default')}</small>
            </span>
            <ChevronRight size={17} />
          </button>
          <div className="pref-line">
            <Server size={20} />
            <span className="two-lines">
              <strong>{heading}</strong>
            </span>
            <Switch
              label={heading}
              on={!!directory && split}
              disabled={!desk || busy}
              change={() => (directory ? void storage('group') : open(true))}
            />
          </div>
        </div>
        {error && !panel && (
          <p className="live-error" role="alert">
            {error}
          </p>
        )}
      </section>
      {desk && (
        <section>
          <h3>{t('本机', 'This computer')}</h3>
          <div className="pref-card">
            <Security />
            <button className="pref-line" aria-label={t('共享设置', 'Sharing')} onClick={desk.configure}>
              <Share2 size={20} />
              <span className="two-lines">
                <strong>{t('共享设置', 'Sharing')}</strong>
                <small>
                  {desk.state.active ? t('正在共享', 'Sharing on') : t('共享已关闭', 'Sharing off')}
                </small>
              </span>
              <ChevronRight size={17} />
            </button>
            <div className="pref-line">
              <MonitorPlay size={20} />
              <span className="two-lines">
                <strong>{t('登录后自动启动', 'Start at login')}</strong>
                {desk.state.loginError && <small role="alert">{desk.state.loginError}</small>}
              </span>
              <Switch
                label={t('登录后自动启动', 'Start at login')}
                on={desk.state.autostart}
                change={() => desk.autostart(!desk.state.autostart)}
                disabled={desk.busy || (!!desk.state.loginError && !desk.state.autostart)}
              />
            </div>
            <button className="pref-line quit-host" disabled={desk.busy} onClick={desk.quit}>
              <Power size={20} />
              {t('退出 TailPool', 'Quit TailPool')}
            </button>
          </div>
          {desk.settingsError && (
            <p role="alert" className="live-error">
              {desk.settingsError}
            </p>
          )}
        </section>
      )}
      {panel && (
        <Modal title={t('下载路径', 'Download folder')} close={() => open(false)}>
          <div className="sheet-body">
            {desk ? (
              <div className="pref-card">
                {systemDirectory && (
                  <button className="pref-line" disabled={busy} onClick={() => void storage('default')}>
                    <Folder size={20} />
                    <span className="two-lines">
                      <strong>{t('系统下载文件夹', 'System Downloads folder')}</strong>
                      <small title={systemDirectory}>{systemDirectory}</small>
                    </span>
                    {directory === systemDirectory && <Check size={20} />}
                  </button>
                )}
                <button className="pref-line" disabled={busy} onClick={() => void storage('clear')}>
                  <Download size={20} />
                  <span className="two-lines">
                    <strong>{t('浏览器默认', 'Browser default')}</strong>
                  </span>
                  {!directory && <Check size={20} />}
                </button>
                <button className="pref-line" disabled={busy} onClick={() => void storage('pick')}>
                  <Monitor size={20} />
                  <span className="two-lines">
                    <strong>{t('选择本机文件夹', 'Choose a local folder')}</strong>
                    {directory && directory !== systemDirectory && <small>{directory}</small>}
                  </span>
                  <ChevronRight size={16} />
                </button>
              </div>
            ) : (
              <p className="footnote">
                {t(
                  '网页下载由浏览器保存。iPhone 请在“设置 → App → Safari → 下载项”选择位置。按服务器分文件夹需要在电脑客户端选择本机目录。',
                  'Your browser saves downloads. On iPhone go to Settings → Apps → Safari → Downloads. Grouping by server is available with a local folder in the desktop app.',
                )}
              </p>
            )}
            {error && (
              <p role="alert" className="live-error">
                {error}
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
