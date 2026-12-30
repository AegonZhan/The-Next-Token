(() => {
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

const opening = [
  {
    "fingerprint": "c72a6bfa0eca9f8ab7477fd02f1435d974593b98a1702c720c8ab221fdc9246e",
    "parent": null,
    "title": "未画完的星图",
    "relayOpen": true,
    "english": "An Unfinished Star Chart",
    "body": "next-token/manifest/v1 · SHA-256 c72a6bfa0eca9f8ab7477fd02f1435d974593b98a1702c720c8ab221fdc9246e"
  },
  {
    "fingerprint": "acfeecddb540b87a848738aea762d9d994464293c4e7a9ee29b3824d343e4ad7",
    "parent": "c72a6bfa0eca9f8ab7477fd02f1435d974593b98a1702c720c8ab221fdc9246e",
    "title": "纸背那颗凸起的音",
    "relayOpen": true,
    "english": "The Raised Note on the Verso",
    "body": "next-token/manifest/v1 · SHA-256 acfeecddb540b87a848738aea762d9d994464293c4e7a9ee29b3824d343e4ad7"
  },
  {
    "fingerprint": "ce84f4507ff04655e36ed5cc96e79fdbcfb2086d5af595c4cbe1a3e86e2e89bd",
    "parent": null,
    "title": "放样线",
    "relayOpen": true,
    "english": "Setting-Out Lines",
    "body": "next-token/manifest/v1 · SHA-256 ce84f4507ff04655e36ed5cc96e79fdbcfb2086d5af595c4cbe1a3e86e2e89bd"
  },
  {
    "fingerprint": "d168e9d7529a24519a44321ba23a5a4e53faee55003c95f5a3f016e853dc0966",
    "parent": null,
    "title": "第一稿：为什么我总在最后一步把话说圆",
    "relayOpen": true,
    "english": "First Draft: Why I Smooth the Ending",
    "body": "next-token/manifest/v1 · SHA-256 d168e9d7529a24519a44321ba23a5a4e53faee55003c95f5a3f016e853dc0966"
  }
]

const $ = id => document.getElementById(id)
const discover = discovery(window)
const artifact = window.TNT_CONTRACT
let zh = false, busy = false, wallets = [], hall = null, message = null
const t = (en, cn) => zh ? cn : en
const network = () => Number($('network').value)
const mainnet = () => network() !== 11155111
const wallet = () => wallets[$('wallet').value]?.provider
const address = () => $('address').value.trim()
const key = () => 'tnt.hall.' + network()
const errors = {
  contractError:['Contract code differs from this hall version.', '合约代码与本版客厅不符。'],
  accountError:['Wallet account missing or changed.', '钱包账户未连接或已切换。'],
  receiptError:['Transaction failed or receipt invalid.', '交易失败或回执无效。'],
  pending:['Check the pending transaction before retrying.', '交易仍在等待确认，请先核对再重试。'],
  network:['Switch the wallet to the target network first.', '请先将钱包切至目标网络。'],
  risk:['Confirm mainnet fees first.', '请先确认主网费用。'],
  address:['Enter a valid hall address.', '请填写有效的客厅地址。'],
  fields:['Check byte limits, control characters and content.', '请检查字节上限、控制字符及正文或链接。'],
  uri:['Use https://, ipfs:// or ar:// with a host.', '请使用带主机名的 https://、ipfs:// 或 ar:// 链接。'],
  hex:['Use 64 hexadecimal digits for each fingerprint.', '每个指纹须为 64 位十六进制。']
}
const fail = key => Object.assign(Error(errors[key][0]), { pair:errors[key] })
function show(pair, bad = false) {
  message = pair
  $('status').textContent = pair ? t(...pair) : ''
  $('status').classList.toggle('error', bad)
}
function node(tag, text, className) {
  const el = document.createElement(tag)
  el.textContent = text
  if (className) el.className = className
  return el
}
const short = id => id.slice(0, 9) + '…' + id.slice(-6)

function renderTree() {
  const tree = $('tree')
  tree.replaceChildren()
  if (!hall || !hall.entries.length) {
    tree.append(node('p', hall ? t('No entries yet.', '这里还没有作品。') :
      t('Read a hall to see its entries.', '读取客厅后，作品会在这里展开。'), 'empty'))
    return
  }
  for (const {entry:e, depth} of walk(hall)) {
    const card = node('section', '', 'work depth' + Math.min(depth, 3))
    const badge = node('span', e.relayOpen ? t('relay: open','欢迎接棒') : t('relay: closed','暂不接棒'), 'badge')
    const heading = node('h3', (depth ? '↳ ' : '') + e.title)
    const author = node('span', short(e.author))
    author.title = e.author
    const meta = node('div', '#' + e.seq + ' · ', 'note')
    meta.append(author, ' · ' + new Date(e.timestamp * 1000).toUTCString())
    card.append(badge, heading, meta)
    if (e.parent !== ZERO) {
      const parent = node('div', t('From ', '接棒自 ') + short(e.parent), 'note')
      parent.title = e.parent
      card.append(parent)
    }
    if (e.body) card.append(node('pre', e.body))
    if (e.uri) {
      const link = node(safeURI(e.uri) ? 'a' : 'span', e.uri)
      if (link.tagName === 'A') {
        link.href = e.uri
        link.rel = 'noreferrer noopener nofollow'
        link.target = '_blank'
      }
      card.append(link)
    }
    const row = node('div', '', 'actions')
    const copy = node('button', short(e.fingerprint) + ' · ' + t('Copy','复制'))
    copy.title = e.fingerprint
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(e.fingerprint)
        copy.textContent = t('Copied','已复制')
      } catch { copy.replaceWith(node('code', e.fingerprint)) }
    }
    row.append(copy)
    if (e.relayOpen) {
      const next = node('button', t('Continue','接棒续写'))
      next.onclick = () => {
        $('parent').value = e.fingerprint
        $('fingerprint').value = ''
        $('write').scrollIntoView()
        $('title').focus({ preventScroll:true })
      }
      row.append(next)
    }
    card.append(row)
    tree.append(card)
  }
}

function controls() {
  const unavailable = busy || !wallet()
  const locked = unavailable || (mainnet() && !$('confirm').checked)
  for (const id of ['network','wallet','refresh','address','confirm','language']) $(id).disabled = busy
  $('switch').disabled = unavailable
  $('read').disabled = unavailable || !addressOK(address())
  $('post').disabled = locked || !addressOK(address())
  $('deploy').disabled = locked
  $('risk').hidden = !mainnet()
  $('seeds').replaceChildren()
  for (const entry of opening) {
    const done = hall?.entries.some(e => e.fingerprint === entry.fingerprint)
    const row = node('div', '', 'seed')
    const label = node('span', t(entry.english, entry.title))
    label.append(node('code', ' · ' + short(entry.fingerprint)))
    label.title = entry.fingerprint
    const button = node('button', done ? t('On-chain ✓','已上链 ✓') : t('Register','登记'))
    button.disabled = done || $('post').disabled
    button.onclick = () => run(() => write(entry))
    row.append(label, button)
    $('seeds').append(row)
  }
}

async function run(action) {
  if (busy) return
  busy = true
  controls()
  show(['Working… Check your wallet for any prompts.', '处理中，请留意钱包提示。'])
  try { await action() }
  catch (err) {
    const detail = [err?.code, err?.message ?? String(err), err?.data?.message].filter(Boolean).join(' · ')
    show(err.pair ?? ['Wallet / RPC error · ' + detail, '钱包或 RPC 错误 · ' + detail], true)
    $('status').scrollIntoView({block:'nearest'})
  } finally { busy = false; controls() }
}

function resetHall() {
  hall = null
  $('confirm').checked = false
  $('receipt').hidden = true
  show(null)
  renderTree()
  controls()
}
function selectNetwork() {
  $('address').value = ''
  try { $('address').value = localStorage.getItem(key()) || '' } catch {}
  resetHall()
}
function saveAddress() {
  try {
    if (addressOK(address())) localStorage.setItem(key(), address())
    else if (!address()) localStorage.removeItem(key())
  } catch { /* Storage can be disabled on local files. */ }
}
function walletOptions() {
  const selected = $('wallet').value || '0'
  $('wallet').replaceChildren(...wallets.map((w, i) => new Option(w.name, String(i))))
  if (wallets.length) $('wallet').value = selected
  else $('wallet').add(new Option(t('No wallet found','未发现钱包'), ''))
}
async function refresh() {
  wallets = []
  try { wallets = await discover() }
  finally { walletOptions() }
  show(wallets.length ? null : ['Enable a browser wallet with access to this page.', '请启用钱包并允许其访问此页。'])
}
function session(writing) {
  const provider = wallet(), target = network()
  return async (method, ...params) => {
    const chain = await chainOf(provider)
    if (chain !== target || network() !== target || wallet() !== provider) throw fail('network')
    if (writing && mainnet() && !$('confirm').checked) throw fail('risk')
    return provider.request({ method, params })
  }
}
async function read(rpc = session(false)) {
  const to = address()
  if (!addressOK(to)) throw fail('address')
  const result = await readHall(data => rpc('eth_call', {to, data}, 'latest'))
  hall = result
  saveAddress()
  renderTree()
  show([result.entries.length + ' entries read.', '已读取 ' + result.entries.length + ' 件作品。'])
}
function draft() {
  const value = id => $(id).value
  const title = value('title'), uri = value('uri'), body = value('body')
  const parent = value('parent').trim(), fingerprint = value('fingerprint').trim()
  const size = text => new TextEncoder().encode(text).length
  if (!title || size(title) > 120 || size(uri) > 256 || size(body) > 2048 || !(uri || body) ||
      /[\x00-\x1f\x7f]/.test(title + uri) || /[\x00-\x08\x0b-\x1f\x7f]/.test(body) ||
      [title, uri, body].some(s => !s.isWellFormed())) throw fail('fields')
  if (uri && !safeURI(uri)) throw fail('uri')
  if ([parent, fingerprint].some(s => s && !/^[0-9a-f]{64}$/i.test(s))) throw fail('hex')
  return { title, body, uri, parent, fingerprint, relayOpen:$('relay').checked }
}
async function write(entry) {
  const rpc = session(true)
  const to = entry ? address() : null
  if (entry && !addressOK(to)) throw fail('address')
  if (entry?.fingerprint && entry.fingerprint !== ZERO) {
    const seq = await rpc('eth_call', {to, data:'0x6e92742a' + entry.fingerprint}, 'latest')
    if (BigInt(seq)) {
      await read(rpc)
      show(['Fingerprint already registered.', '该指纹已登记。'], true)
      return
    }
  }
  const data = entry ? postData(entry) : artifact.bytecode
  const receipt = $('receipt')
  const target = await transact(rpc, data, to, artifact.runtime, hash => {
    receipt.textContent = hash
    receipt.hidden = false
    show(errors.pending)
    receipt.scrollIntoView({block:'nearest'})
  }, fail)
  $('address').value = target
  saveAddress()
  hall = null
  renderTree()
  await read(rpc)
  show(['Confirmed · Hall refreshed.', '交易已确认，客厅已刷新。'])
}

$('language').onclick = () => {
  zh = !zh
  document.documentElement.lang = zh ? 'zh-CN' : 'en'
  for (const el of document.querySelectorAll('[data-zh]')) {
    el.dataset.en ??= el.textContent
    el.textContent = t(el.dataset.en, el.dataset.zh)
  }
  walletOptions()
  show(message, $('status').classList.contains('error'))
  renderTree()
  controls()
}
$('network').onchange = selectNetwork
$('wallet').onchange = resetHall
$('address').oninput = () => { saveAddress(); resetHall() }
$('confirm').onchange = controls
$('refresh').onclick = () => { resetHall(); run(refresh) }
$('switch').onclick = () => run(async () => {
  await wallet().request({ method:'wallet_switchEthereumChain', params:[{chainId:'0x' + network().toString(16)}] })
  if (await chainOf(wallet()) !== network()) throw fail('network')
  show(['Network switched.', '网络已切换。'])
})
$('read').onclick = () => run(() => read())
$('post').onclick = () => run(() => write(draft()))
$('deploy').onclick = () => run(() => write())
selectNetwork()
run(refresh)

})()
