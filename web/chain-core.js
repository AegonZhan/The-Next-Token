'use strict'

// The CLI and the file:// page share this codec. Fingerprints are bare hex,
// matching catalog.json. Addresses and RPC data retain their 0x prefix.
const ZERO = '0'.repeat(64)
const PAGE = 16
const word = n => BigInt(n).toString(16).padStart(64, '0')
const addressOK = s => /^0x[0-9a-f]{40}$/i.test(s) && !/^0x0{40}$/i.test(s)
const countData = '0x06661abd'
const listData = (offset, limit) => '0x50fd7367' + word(offset) + word(limit)

function postData({ fingerprint, parent, title, uri = '', body = '', relayOpen }) {
  let tail = ''
  const offsets = [title, uri, body].map(text => {
    const offset = word(192 + tail.length / 2)
    const bytes = new TextEncoder().encode(text)
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
    tail += word(bytes.length) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')
    return offset
  })
  return '0x8959646f' + (fingerprint || ZERO) + (parent || ZERO) + offsets.join('') + word(relayOpen ? 1 : 0) + tail
}

function valid(ok) {
  if (!ok) throw Error('Invalid hall response / 客厅返回数据无效')
}
function integer(hex) {
  const n = Number(BigInt('0x' + hex))
  valid(Number.isSafeInteger(n))
  return n
}
function decodeList(raw, offset = 0) {
  valid(typeof raw === 'string' && raw.length <= 210000 && /^0x(?:[a-f0-9]{64})+$/i.test(raw))
  const hex = raw.slice(2).toLowerCase()
  function at(pos) {
    valid(pos % 32 === 0 && pos >= 0 && pos * 2 + 64 <= hex.length)
    return hex.slice(pos * 2, pos * 2 + 64)
  }
  const num = p => integer(at(p))
  const length = num(32)
  valid(num(0) === 32 && length <= 32)
  // Offsets in a dynamic array are measured after its length word.
  let cursor = 64 + length * 32
  const entries = Array.from({ length }, (_, i) => {
    const start = 64 + num(64 + i * 32)
    valid(start === cursor)
    cursor += 8 * 32
    function string(field, max) {
      const pos = start + num(start + field * 32)
      valid(pos === cursor)
      const size = num(pos)
      cursor += 32 + Math.ceil(size / 32) * 32
      valid(size <= max && cursor * 2 <= hex.length)
      const data = hex.slice(2 * pos + 64, 2 * pos + 64 + size * 2)
      return new TextDecoder('utf-8', { fatal:true, ignoreBOM:true })
        .decode(Uint8Array.from(data.match(/../g) ?? [], b => parseInt(b, 16)))
    }
    valid(num(start + 128) <= 1 && at(start + 64).startsWith('0'.repeat(24)))
    return {
      seq: offset + i + 1, fingerprint: at(start), parent: at(start + 32),
      author: '0x' + at(start + 64).slice(24), timestamp: num(start + 96),
      relayOpen: num(start + 128) === 1, title: string(5, 120), uri: string(6, 256), body: string(7, 2048)
    }
  })
  valid(cursor * 2 === hex.length)
  return entries
}

async function readHall(call) {
  const raw = await call(countData)
  valid(/^0x[a-f0-9]{64}$/i.test(raw))
  const count = integer(raw.slice(2))
  const entries = []
  while (entries.length < count) {
    const n = Math.min(PAGE, count - entries.length)
    const page = decodeList(await call(listData(entries.length, n)), entries.length)
    valid(page.length === n)
    entries.push(...page)
  }
  return { data_only: true, entries, tree: buildTree(entries) }
}

// Flat adjacency lists avoid recursion limits. Preserve the original parent
// even for absent parents and cycles made possible by custom fingerprints.
function buildTree(entries) {
  const children = {}
  const byId = new Map(entries.map(e => [e.fingerprint, e]))
  const roots = [], cycles = [], seen = new Set()
  valid(byId.size === entries.length)
  for (const e of entries) {
    if (e.parent === ZERO || !byId.has(e.parent)) roots.push(e.seq)
    ;(children[e.parent] ??= []).push(e.seq)
  }
  for (const entry of entries) {
    const path = new Set()
    let node = entry
    while (node && !seen.has(node.seq)) {
      path.add(node.seq)
      seen.add(node.seq)
      node = byId.get(node.parent)
    }
    if (node && path.has(node.seq)) {
      cycles.push(node.seq)
      roots.push(node.seq)
    }
  }
  return { roots, children, cycles }
}

function *walk({ entries, tree }) {
  const stack = tree.roots.map(seq => [seq, 0]).reverse()
  const seen = new Set()
  while (stack.length) {
    const [seq, depth] = stack.pop()
    if (seen.has(seq)) continue
    seen.add(seq)
    const entry = entries[seq - 1]
    yield { entry, depth }
    const next = tree.children[entry.fingerprint] ?? []
    for (let i = next.length - 1; i >= 0; i--) stack.push([next[i], depth + 1])
  }
}

function safeURI(uri) {
  if (!/^(https|ipfs|ar):\/\/[^\s/\\?#]/i.test(uri) || /[\s\\\x00-\x1f\x7f]/.test(uri)) return false
  try {
    const url = new URL(uri)
    return Boolean(url.hostname && !url.username && !url.password)
  } catch { return false }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function chainOf(provider) {
  let timer
  async function probe() {
    let id
    try {
      id = await provider.request({ method:'eth_chainId' })
    } catch (err) {
      if (![-32601, 4200].includes(err.code) && !/not supported|unsupported|unknown method|does not exist/i.test(err.message)) throw err
      try { id = await provider.request({ method:'net_version' }) }
      catch { throw err }
      if (!/^\d+$/.test(id)) throw err
    }
    if (!/^(0x[\da-f]+|\d+)$/i.test(id)) throw Error('Invalid chain / 网络编号无效')
    return Number(BigInt(id))
  }
  try {
    return await Promise.race([probe(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Wallet timeout / 钱包探测超时')), 1200)
    })])
  } finally { clearTimeout(timer) }
}

function discovery(host) {
  const candidates = new Map()
  function add(provider, info = {}) {
    if (typeof provider?.request !== 'function') return
    if (!candidates.has(provider) || info.name) candidates.set(provider, info)
  }
  host.addEventListener('eip6963:announceProvider', event => {
    if (event.detail) add(event.detail.provider, event.detail.info)
  })
  return async () => {
    host.dispatchEvent(new Event('eip6963:requestProvider'))
    await pause(60)
    try {
      add(host.ethereum)
      for (const p of host.ethereum?.providers ?? []) add(p)
    } catch { /* Legacy injection may be inaccessible. */ }
    const probes = [...candidates].map(async ([provider, info]) => {
      const chain = await chainOf(provider)
      const meta = info.rdns === 'io.metamask' || info.name === 'MetaMask' || provider.isMetaMask === true
      return { provider, chain, name:info.name || (meta ? 'MetaMask' : 'EIP-1193'), meta }
    })
    const results = await Promise.allSettled(probes)
    const wallets = results.filter(r => r.status === 'fulfilled').map(r => r.value)
    if (!wallets.length && results.length) throw results[0].reason
    return wallets.sort((a, b) => Number(b.meta) - Number(a.meta))
  }
}

async function transact(rpc, data, to, runtime, submitted, fail) {
  async function verify(address) {
    if (!addressOK(address) || (await rpc('eth_getCode', address, 'latest')).toLowerCase() !== runtime)
      throw fail('contractError')
  }
  if (to) await verify(to)
  const [from] = await rpc('eth_requestAccounts')
  if (!addressOK(from)) throw fail('accountError')
  const tx = { from, data, value:'0x0' }
  if (to) tx.to = to
  await rpc('eth_estimateGas', tx)
  if ((await rpc('eth_accounts'))[0]?.toLowerCase() !== from.toLowerCase()) throw fail('accountError')
  const hash = await rpc('eth_sendTransaction', tx)
  if (!/^0x[\da-f]{64}$/i.test(hash)) throw fail('receiptError')
  submitted(hash)
  for (let i = 0; i < 75; i++) {
    const receipt = await rpc('eth_getTransactionReceipt', hash)
    if (receipt) {
      if (receipt.status !== '0x1') throw fail('receiptError')
      if (!to) await verify(receipt.contractAddress)
      return to || receipt.contractAddress
    }
    await pause(2400)
  }
  throw fail('pending')
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ZERO, countData, listData, postData, decodeList, readHall, buildTree, walk,
    safeURI, addressOK, discovery, chainOf, transact }
}
