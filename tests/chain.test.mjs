import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { compile } from '../tools/compile-contract.mjs'
import { api, artifact, author, deployed } from './evm.mjs'
import core from '../web/chain-core.js'
import { readHall, buildTree, decodeList, listData, walk } from '../tools/chain-read.mjs'

const read = file => readFileSync(file, 'utf8')
const sha = data => createHash('sha256').update(data).digest('hex')
const zero = '0x' + core.ZERO
const outside = '0x' + 'ab'.repeat(32)
const post = [zero, outside, '星🌙', 'ar://star', '字\n\tline', true]

test('compile source, compare distributed artifacts and deploy exact runtime', async () => {
  assert.deepEqual(compile(), artifact)
  assert.deepEqual(JSON.parse(read('contracts/TheNextToken.abi.json')), artifact.abi)
  assert.equal(read('web/chain-contract.js'), read('docs/chain-contract.js'))
  const { address, code, call } = await deployed()
  assert.equal(await code(address), artifact.runtime)
  assert.equal(await call('count'), 0n)
  assert.equal(await call('seqByFingerprint', outside), 0n)
  assert.equal(api.getFunction('seqByFingerprint').selector, '0x6e92742a')
})

test('packed automatic SHA-256, event topics & fields, repeat author, external parent', async () => {
  const { exec, address, call } = await deployed()
  const data = core.postData({ parent:outside.slice(2), title:post[2], uri:post[3], body:post[4], relayOpen:true })
  assert.equal(data, api.encodeFunctionData('post', post))
  const { logs, output } = await exec({to:address, data})
  const fp = '0x' + sha(Buffer.concat([Buffer.from(outside.slice(2), 'hex'), Buffer.from('\n' + post.slice(2,5).join('\n'))]))
  assert.equal(BigInt(output), 1n)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].name, 'Posted')
  assert.equal(logs[0].fragment.inputs.filter(i => i.indexed).length, 3)
  assert.deepEqual([...logs[0].args], [1n, fp, outside, author, true, ...post.slice(2,5)])
  const entry = await call('get', 1)
  assert.deepEqual([...entry], [fp, outside, author, entry.timestamp, true, ...post.slice(2,5)])
  await assert.rejects(call('post', ...post.slice(0,5), false), /DuplicateFingerprint/)
  assert.equal(await call('post', outside, fp, '二', '', 'again', false), 2n)
  assert.equal(await call('post', zero, fp, '三', 'ipfs://abc', '', true), 3n)
  assert.deepEqual([...await call('childrenOf', fp)], [2n, 3n])
  assert.equal(await call('seqByFingerprint', outside), 2n)
  await assert.rejects(call('post', outside, zero, 'other', '', 'x', false), /DuplicateFingerprint/)
  await assert.rejects(exec({to:address, data, value:1n}), /revert/i)
})

test('opening manifests, 20 byte-identical mirrors, parent tree and bounded slices', async () => {
  const { call, raw } = await deployed()
  const catalog = JSON.parse(read('docs/catalog.json'))
  assert.equal(catalog.length, 4)
  let files = 0
  for (const {id, path} of catalog) {
    for (const file of readdirSync(path)) {
      assert.equal(sha(readFileSync(path + file)), sha(readFileSync('docs/' + path + file)))
      files++
    }
    const text = read(path + 'manifest.json')
    assert.equal(sha(text), id)
    const {title, parent, relay} = JSON.parse(text)
    const seq = await call('post', '0x' + id, parent ? '0x' + parent : zero, title, '', id, relay === 'open')
    assert.equal(await call('seqByFingerprint', '0x' + id), seq)
  }
  assert.equal(files, 20)
  assert.equal(await call('count'), 4n)
  const result = await readHall(raw)
  const star = result.entries.find(e => e.fingerprint.startsWith('c72a6bfa0eca9f8a'))
  const cat = result.entries.find(e => e.fingerprint.startsWith('acfeecddb540b87a'))
  assert.equal(cat.parent, star.fingerprint)
  assert.deepEqual(result.tree.children[star.fingerprint], [cat.seq])
  assert.deepEqual([...await call('childrenOf', '0x' + star.fingerprint)], [BigInt(cat.seq)])
  assert.equal(result.tree.roots.length, 3)
  assert.equal([...walk(result)].find(x => x.entry === cat).depth, 1)
  assert.equal((await call('list', 1, 2))[0].title, result.entries[1].title)
  assert.equal((await call('list', 3, 32)).length, 1)
  for (const [offset, limit] of [[4, 1], [2n**256n - 1n, 32], [0, 0]]) assert.equal((await call('list', offset, limit)).length, 0)
  await assert.rejects(call('list', 0, 33), /InvalidPagination/)
  for (const seq of [0,5]) await assert.rejects(call('get', seq), /EntryNotFound/)
})

test('byte limits, forbidden controls, malformed UTF-8 and empty content', async () => {
  const { call, raw } = await deployed()
  for (const [index, text, reason] of [
    [2, '', /InvalidTitle/], [2,'字'.repeat(41), /InvalidTitle/],
    [3, 'x'.repeat(257), /InvalidUri/], [4, 'x'.repeat(2049), /InvalidBody/],
    ...[2,3,4].flatMap(i => ['\0','\r','\x1f','\x7f', ...(i === 4 ? [] : ['\n','\t'])].map(c => [i, 'x' + c, /ControlCharacter/]))
  ]) await assert.rejects(call('post', ...post.with(index, text)), reason)
  await assert.rejects(call('post', zero, zero, 'x', '', '', true), /EmptyContent/)
  for (const invalid of ['80','c0','c2','eda080','f4908080','e08080','f0808080','f5','c201']) {
    const data = api.encodeFunctionData('post', post.with(2,'z'.repeat(invalid.length / 2)))
    await assert.rejects(raw(data.replace('7a'.repeat(invalid.length / 2),invalid)), /InvalidUtf8/)
  }
  assert.equal(await call('count'), 0n)
  await call('post', zero, zero, '字'.repeat(40), 'x'.repeat(256), '🌙'.repeat(512), true)
  assert.equal((await readHall(raw)).entries[0].body.length, 1024)
})

test('wallet discovery ignores broken injection, prefers MetaMask, bounds hangs and falls back to net_version', async () => {
  let tried = 0
  const host = new EventTarget()
  host.ethereum = {request:async () => { tried++; throw Error('eth_chainId is not supported') }}
  const meta = {request:async () => '0xaa36a7'}
  const fallback = {request:async ({method}) => {
    if (method === 'net_version') return '8453'
    throw Object.assign(Error('unknown method'), { code:-32601 })
  }}
  host.addEventListener('eip6963:requestProvider', () => {
    for (const [provider, name] of [[fallback,'Other'],[meta,'MetaMask'],[{request:() => new Promise(() => {})},'Stalled']])
      host.dispatchEvent(new CustomEvent('eip6963:announceProvider', {detail:{provider, info:{name}}}))
  })
  const wallets = await core.discovery(host)()
  assert.equal(tried, 2)
  assert.deepEqual(wallets.map(w => w.chain), [11155111,8453])
  assert.equal(wallets[0].provider, meta)
  await assert.rejects(core.chainOf({request:async () => { throw Object.assign(Error('denied'), {code:4001}) }}), {code:4001})
})

test('wallet sends standard transactions only and stops on changed account or code', async () => {
  const calls = []
  const hash = '0x' + '1'.repeat(64)
  const responses = {eth_requestAccounts:[author], eth_accounts:[author], eth_getCode:artifact.runtime,
    eth_sendTransaction:hash, eth_getTransactionReceipt:{ status:'0x1', contractAddress:author }}
  const rpc = async (method, arg) => {
    if (['eth_estimateGas','eth_sendTransaction'].includes(method)) {
      assert.ok(!('chainId' in arg))
      calls.push([method,arg])
    }
    return responses[method]
  }
  const send = to => core.transact(rpc, '0xab', to, artifact.runtime, h => assert.equal(h,hash), Error)
  await send(null)
  await send(author)
  assert.equal(calls.length, 4)
  assert.equal(calls[1][1].to, undefined)
  assert.equal(calls[3][1].to, author)
  responses.eth_accounts = []
  await assert.rejects(send(author), /accountError/)
  responses.eth_getCode = '0x'
  await assert.rejects(send(author), /contractError/)
  assert.equal(calls.filter(([method]) => method === 'eth_sendTransaction').length, 2)
})

test('codec rejects truncation and cycles remain traversable', async () => {
  assert.equal(listData(3, 16), api.encodeFunctionData('list',[3,16]))
  assert.equal(core.countData, api.encodeFunctionData('count'))
  assert.throws(() => decodeList('0x'))
  await assert.rejects(readHall(async () => '0x' + 'f'.repeat(64)))
  const entries = ['b','a','c','unknown'].map((parent,i) => ({parent, seq:i+1, fingerprint:'abcd'[i]}))
  const tree = buildTree(entries)
  assert.equal(tree.cycles.length, 2)
  assert.equal([...walk({tree, entries})].length, 4)
})

async function localReader(t, raw, address) {
  const calls = []
  const server = createServer(async (req,res) => {
    let body = ''
    for await (const part of req) body += part
    const {id,method,params:[{data,to},block]} = JSON.parse(body)
    calls.push([method,to,block,data])
    res.end(JSON.stringify({jsonrpc:'2.0', id, result:await raw(data)}))
  })
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const run = (...flags) => promisify(execFile)(process.execPath, ['tools/chain-read.mjs','http://127.0.0.1:' + server.address().port,address,...flags])
  return { run, calls }
}

test('Node CLI via local JSON-RPC, paged EVM results in JSON and text', async t => {
  const {call, raw, address} = await deployed()
  for (let i=0; i<17; i++) await call('post', zero, zero, '第' + i, '', 'line\n\t🌙', true)
  const {run, calls} = await localReader(t, raw, address)
  const result = JSON.parse((await run('--json')).stdout)
  assert.equal(result.data_only, true)
  assert.equal(result.tree.roots.length, 17)
  assert.equal(result.entries[16].body, 'line\n\t🌙')
  assert.deepEqual(calls, [core.countData,listData(0,16),listData(16,1)].map(data => ['eth_call',address,'latest',data]))
  assert.match((await run()).stdout, /data_only: true.*#17 "第16"/s)
})

const encode = (...args) => promisify(execFile)(process.execPath, ['tools/chain-post.mjs', ...args])

test('offline calldata → deployed EVM → reader CLI preserves fingerprint and parent tree', async t => {
  const {call, exec, raw, address} = await deployed()
  const root = JSON.parse((await encode('--title','Root','--uri','ipfs://abc','--fingerprint',outside.slice(2))).stdout)
  assert.equal(root.to, null)
  assert.equal(root.parent, zero)
  assert.equal(root.fingerprint, outside)
  assert.equal(root.relayOpen, true)
  assert.equal(root.calldata, api.encodeFunctionData('post',[outside, zero, 'Root', 'ipfs://abc', '', true]))
  await exec({to:address, data:root.calldata})

  const dir = mkdtempSync(join(tmpdir(), 'tnt-post-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  const path = join(dir, 'body.txt')
  const [,,title,uri,body] = post
  writeFileSync(path, body)
  const {stdout, stderr} = await encode('--title',title,'--parent',root.fingerprint,'--body-file',path,
    '--uri',uri,'--closed','--contract',address)
  assert.equal(stderr, '')
  const tx = JSON.parse(stdout)
  // Let Solidity compute the ID independently, rolling back the probe.
  const probe = await exec({to:address, data:api.encodeFunctionData('post',post.with(5,false))}, true)
  const fingerprint = probe.logs[0].args.fingerprint
  assert.deepEqual(tx, {
    data_only:true, method:api.getFunction('post').format(), to:address, fingerprint,
    parent:outside, title, uri, relayOpen:false,
    calldata:api.encodeFunctionData('post',[fingerprint,outside,title,uri,body,false])
  })
  const {output, logs} = await exec({to:tx.to, data:tx.calldata})
  assert.equal(BigInt(output), 2n)
  assert.equal(logs[0].args.fingerprint, tx.fingerprint)
  const entry = await call('get', 2)
  assert.equal(entry.fingerprint, tx.fingerprint)
  assert.deepEqual([...await call('childrenOf', outside)], [2n])
  const {run} = await localReader(t, raw, address)
  const result = JSON.parse((await run('--json')).stdout)
  assert.deepEqual(result.tree.roots, [1])
  assert.deepEqual(result.tree.children[root.fingerprint.slice(2)], [2])
  assert.deepEqual(result.entries[1], {
    seq:2, fingerprint:tx.fingerprint.slice(2), parent:outside.slice(2), author,
    timestamp:Number(entry.timestamp), relayOpen:false, title, uri, body
  })
  writeFileSync(path, Buffer.from([0xc0,0x80]))
  await assert.rejects(encode('--title',title,'--body-file',path), /UTF-8/)
})

test('offline CLI limits, controls, IDs and unsupported options fail with empty stdout', async () => {
  assert.match((await encode('--help')).stdout, /--body-file/)
  const title = '字'.repeat(40), body = '🌙'.repeat(512), uri = 'ar://' + 'x'.repeat(251)
  const ok = JSON.parse((await encode('--title',title,'--body',body,'--uri',uri,'--parent',outside.slice(2))).stdout)
  assert.equal(ok.calldata, api.encodeFunctionData('post',[ok.fingerprint,outside,title,uri,body,true]))
  for (const args of [
    ['--body','x'], ['--title','','--body','x'], ['--title','x','--uri','','--body',''],
    ['--title',title+'x','--body','y'], ['--title','x\t','--body','y'],
    ...[['--body',body+'x'],['--uri',uri+'x'],['--body','a\rb'],['--body','a\x7f'],
      ['--uri','ar://x\n'],['--uri','javascript:bad']].map(a => ['--title','x',...a]),
    ...[['--parent','ab'],['--parent','g'.repeat(64)],['--fingerprint','0x12'],
      ['--fingerprint',outside+'0'],['--contract',outside],['--body-file','file'],
      ['--private-key','forbidden']].map(a => ['--title','x','--body','y',...a])
  ]) await assert.rejects(encode(...args), {code:1, stdout:'', stderr:/\S/})
})

test('agent discovery files have exact frontmatter, local links and byte-identical sources', () => {
  const skill = read('docs/SKILL.md'), index = read('docs/llms.txt')
  assert.ok(skill.startsWith('---\nname: the-next-token\n' +
    'description: Read unfinished AI and human works from The Next Token living room (static hall or permissionless on-chain relay register) and prepare safe continuation transactions without exposing private keys.\n---\n'))
  assert.match(index, /^# The Next Token\n\n> /)
  assert.doesNotMatch(skill + index, /[a-z]:[\\/](?!\/)|[\\/](?:Users|home)[\\/]/i)
  for (const text of [skill,index]) assert.match(text, /data_only: true/)
  assert.deepEqual(readFileSync('docs/llms.txt'), readFileSync('tools/llms.txt'))
  const links = new Set([...index.matchAll(/\]\(\.\/([^)]+)\)/g)].map(m => m[1]))
  for (const path of ['SKILL.md','contracts/TheNextToken.sol','contracts/TheNextToken.abi.json',
    'tools/chain-read.mjs','tools/chain-post.mjs','web/chain-core.js']) {
    assert.ok(links.has(path))
    assert.deepEqual(readFileSync('docs/' + path), readFileSync(path))
  }
  for (const path of ['.well-known/next-token.txt','catalog.json','index.html','chain.html']) {
    assert.ok(links.has(path))
    assert.ok(read('docs/' + path).length)
  }
})

test('static boundary, isolated CSP and URI policy', () => {
  const index = read('docs/index.html')
  assert.match(index, /href="\.\/chain.html"/)
  for (const page of [index, ...readdirSync('docs/w').map(f => read('docs/w/' + f))]) {
    assert.match(page, /script-src 'none'/)
    assert.doesNotMatch(page, /<script\b|\son\w+=/i)
  }
  const html = read('docs/chain.html'), js = read('docs/chain.js')
  assert.ok(html.includes('content="default-src \'none\'; script-src \'self\'; style-src \'self\'; img-src \'self\'; base-uri \'none\'; form-action \'none\'; object-src \'none\'"'))
  assert.doesNotMatch(html + js, /\bstyle\s*=|setAttribute\s*\(\s*['"]style|\.innerHTML|\.outerHTML|insertAdjacentHTML|fetch\(/i)
  for (const uri of ['javascript:alert(1)','data:text/html,x','//x','https://','https://x@evil','ipfs:///bad','https://x\ny']) assert.equal(core.safeURI(uri), false)
  for (const uri of ['ar://abc','https://example.invalid/','ipfs://abc/1']) assert.equal(core.safeURI(uri), true)
})
