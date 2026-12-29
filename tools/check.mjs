import fs from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'

export const root = join(import.meta.dirname, '..')
export const sha = b => createHash('sha256').update(b).digest('hex')
export const json = v => JSON.stringify(v, null, 2) + '\n'
export function check(ok, message) {
  if (!ok) throw new Error(message)
}
export function regular(path, folder = false) {
  const s = fs.lstatSync(path)
  check(folder ? s.isDirectory() : s.isFile() && s.nlink === 1, 'Unexpected filesystem entry')
  return s
}
export function read(path) {
  check(regular(path).size <= 32 * 1024 ** 2, 'File too large')
  return fs.readFileSync(path)
}

const privacy = /(?<![a-z0-9_])[a-z]:(?:[\\]|\/(?!\/))(?=[^\x00-\x1f])|[\/\\](?:Users|home)[\/\\]|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i
const binaryExt = /\.(?:png|jpe?g|webp|gif|mp3|wav|ogg|mp4|webm)$/i
function privateData(s) {
  check(!privacy.test(s.replaceAll('contributors@the-next-token.invalid', '')), 'Private path or email')
}
function checkFilePrivacy(path, bytes) {
  if (binaryExt.test(path)) {
    for (const run of bytes.toString('latin1').match(/[\x20-\x7e]{6,}/g) ?? []) privateData(run)
  } else privateData(bytes.toString('latin1'))
}
export function scan(dir = root) {
  for (const name of fs.readdirSync(dir)) {
    if (dir === root && ['.git', 'staging'].includes(name)) continue
    const p = join(dir, name)
    privateData(name)
    if (fs.lstatSync(p).isDirectory()) scan(p)
    else checkFilePrivacy(p, read(p))
  }
}

const schema = name => JSON.parse(read(join(root, 'schema', name + '.schema.json')))
const manifest = schema('manifest'), intent = schema('intent')

// Interpret the subset used by the two admission schemas. Media-specific
// constraints and cross-file references are checked on the bytes below.
function validate(v, s, key = 'record') {
  const require = ok => check(ok, 'Invalid ' + key)
  if (s.anyOf) return validate(v, s.anyOf[v === null ? 1 : 0], key)
  if ('const' in s) return require(v === s.const)
  if (s.enum) return require(s.enum.includes(v))
  if (s.type === 'array') {
    require(Array.isArray(v) && v.length >= s.minItems && v.length <= (s.maxItems ?? Infinity))
    return v.forEach(x => validate(x, s.items, key))
  }
  if (s.type === 'object') {
    require(v && typeof v === 'object' && !Array.isArray(v))
    for (const k of s.required ?? []) check(Object.hasOwn(v, k), 'Missing ' + k)
    for (const [k, x] of Object.entries(v)) {
      const sub = Object.hasOwn(s.properties ?? {}, k) ? s.properties[k] : s.additionalProperties
      check(sub, 'Unknown field')
      validate(x, sub, k)
    }
    return
  }
  if (s.type === 'null') return require(v === null)
  require(typeof v === s.type)
  if (s.type === 'string') {
    const n = [...v].length
    require(v.isWellFormed() && n >= s.minLength && n <= (s.maxLength ?? Infinity))
    if (s.minLength) require(v.trim())
    if (s.pattern) require(new RegExp(s.pattern).test(v))
    if (s.format === 'uri') require(URL.canParse(v) && new URL(v).protocol === 'https:')
    privateData(v)
  }
}

function parse(b) {
  check(isUtf8(b), 'Invalid UTF-8')
  return JSON.parse(b.toString().replace(/^\uFEFF/, ''))
}
function keys(v) {
  if (!v || typeof v !== 'object') return
  for (const [k, x] of Object.entries(v)) {
    check(!/price|pay|wallet|address|buy|sell|score|rank|like|view|vote|star|count/i.test(k), 'Forbidden metadata')
    keys(x)
  }
}
function metadata(m) {
  keys(m)
  validate(m, manifest)
  for (const lang of [m.lang, ...Object.keys(m.title_alt ?? {})]) Intl.getCanonicalLocales(lang)
  const paths = new Set(m.files.map(f => f.path))
  check(paths.size === m.files.length && paths.has(m.entry) &&
    !['manifest.json', 'intent.json', 'deadends.md'].includes(m.entry), 'Invalid entry or duplicate')
  for (const [field, name] of [['intent','intent.json'], ['deadends','deadends.md']])
    check(paths.has(name) === !!m[field], 'Invalid ' + field)
  for (const f of m.files) {
    check(!/^(?:con|prn|aux|nul|com\d|lpt\d)\./.test(f.path), 'Reserved path')
    if (/^(image|video)\//.test(f.media)) check(f.alt?.trim(), 'Missing alt')
  }
}

// Positive grammar for a static SVG subset. No CSS, processing instructions,
// entities, arbitrary namespaces, animation or attributes with encoded URLs.
const elements = new Set(('svg g defs title desc path circle rect ellipse line polyline polygon text tspan ' +
  'use linearGradient radialGradient stop clipPath mask pattern symbol marker').split(' '))
const attrs = new Set(('id viewBox width height x y dx dy r rx ry cx cy fx fy x1 x2 y1 y2 d points fill stroke ' +
  'fill-rule clip-rule stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset ' +
  'opacity fill-opacity stroke-opacity transform gradientUnits gradientTransform offset stop-color stop-opacity ' +
  'font-size font-family text-anchor font-weight dominant-baseline preserveAspectRatio clip-path mask ' +
  'patternUnits patternTransform marker-start marker-mid marker-end vector-effect').split(' '))
function svg(s) {
  const safe = ok => check(ok, 'Unsafe or unsupported SVG')
  safe(!/<(?:script|foreignObject)|\bon[a-z]+\s*=|javascript\s*:|<!|&|\\|[\u0000-\u0008]/i.test(s))
  s = s.trim().replace(/^<\?xml\s+version="1\.0"(?:\s+encoding="UTF-8")?\s*\?>\s*/i, '')
  const stack = []
  let first = true
  const token = /([^<]+)|<(\/?)([A-Za-z]+)([^<>]*?)(\/?)>/y
  const attribute = /\s+([\w:-]+)\s*=\s*(["'])(.*?)\2/ys
  for (let at = 0; at < s.length;) {
    token.lastIndex = at
    const m = token.exec(s)
    safe(m)
    at = token.lastIndex
    const [, text, end, tag, body, self] = m
    if (text) {
      safe(stack.length)
      continue
    }
    if (end) {
      safe(!body.trim() && !self && stack.pop() === tag)
      continue
    }
    safe(first ? tag === 'svg' : stack.length && tag !== 'svg' && elements.has(tag))
    const seen = new Set()
    attribute.lastIndex = 0
    while (attribute.lastIndex < body.trimEnd().length) {
      const part = attribute.exec(body)
      safe(part)
      const [, k,, v] = part
      safe(!seen.has(k))
      seen.add(k)
      if (k === 'xmlns') safe(first && v === 'http://www.w3.org/2000/svg')
      else if (k === 'xmlns:xlink') safe(first && v === 'http://www.w3.org/1999/xlink')
      else if (k === 'href' || k === 'xlink:href') safe(/^#[\w.-]+$/.test(v))
      else {
        safe(attrs.has(k) && !/[:/]/.test(v))
        if (/url/i.test(v)) safe(/^url\(#[\w.-]+\)$/.test(v))
      }
    }
    if (first) safe(seen.has('xmlns'))
    first = false
    if (!self) stack.push(tag)
  }
  safe(!first && !stack.length)
}

export const types = {
  md:'text/markdown', txt:'text/plain', vtt:'text/vtt', json:'application/json',
  svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg',
  webp:'image/webp', gif:'image/gif', mp3:'audio/mpeg', wav:'audio/wav',
  ogg:'audio/ogg', mp4:'video/mp4', webm:'video/webm'
}
export const media = name => Object.hasOwn(types, name.split('.').at(-1)) && name.includes('.')
  ? types[name.split('.').at(-1)] : null

function content(f, b) {
  check(f.media === media(f.path), 'Media mismatch')
  const magic = (s, pos = 0) => b.subarray(pos, pos + s.length).equals(Buffer.from(s,'latin1'))
  const signatures = {
    'image/png': () => magic('\x89PNG\r\n\x1a\n') && magic('IHDR',12),
    'image/jpeg': () => magic('\xff\xd8\xff'),
    'image/webp': () => magic('RIFF') && magic('WEBP',8),
    'image/gif': () => magic('GIF87a') || magic('GIF89a'),
    'audio/mpeg': () => magic('ID3') || (b[0] === 255 && (b[1] & 230) === 226),
    'audio/wav': () => magic('RIFF') && magic('WAVE',8),
    'audio/ogg': () => magic('OggS'),
    'video/mp4': () => magic('ftyp',4),
    'video/webm': () => magic('\x1a\x45\xdf\xa3') && b.subarray(0,4096).includes('webm')
  }
  if (signatures[f.media]) return check(signatures[f.media](), 'Invalid magic')
  check(isUtf8(b) && !b.includes(0), 'Not UTF-8 text')
  const s = b.toString().replace(/^\uFEFF/, '')
  if (f.media === 'image/svg+xml') svg(s)
  if (f.media === 'text/vtt') check(/^WEBVTT(?:\s|$)/.test(s), 'Missing WEBVTT header')
  if (f.media === 'application/json') {
    check(f.path === 'intent.json', 'Unexpected JSON')
    validate(parse(b), intent)
  }
}

export function inspect(dir, admitting = false) {
  regular(dir, true)
  let raw = read(join(dir,'manifest.json'))
  const m = parse(raw)
  const names = fs.readdirSync(dir)
  check(names.length <= 65 && names.includes('manifest.json'), 'File limit or manifest name')
  if (admitting) {
    m.relay ??= 'open'
    for (const f of m.files) {
      f.media ??= media(f.path)
      f.sha256 = '0'.repeat(64)
    }
  }
  metadata(m)
  check(names.length === m.files.length + 1, 'Unlisted or missing file')
  const data = new Map()
  let size = 0
  for (const f of m.files) {
    check(names.includes(f.path), 'Missing file')
    const b = read(join(dir,f.path))
    size += b.length
    check(size <= 32 * 1024 ** 2, 'Work too large')
    checkFilePrivacy(join(dir,f.path),b)
    content(f,b)
    if (admitting) f.sha256 = sha(b)
    else check(sha(b) === f.sha256, 'File hash mismatch')
    data.set(f.path,b)
  }
  if (admitting) raw = Buffer.from(json(m))
  privateData(raw.toString('latin1'))
  data.set('manifest.json',raw)
  const id = sha(raw)
  return {id, short:id.slice(0,16), m, data}
}
export function verify() {
  const dir = join(root,'works')
  regular(dir,true)
  const works = fs.readdirSync(dir).sort().map(name => {
    check(/^[a-f0-9]{16}$/.test(name), 'Invalid work directory')
    const work = inspect(join(dir,name))
    check(work.short === name, 'Fingerprint mismatch')
    return work
  })
  scan()
  return works
}
export function cli(run) {
  try { run() }
  catch (error) {
    console.error(error.code || (error instanceof SyntaxError ? 'Invalid JSON' : error.message))
    process.exitCode = 1
  }
}
