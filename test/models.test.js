import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createCatalog,modelArgs } from '../lib/cli-models.js'
import { createTable } from '../lib/server.js'
import { config } from '../lib/agents.js'

const samples={
  codex:JSON.stringify({models:[
    {slug:'test-one',visibility:'list',display_name:'Test One',default_reasoning_level:'low',
      supported_reasoning_levels:[{effort:'low'},{effort:'high'}],instructions:'Never send this field'},
    {slug:'hidden',visibility:'hide'}]}),
  agy:'Fetching available models...\r\ntest-a-high\tTest A (High)\r\ntest-a-low\tTest A (Low)\r\ntest-b\tTest B (Orchestrator)\n'
}
test('CLI choices come from visible models and explicit effort variants only',async()=>{
  let n=0
  const catalog=createCatalog(async m=>{n++;return samples[m]})
  const [codex,agy]=await Promise.all([catalog.list('codex'),catalog.list('agy'),catalog.list('agy')])
  assert.equal(n,2)
  await catalog.list('codex',true)
  assert.equal(n,3)
  assert.deepEqual(codex,[{id:'test-one',name:'Test One',levels:['low','high'],preset:'low'}])
  assert.deepEqual(agy[0].levels,['low','high'])
  assert.equal(agy.length,2)
  assert.throws(()=>catalog.select({mode:'codex',model:'hidden'}))
  assert.throws(()=>catalog.select({mode:'agy',model:'test-a',effort:'medium'}))
  assert.throws(()=>catalog.select({mode:'agy',model:'test-b',effort:'high'}))
  assert.throws(()=>catalog.select({mode:'codex',model:'--help'}))
  assert.throws(()=>catalog.select({mode:'codex',effort:'high'}))
  assert.throws(()=>config({mode:'agy',model:'test-a',effort:'low'},false,{},catalog))
  assert.deepEqual(modelArgs(catalog.select({mode:'agy',model:'test-b'})),['--model','test-b'])
  assert.deepEqual(modelArgs(catalog.select({mode:'agy',model:'test-a',effort:'low'})),['--model','test-a-low','--effort','low'])
  assert.deepEqual(modelArgs(catalog.select({mode:'codex',model:'test-one',effort:'high'})),['--model','test-one','-c','model_reasoning_effort="high"'])
  assert.deepEqual(modelArgs(catalog.select({mode:'codex'})),[])
})
test('only host may query local model inventory or attach CLI to their own seat and empty seats',async t=>{
  const table=createTable({catalog:createCatalog(async m=>samples[m])})
  t.after(()=>table.close())
  for(const s of [table.house,table.guest]){
    s.listen(0,'127.0.0.1')
    await once(s,'listening')
  }
  const post=async(s,b)=>(await fetch('http://127.0.0.1:'+s.address().port+'/api',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(b)})).json()
  const host=await post(table.house,{action:'new'})
  const guest=await post(table.guest,{room:host.room,name:'乙',action:'join',seat:1})
  const ask={action:'models',mode:'codex'}
  assert((await post(table.guest,{...guest,...ask})).error)
  assert((await post(table.house,{...guest,...ask})).error)
  assert((await post(table.guest,{...host,...ask})).error)
  assert((await post(table.house,{...host,...ask,mode:'bad'})).error)
  assert.equal((await post(table.house,{...host,...ask})).length,1)
  const set={mode:'codex',action:'mode',model:'test-one',effort:'low'}
  assert((await post(table.guest,{...guest,...set})).error)
  assert((await post(table.house,{...host,...set,seat:1})).error)
  const state=await post(table.house,{...host,...set,seat:2})
  assert.equal(state.seats[2].effort,'low')
  assert.equal(state.seats[2].model,'test-one')
  assert.equal((await post(table.guest,{...guest,action:'state'})).seats[2].model,undefined)
  assert((await post(table.house,{...host,...set,seat:2,effort:'max'})).error)
  assert.equal((await post(table.house,{...host,action:'state'})).seats[2].effort,'low')
})
