import { readFileSync } from 'node:fs'
import { dependency } from '../tools/deps.mjs'
const { createVM } = dependency('@ethereumjs/vm')
const { createAddressFromString, hexToBytes, bytesToHex } = dependency('@ethereumjs/util')
const { Interface } = dependency('ethers')

export const artifact = JSON.parse(readFileSync('docs/chain-contract.js', 'utf8').trim().slice('window.TNT_CONTRACT = '.length, -1))
export const api = new Interface(artifact.abi)
export const author = '0x' + '12'.repeat(20)

export async function engine() {
  const vm = await createVM()
  async function exec({to, data, from = author, value = 0n}, simulate = false) {
    if (simulate) await vm.stateManager.checkpoint()
    try {
      const result = await vm.evm.runCall({
        caller:createAddressFromString(from), data:hexToBytes(data),
        to:to ? createAddressFromString(to) : undefined,
        gasLimit:12000000n, value:BigInt(value), skipBalance:true
      })
      const {returnValue, exceptionError, logs, executionGasUsed} = result.execResult
      const output = bytesToHex(returnValue)
      if (exceptionError) throw Error(output === '0x' ? exceptionError.error : api.parseError(output).name)
      return { output, address:result.createdAddress?.toString(), gas:executionGasUsed,
        logs:logs.map(([, topics, data]) => api.parseLog({topics:topics.map(t => bytesToHex(t)), data:bytesToHex(data)})) }
    } finally {
      if (simulate) await vm.stateManager.revert()
    }
  }
  const code = async address => bytesToHex(await vm.stateManager.getCode(createAddressFromString(address)))
  return { exec, code }
}

export async function deployed() {
  const { exec, code } = await engine()
  const { address } = await exec({data:artifact.bytecode})
  const raw = async data => (await exec({to:address, data})).output
  async function call(name, ...args) {
    const result = await raw(api.encodeFunctionData(name, args))
    return api.decodeFunctionResult(name, result)[0]
  }
  return { exec, code, address, raw, call }
}
