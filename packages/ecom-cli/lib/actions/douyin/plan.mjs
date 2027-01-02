import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fail, privatePath, writeNew, exists } from '../../common.mjs'
export const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
export function requireThat(ok, message, code = 'INVALID_ARGUMENT') {
  if (!ok) throw fail(code, message)
}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
export function validate(action, o) {
  if (['preflight', 'prepare'].includes(action)) {
    requireThat(
      o.cover,
      'Create a single 3:4 cover with all text in the central 4:3 area, then supply --cover',
      'DOUYIN_COVER_REQUIRED',
    )
    requireThat(
      o.video
        && o.title?.trim()
        && o['description-file']
        && ['ai-generated', 'none'].includes(o.declaration)
        && o.visibility === 'public',
      'Provide video, title, description-file, declaration (ai-generated or none) and visibility public',
    )
  }
  if (action === 'preflight') return
  requireThat(
    uuid.test(o.instance) && uuid.test(o.container) && /^[a-zA-Z0-9_.-]{1,64}$/.test(o['account-id'] ?? ''),
    'Pin --instance UUID, --container UUID and --account-id (Douyin handle)',
  )
  if (action === 'prepare') requireThat(/^[a-f0-9]{64}$/.test(o.digest ?? ''), 'Specify reviewed --digest')
  if (['verify', 'submit'].includes(action) || o.preparation !== undefined)
    requireThat(uuid.test(o.preparation), 'Use --preparation UUID')
  if (action === 'submit') requireThat(/^[a-f0-9]{64}$/.test(o.confirm ?? ''), 'Use --confirm from verify')
  if (action === 'status') requireThat(o.preparation || o['item-id'], 'Specify --item-id or --preparation')
  if (o['item-id'] !== undefined)
    requireThat(
      /^\d{10,24}$/.test(o['item-id']) && !o.preparation,
      'Use a single decimal work ID or preparation',
    )
}
export function directory(id) {
  requireThat(uuid.test(id), 'Invalid preparation')
  const base = path.join(os.homedir(), '.ecom-cli-douyin')
  if (!exists(base)) fs.mkdirSync(base, { mode: 0o700 })
  privatePath(base, true)
  return path.join(base, id)
}
export function save(dir, key, data) {
  privatePath(dir, true)
  const f = path.join(dir, key + '.json')
  requireThat(!exists(f), 'Existing receipt. Inspect status before continuing.', 'DOUYIN_ALREADY_ATTEMPTED')
  writeNew(f, data)
  privatePath(f)
}
export function read(dir, key) {
  privatePath(dir, true)
  const f = path.join(dir, key + '.json')
  privatePath(f)
  return JSON.parse(fs.readFileSync(f, 'utf8'))
}
function file(s, max) {
  const f = path.resolve(s),
    st = fs.lstatSync(f)
  requireThat(
    st.isFile() && st.size > 0 && st.size <= max,
    'Expected a regular nonempty file within size limits',
  )
  return f
}
function run(cmd, args) {
  const p = spawnSync(cmd, args, { timeout: 30000, maxBuffer: 1024 * 1024 })
  requireThat(p.status === 0, 'Check ' + cmd + ' installation and media format', 'DOUYIN_MEDIA_INVALID')
  return p.stdout.toString()
}
export async function preflight(o, preview = true) {
  validate('preflight', o)
  const video = file(o.video, 16 * 1024 ** 3),
    cover = file(o.cover, 10 * 1024 ** 2)
  const description = fs
    .readFileSync(file(o['description-file'], 16384), 'utf8')
    .replace(/\r\n?/g, '\n')
    .trim()
  const title = o.title.trim()
  requireThat(
    title.length <= 30
      && !/[\r\n]/.test(title)
      && description.length > 0
      && description.length <= 1000
      && !/[\0\ufffd]/.test(description + title),
    'Check title (1–30) and UTF-8 description (1–1000)',
  )
  const { imageSize } = await import('image-size')
  const bytes = fs.readFileSync(cover),
    img = imageSize(bytes)
  requireThat(
    ['png', 'jpg'].includes(img.type)
      && /\.(png|jpe?g)$/i.test(cover)
      && img.width * 4 === img.height * 3
      && img.width >= 480
      && img.width <= 6144
      && (!img.orientation || img.orientation === 1),
    'Supply an upright 3:4 PNG/JPEG, width 480–6144',
  )
  const info = JSON.parse(
    run('ffprobe', [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-select_streams',
      'v:0',
      '-show_entries',
      'format=duration,format_name:stream=width,height,codec_name',
      '-of',
      'json',
      video,
    ]),
  )
  const duration = Number(info.format.duration)
  requireThat(
    /\.mp4$/i.test(video)
      && info.format.format_name.includes('mp4')
      && info.streams[0]?.width
      && duration > 0
      && duration <= 3600,
    'Use an MP4 video up to one hour',
  )
  const h = createHash('sha256')
  for await (const part of fs.createReadStream(video)) h.update(part)
  const videoHash = h.digest('hex'),
    coverHash = createHash('sha256').update(bytes).digest('hex')
  const fields = {
    title,
    description,
    declaration: o.declaration,
    visibility: 'public',
    timing: 'immediate',
    download: 'allow',
  }
  const digest = hash({ videoHash, coverHash, fields })
  const result = {
    ok: true,
    digest,
    videoHash,
    coverHash,
    fields,
    duration,
    stream: info.streams[0],
    safeArea: { width: img.width, height: Math.floor((img.width * 3) / 4), center: true },
  }
  if (!preview) return { ...result, video, cover }
  const dir = directory(randomUUID())
  fs.mkdirSync(dir, { mode: 0o700 })
  const landscape = path.join(dir, 'landscape.png')
  requireThat(!exists(landscape), 'Preview already exists')
  run('ffmpeg', [
    '-nostdin',
    '-v',
    'error',
    '-n',
    '-protocol_whitelist',
    'file',
    '-i',
    cover,
    '-vf',
    'format=rgb24,crop=trunc(iw/4)*4:trunc(iw/4)*3',
    '-frames:v',
    '1',
    landscape,
  ])
  const crop = imageSize(fs.readFileSync(landscape))
  requireThat(crop.width * 3 === crop.height * 4, 'Invalid crop')
  return { ...result, previews: { vertical: cover, horizontal: landscape } }
}
