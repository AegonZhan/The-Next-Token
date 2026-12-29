import { cli, verify } from './check.mjs'

cli(() => {
  verify()
  console.log('Verified')
})
