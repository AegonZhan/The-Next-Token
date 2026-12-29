import fs from 'node:fs'
import { join } from 'node:path'
import { root, check, regular, inspect, verify, cli } from './check.mjs'

cli(() => {
  const name = process.argv[2]
  check(name && /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(name) && !/[. ]$/.test(name),
    'Usage: node tools/admit.mjs <folder-name-in-staging>')
  const stage = join(root, 'staging')
  regular(stage, true)
  const dir = join(stage, name)
  const work = inspect(dir, true)
  check(!verify().some(w => w.short === work.short), 'Already admitted or prefix collision')
  const dest = join(root, 'works', work.short)
  const manifest = join(dir, 'manifest.json')
  const before = fs.readFileSync(manifest)
  try {
    fs.writeFileSync(manifest, work.data.get('manifest.json'))
    check(inspect(dir).id === work.id, 'Staging changed')
    fs.renameSync(dir, dest)
  } catch (error) {
    fs.writeFileSync(manifest, before)
    throw error
  }
  console.log(work.id)
})
