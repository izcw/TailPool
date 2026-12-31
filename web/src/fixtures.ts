import type { Badge, Device, FileItem, Library } from './model'

export const catalogue: Device[] = [
  { id: 'pc', machine: 'windows', name: 'Windows-PC', address: '100.86.12.15', online: true },
  { id: 'mac', machine: 'mac', name: 'MacBook Pro', address: '100.92.16.20', online: true },
  { id: 'linux', machine: 'linux', name: 'Linux Server', address: '100.68.24.32', online: true },
  { id: 'nas', machine: 'nas', name: 'Home NAS', address: '100.78.22.16', online: false },
  { id: 'mini', machine: 'mini', name: 'Mac mini', address: '100.73.12.87', online: true },
  { id: 'office', machine: 'windows', name: 'Office-PC', address: '100.75.16.14', online: true },
]

export const assets = {
  'lake.jpg': 481273,
  'alpine.jpg': 453707,
  'sunset.jpg': 228444,
  'forest.jpg': 306533,
  'report.pdf': 129220,
  'sailboat.glb': 707292,
  'archive.zip': 366763,
  'budget.xlsx': 5132,
  'waves.mp4': 87930,
}
export function deviceContents(device: Device) {
  const items: FileItem[] = []
  const root = device.id
  const date = (time: string) => Date.parse('2026-' + time.replace(' ', 'T') + ':00')
  const folder = (id: string, name: string, time: string, badge?: Badge, readOnly = false, parent = root) => {
    const key = root + '-' + id
    items.push({ id: key, parent, folder: true, name, changed: date(time), badge, readOnly })
    return key
  }
  const file = (
    id: string,
    parent: string,
    name: string,
    time: string,
    src: keyof typeof assets | { text: string },
    favorite = false,
  ) => {
    const body =
      typeof src === 'string'
        ? { sample: '/samples/' + src, size: assets[src] }
        : { text: src.text, size: new Blob([src.text]).size }
    items.push({ id: root + '-' + id, parent, name, changed: date(time), folder: false, ...body, favorite })
  }
  if (device.machine === 'linux') {
    const sites = folder('sites', '网站项目', '12-24 10:15', 'docs')
    const docs = folder('docs', '技术文档', '12-25 13:37', 'apps')
    const backups = folder('backup', '备份', '12-22 00:30', 'archive', true)
    const media = folder('media', '媒体库', '12-18 15:04', 'film')
    file('log', sites, '更新日志.md', '12-24 10:15', {
      text: '# 版本记录\n\n12 月 24 日\n\n- 调整了照片页的尺寸。\n- 更新页面字体。\n',
    })
    file('doc', docs, '目录说明.txt', '12-25 13:37', {
      text: '工作站文档\n\n网站项目用于页面开发，媒体库用于保存视频与照片。',
    })
    file('archive', backups, '十二月归档.zip', '12-22 00:30', 'archive.zip')
    file('nature', media, '森林.jpg', '12-18 15:04', 'forest.jpg')
    file('film', media, '流动光影.mp4', '12-17 19:44', 'waves.mp4')
    return items
  }
  const pc = device.machine === 'windows'
  const work = folder('work', pc ? '工作资料' : '文稿', '12-28 15:30', 'docs')
  const photos = folder('photos', '照片', '12-28 12:08', 'photos')
  const movies = folder('movies', '电影', '12-26 19:42', 'film', true)
  const apps = pc ? folder('apps', '软件', '12-25 09:16', 'apps', true) : ''
  const downloads = folder('downloads', '下载', '12-28 10:24', 'download')
  const projects = folder('projects', '项目', '12-22 18:35', undefined, false, work)
  file('plans', projects, '项目计划.txt', '12-22 18:35', {
    text: '影像项目计划\n\n周一  整理素材，挑选封面图片\n周三  核对交付清单及预算\n周五  交付照片，完成项目归档\n',
  })
  file('report', work, pc ? '项目报告.pdf' : '摄影企划.pdf', '12-28 15:30', 'report.pdf', root === 'pc')
  file('notes', work, pc ? '会议纪要.txt' : '旅行清单.txt', '12-27 14:20', {
    text: pc
      ? '项目会议纪要\n\n时间　12 月 27 日 14:00\n地点　设计工作室\n\n本周进展\n完成湖畔与松林系列的照片筛选，确定本期作品集的封面及色彩方向。\n\n下一步\n1. 核对原片与导出尺寸。\n2. 整理本次出行的预算清单。\n3. 周五前提交归档版本。\n'
      : '出发清单\n\n相机、电池和存储卡\n充电器、转接线和移动电源\n轻便三脚架、雨罩\n',
  })
  file('budget', work, '项目预算.xlsx', '12-26 16:40', 'budget.xlsx')
  file(
    'lake',
    photos,
    pc ? '湖畔清晨.jpg' : '山间薄雾.jpg',
    '12-28 12:08',
    pc ? 'lake.jpg' : 'forest.jpg',
    root === 'pc',
  )
  file('sunset', photos, '海边日落.jpg', '12-26 18:25', 'sunset.jpg', root === 'mac')
  file('alpine', photos, '远山.jpg', '12-19 16:22', 'alpine.jpg')
  file('waves', movies, '流动光影.mp4', '12-26 19:42', 'waves.mp4')
  if (pc)
    file('journal', downloads, '拍摄计划.md', '12-28 15:20', {
      text: '# 湖畔拍摄计划\n\n周六清晨在 **东岸码头** 集合，沿湖岸步道向北出发。\n\n## 行前准备\n\n- [x] 确认日出时间和路线\n- [ ] 检查电池、存储卡和三脚架\n- [ ] 备份前一天的素材\n\n> 日出前半小时的水面最平静，先拍远景。\n\n## 拍摄安排\n\n| 时间 | 地点 | 镜头 |\n| --- | --- | --- |\n| 05:40 | 东岸码头 | 24 mm |\n| 06:20 | 林间小径 | 50 mm |\n',
    })
  if (pc) file('boat', downloads, '赤帆.glb', '12-27 16:04', 'sailboat.glb')
  file('archive', downloads, pc ? '设计素材.zip' : '工作室归档.zip', '12-28 10:24', 'archive.zip')
  if (apps) {
    const tools = folder('tools', '开发工具', '12-23 16:20', undefined, false, apps)
    file('guide', tools, '环境配置.txt', '12-23 16:20', { text: '请先核对编辑器版本，再检查本地编译环境。' })
    file('appdoc', apps, '使用说明.txt', '12-25 09:16', {
      text: '这里存放共用软件与相关文档。需要安装时请先下载到自己的设备上。',
    })
    file('pack', apps, '示例资源.zip', '12-24 08:48', 'archive.zip')
  }
  return items
}

export function initialLibrary(): Library {
  const devices = catalogue.slice(0, 4)
  const items = devices.flatMap(deviceContents)
  return {
    devices,
    items,
    recent: [
      'pc-lake',
      'pc-report',
      'pc-archive',
      'pc-notes',
      'pc-sunset',
      'pc-budget',
      'pc-waves',
      'mac-lake',
      'linux-doc',
      'mac-notes',
      'linux-archive',
    ],
    history: [],
  }
}
