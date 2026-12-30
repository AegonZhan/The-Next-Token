// Optional offline integration test. Use a fresh, extension-free Chrome profile.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { author, engine, api } from './evm.mjs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({
  channel:'chrome', headless:true, args:['--disable-extensions','--disable-background-networking']
})
try {
  console.log('Chrome', browser.version())
  for (const width of [1440, 390]) await exercise(width)
} finally { await browser.close() }

async function exercise(width) {
  const context = await browser.newContext({ viewport:{width,height:900}, offline:true })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  const errors = [], external = [], methods = [], receipts = new Map()
  page.on('request', r => { if (!r.url().startsWith('file:')) external.push(r.url()) })
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  const { exec, code } = await engine()
  let chain = '0xaa36a7', changeDuringEstimate = false
  await page.exposeFunction('mockRequest', async ({method, params = []}) => {
    methods.push(method)
    const [arg] = params
    switch (method) {
      case 'eth_chainId': return chain
      case 'wallet_switchEthereumChain': chain = arg.chainId; return null
      case 'eth_accounts': case 'eth_requestAccounts': return [author]
      case 'eth_getCode': return code(arg)
      case 'eth_call': return (await exec(arg, true)).output
      case 'eth_estimateGas':
        assert.ok(!('chainId' in arg))
        if (changeDuringEstimate) chain = '0x2105'
        return '0x' + (await exec(arg, true)).gas.toString(16)
      case 'eth_sendTransaction': {
        assert.equal(chain, '0xaa36a7')
        assert.ok(!('chainId' in arg))
        const result = await exec(arg)
        const hash = '0x' + String(receipts.size + 1).padStart(64,'0')
        receipts.set(hash, {status:'0x1', contractAddress:result.address})
        return hash
      }
      case 'eth_getTransactionReceipt': return receipts.get(arg)
      default: throw Error(method)
    }
  })
  await page.addInitScript(() => {
    window.badAttempts = 0
    window.ethereum = {request:async () => {
      window.badAttempts++
      throw Error('eth_chainId is not supported')
    }}
    const announce = (name, provider) => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
      detail:{info:{name}, provider}
    }))
    window.addEventListener('eip6963:requestProvider', () => {
      announce('Other', {request:async () => '0x1'})
      announce('MetaMask', {request:window.mockRequest})
    })
  })
  const el = s => page.locator(s)
  const click = s => el(s).click()
  async function settled() {
    await page.waitForFunction(() => !document.getElementById('network').disabled)
    assert.equal(await el('#status.error').count(), 0, await el('#status').textContent())
  }
  async function check() {
    assert.deepEqual(errors, [])
    assert.deepEqual(external, [])
    assert.equal(await el('[style]').count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  await page.goto(pathToFileURL('docs/index.html').href)
  assert.equal(await el('script').count(), 0)
  await check()
  await click('a[href="./chain.html"]')
  await settled()
  assert.equal(await el('#wallet option:checked').textContent(), 'MetaMask')
  assert.ok(await page.evaluate(() => window.badAttempts >= 2))
  await check()
  await click('summary')
  await click('#deploy')
  await settled()
  const address = await el('#address').inputValue()
  assert.match(address, /^0x[a-f0-9]{40}$/)
  assert.equal(await el('#receipt').isVisible(), true)
  for (let i=0; i<4; i++) {
    await el('#seeds button').nth(i).click()
    await settled()
    assert.equal(await el('#seeds button:disabled').count(), i+1)
  }
  await page.reload()
  await settled()
  assert.equal(await el('#address').inputValue(), address)
  const start = methods.length
  await click('#read')
  await settled()
  assert.ok(methods.slice(start).every(m => ['eth_chainId','eth_call'].includes(m)))
  assert.equal(await el('.work').count(), 4)
  assert.match(await el('.depth1 h3').textContent(), /纸背/)
  await el('.depth1 .actions button').last().click()
  const parent = await el('#parent').inputValue()
  assert.match(parent, /^acfeecddb540b87a[a-f0-9]{48}$/)
  assert.ok(await el('#title').evaluate(input => input === document.activeElement))
  await el('#title').fill('<img src=x onerror=alert(1)>')
  await el('#body').fill('🌙\n<script>alert(1)</script>')
  await el('#uri').fill('ipfs://abc')
  await click('#post')
  await settled()
  assert.equal(await el('.depth2 a').getAttribute('href'), 'ipfs://abc')
  assert.equal(await el('.work img, .work script').count(), 0)
  await exec({to:address,data:api.encodeFunctionData('post', ['0x' + '0'.repeat(64),'0x' + parent,'closed','javascript:alert(1)','x'.repeat(2048),false])})
  await click('#read')
  await settled()
  assert.equal(await el('.depth2').last().locator('a').count(), 0)
  assert.equal(await el('.depth2').last().locator('button').count(), 1)
  await check()
  for (const id of ['8453','1']) {
    await el('#network').selectOption(id)
    assert.equal(await el('#address').inputValue(), '')
    await el('#address').fill(address)
    await click('#switch')
    await settled()
    assert.equal(Number(chain), Number(id))
    assert.equal(await el('#risk').isVisible(), true)
    for (const s of ['#post','#deploy','#seeds button:first-of-type']) assert.ok(await el(s).first().isDisabled())
    await click('#confirm')
    assert.ok(await el('#deploy').isEnabled() && await el('#post').isEnabled())
    await check()
  }
  await click('#language')
  assert.equal(await el('#read').textContent(), '读取链上客厅')
  await el('#network').selectOption('11155111')
  await click('#switch')
  await settled()
  await click('#read')
  await settled()
  assert.equal(await el('.work').count(), 6)
  assert.equal(await el('.actions button').nth(1).textContent(), '接棒续写')
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('[data-zh]')].every(e => e.textContent && e.textContent === e.dataset.zh)))
  await check()
  await click('#language')
  assert.equal(await el('#read').textContent(), 'Read On-chain Hall')
  changeDuringEstimate = true
  const sent = methods.filter(m => m === 'eth_sendTransaction').length
  await el('#title').fill('Abort before sending')
  await click('#post')
  await el('#status.error').waitFor()
  assert.equal(chain, '0x2105')
  assert.match(await el('#status').textContent(), /target network/)
  assert.equal(methods.filter(m => m === 'eth_sendTransaction').length, sent)
  assert.equal(receipts.size, 6)
  await check()
  console.log(width, 'OK: deploy + 4 seeds + continuation, unsafe entry, mainnet locks, EN/ZH, no external requests/errors/overflow/styles')
  await context.close()
}
