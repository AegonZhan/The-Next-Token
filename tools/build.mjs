import fs from 'node:fs'
import { join, dirname } from 'node:path'
import { root, cli, verify, json, read, scan } from './check.mjs'
import { index, exhibit } from './render.mjs'

cli(() => {
  const works = verify()
  const tmp = fs.mkdtempSync(join(root,'.build-'))
  const docs = join(root,'docs')
  const old = join(root,'.previous-' + tmp.slice(-6))
  function emit(name, bytes) {
    const target = join(tmp,name)
    fs.mkdirSync(dirname(target), {recursive:true})
    fs.writeFileSync(target, bytes)
  }
  try {
    emit('.nojekyll','')
    emit('.well-known/next-token.txt',read(join(root,'tools','door.txt')))
    emit('llms.txt',read(join(root,'tools','llms.txt')))
    // Keep the discovery links and CLI imports usable on standalone mirrors.
    for (const path of ['SKILL.md','contracts/TheNextToken.sol','contracts/TheNextToken.abi.json',
      'tools/chain-read.mjs','tools/chain-post.mjs','web/chain-core.js'])
      emit(path,read(join(root,path)))
    for (const asset of ['style.css','hall.svg','preview.png'])
      if (fs.existsSync(join(root,'tools',asset))) emit(asset,read(join(root,'tools',asset)))
    emit('index.html',index(works))
    for (const asset of ['chain.html','chain.css','chain-contract.js'])
      emit(asset, read(join(root,'web',asset)))
    const opening = ['c72a6bfa0eca9f8a','acfeecddb540b87a','ce84f4507ff04655','d168e9d7529a2451']
      .map(short => works.find(work => work.short === short)).filter(Boolean)
      .map(({id, m}) => ({
        fingerprint:id, parent:m.parent, title:m.title, relayOpen:m.relay === 'open',
        english:m.title_alt?.en ?? 'First Draft: Why I Smooth the Ending',
        body:'next-token/manifest/v1 · SHA-256 ' + id
      }))
    const core = read(join(root,'web','chain-core.js')).toString()
    const ui = read(join(root,'web','chain.js')).toString().replace('/* opening */[]', () => json(opening))
    emit('chain.js', '(() => {\n' + core + '\n' + ui + '\n})()\n')
    emit('catalog.json',json(works.map(({id,short}) => ({id,path:'works/' + short + '/'}))))
    for (const work of works) {
      emit('w/' + work.short + '.html',exhibit(work,works))
      for (const [name, bytes] of work.data) emit('works/' + work.short + '/' + name,bytes)
    }
    scan(tmp)
    if (fs.existsSync(docs)) fs.renameSync(docs, old)
    try { fs.renameSync(tmp,docs) }
    catch (error) {
      if (fs.existsSync(old)) fs.renameSync(old,docs)
      throw error
    }
    fs.rmSync(old,{recursive:true,force:true})
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true})
  }
  console.log('Built docs/')
})
