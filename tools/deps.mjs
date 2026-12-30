import { createRequire } from 'node:module'
const local = createRequire(import.meta.url)
const sibling = createRequire(new URL('../../The-Last-Token/package.json', import.meta.url))

export function dependency(name) {
  if (name === 'solc' && process.env.SOLC_MODULE) return local(process.env.SOLC_MODULE)
  try { local.resolve(name) }
  catch { return sibling(name) }
  return local(name)
}
