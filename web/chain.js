const opening = /* opening */[]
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
