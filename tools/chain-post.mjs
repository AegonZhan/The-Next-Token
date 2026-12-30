#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { parseArgs } from 'node:util'
import core from '../web/chain-core.js'

const usage = `node tools/chain-post.mjs --title <text> [--body <text> | --body-file <path>]
  [--uri <https://… | ipfs://… | ar://…>] [--parent <64hex>] [--fingerprint <64hex>]
  [--closed] [--contract <0x40hex>]
UTF-8 bytes: title 1..120, body <=2048 (LF and TAB allowed), URI <=256.
Provide a body or URI. Use a local UTF-8 file with LF line endings.
Hex IDs accept an optional 0x. Omit parent for a root, fingerprint for SHA-256.
Relay is open unless --closed. Offline JSON only. Never supply a private key.`

function bytes32(value, name) {
  if (!/^(?:0x)?[0-9a-f]{64}$/i.test(value)) throw Error('Invalid --' + name)
  return value.slice(-64).toLowerCase()
}

function checkText(name, text, limit, multiline = false) {
  const controls = multiline ? /[\x00-\x08\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/
  if (!text.isWellFormed() || Buffer.byteLength(text) > limit || controls.test(text))
    throw Error('Invalid --' + name + ' (UTF-8 length or control character)')
}

function fileBody(path) {
  if (/^[\\/]{2}/.test(path)) throw Error('Use a local --body-file')
  try {
    const file = statSync(path)
    if (!file.isFile() || file.size > 2048) throw Error()
    return new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(readFileSync(path))
  } catch {
    throw Error('Expected a readable UTF-8 --body-file of at most 2048 bytes')
  }
}

function build(args) {
  const string = { type:'string' }
  const { values:v } = parseArgs({ args, options:{
    title:string, body:string, 'body-file':string, uri:string, parent:string,
    fingerprint:string, contract:string, closed:{type:'boolean'}, help:{type:'boolean'}
  } })
  if (v.help) return usage
  if (v.body !== undefined && v['body-file'] !== undefined) throw Error('Choose --body or --body-file')
  const { title, uri = '', contract:to = null } = v
  if (!title) throw Error('Missing or empty --title')
  checkText('title', title, 120)
  checkText('uri', uri, 256)
  if (uri && !core.safeURI(uri)) throw Error('Use an https://, ipfs:// or ar:// URI without credentials')
  if (to !== null && !/^0x[0-9a-fA-F]{40}$/.test(to)) throw Error('Invalid --contract')
  const parent = bytes32(v.parent ?? core.ZERO, 'parent')
  const supplied = bytes32(v.fingerprint ?? core.ZERO, 'fingerprint')
  const body = v['body-file'] === undefined ? v.body ?? '' : fileBody(v['body-file'])
  checkText('body', body, 2048, true)
  if (!body && !uri) throw Error('Provide a nonempty body or URI')

  // Match Solidity's packed bytes32 followed by LF-delimited UTF-8.
  const fingerprint = supplied === core.ZERO
    ? createHash('sha256').update(Buffer.from(parent, 'hex')).update('\n' + title + '\n' + uri + '\n' + body).digest('hex')
    : supplied
  const relayOpen = !v.closed
  const calldata = core.postData({ fingerprint, parent, title, uri, body, relayOpen })
  return JSON.stringify({
    data_only:true, method:'post(bytes32,bytes32,string,string,string,bool)', to,
    fingerprint:'0x' + fingerprint, parent:'0x' + parent, title, uri, relayOpen, calldata
  })
}

try {
  console.log(build(process.argv.slice(2)))
} catch (err) {
  console.error(err.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid arguments. See --help.' : err.message)
  process.exitCode = 1
}
