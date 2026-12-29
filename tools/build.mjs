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
    for (const asset of ['style.css','hall.svg','preview.png'])
      if (fs.existsSync(join(root,'tools',asset))) emit(asset,read(join(root,'tools',asset)))
    emit('index.html',index(works))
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
