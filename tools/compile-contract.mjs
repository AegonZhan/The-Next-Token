import { readFileSync, writeFileSync } from 'node:fs'
import { dependency } from './deps.mjs'

const solc = dependency('solc')
const file = name => new URL('../' + name, import.meta.url)
const source = 'contracts/TheNextToken.sol'

export function compile() {
  if (!solc.version().startsWith('0.8.34+')) throw Error('Expected solc 0.8.34')
  const result = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { [source]: { content: readFileSync(file(source), 'utf8') } },
    settings: {
      optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'shanghai',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.methodIdentifiers'] } }
    }
  })))
  for (const error of result.errors ?? []) {
    if (error.severity === 'error') throw Error(error.formattedMessage)
    console.warn(error.formattedMessage)
  }
  const { abi, evm } = result.contracts[source].TheNextToken
  return { abi, bytecode: '0x' + evm.bytecode.object, runtime: '0x' + evm.deployedBytecode.object, methods: evm.methodIdentifiers }
}

if (import.meta.main) {
  const artifact = compile()
  writeFileSync(file('contracts/TheNextToken.abi.json'), JSON.stringify(artifact.abi, null, 2) + '\n')
  const script = 'window.TNT_CONTRACT = ' + JSON.stringify(artifact) + ';\n'
  for (const dir of ['web', 'docs']) writeFileSync(file(dir + '/chain-contract.js'), script)
  console.log('Init/runtime bytes:', artifact.bytecode.length / 2 - 1, artifact.runtime.length / 2 - 1, artifact.methods)
}
