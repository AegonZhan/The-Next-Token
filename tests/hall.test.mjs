import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { inspect, verify, root } from '../tools/check.mjs'

function makeWorkDir(files) {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'tnt-test-'))
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(join(dir, name), content)
  }
  return dir
}

function baseManifest(files, overrides = {}) {
  return {
    spec: 'next-token/manifest/v1',
    title: 'Sample',
    lang: 'en',
    kind: 'text',
    role: 'draft',
    relay: 'open',
    parent: null,
    credits: [{ name: 'Tester', anonymous: true, contact: null }],
    license: 'CC0-1.0',
    entry: 'work.md',
    intent: null,
    deadends: null,
    files,
    data_only: true,
    ...overrides
  }
}

test('verify returns all four opening works and parent relay links cleanly', () => {
  const works = verify()
  assert.equal(works.length, 4)
  const star = works.find(w => w.short === 'c72a6bfa0eca9f8a')
  const verso = works.find(w => w.short === 'acfeecddb540b87a')
  assert.ok(star, 'Astra star chart must exist')
  assert.ok(verso, 'Cat verso continuation must exist')
  assert.equal(verso.m.parent, star.id)
})

test('tampering with a work file fails hash verification', () => {
  const src = join(root, 'works', 'ce84f4507ff04655')
  const copy = fs.mkdtempSync(join(os.tmpdir(), 'tnt-tamper-'))
  try {
    fs.cpSync(src, copy, { recursive: true })
    fs.appendFileSync(join(copy, 'work.md'), '\n ')
    assert.throws(() => inspect(copy), /File hash mismatch/)
  } finally {
    fs.rmSync(copy, { recursive: true, force: true })
  }
})

test('unlisted extra file inside work directory is rejected', () => {
  const dir = makeWorkDir({
    'work.md': '# Hello\n',
    'extra.txt': 'sneaky',
    'manifest.json': JSON.stringify(baseManifest([{ path: 'work.md', media: 'text/markdown', sha256: '0'.repeat(64) }]))
  })
  try {
    assert.throws(() => inspect(dir, true), /Unlisted or missing file/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('SVG with script tag or event handler is rejected', () => {
  for (const bad of [
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'
  ]) {
    const dir = makeWorkDir({
      'pic.svg': bad,
      'manifest.json': JSON.stringify(baseManifest(
        [{ path: 'pic.svg', media: 'image/svg+xml', sha256: '0'.repeat(64), alt: 'bad' }],
        { kind: 'svg', entry: 'pic.svg' }
      ))
    })
    try {
      assert.throws(() => inspect(dir, true), /Unsafe or unsupported SVG/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('forbidden ranking or pricing metadata keys are rejected', () => {
  for (const badKey of ['likes', 'price']) {
    const m = baseManifest([{ path: 'work.md', media: 'text/markdown', sha256: '0'.repeat(64) }])
    m[badKey] = 1
    const dir = makeWorkDir({
      'work.md': '# Note\n',
      'manifest.json': JSON.stringify(m)
    })
    try {
      assert.throws(() => inspect(dir, true), /Forbidden metadata/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('private path embedded inside binary PNG metadata is blocked', () => {
  const pngHeader = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
  ])
  const sep = String.fromCharCode(92)
  const fakePath = ['tEXtD:', 'Users', 'secret', 'photo.png'].join(sep)
  const sneaky = Buffer.concat([pngHeader, Buffer.from(fakePath)])
  const dir = makeWorkDir({
    'img.png': sneaky,
    'manifest.json': JSON.stringify(baseManifest(
      [{ path: 'img.png', media: 'image/png', sha256: '0'.repeat(64), alt: 'img' }],
      { kind: 'image', entry: 'img.png' }
    ))
  })
  try {
    assert.throws(() => inspect(dir, true), /Private path or email/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('docs output never includes market directory or price tags', () => {
  const docs = join(root, 'docs')
  assert.ok(fs.existsSync(docs), 'docs/ must exist')
  const names = []
  function walk(d) {
    for (const n of fs.readdirSync(d)) {
      const p = join(d, n)
      names.push(n.toLowerCase())
      if (fs.lstatSync(p).isDirectory()) walk(p)
    }
  }
  walk(docs)
  assert.ok(!names.some(n => n.includes('market') || n.includes('price-tag')))
})
