import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { Room } from '../lib/room.js'
import { createTable } from '../lib/server.js'
import { deal,ranks } from '../lib/game.js'
import { localChoice, providers, observation } from '../lib/agents.js'

function finish(r) {
  while (!r.game.result) {
    const seat=r.game.turn
    r.perform(seat,localChoice(r.context()).action,{source:'内置 AI',reason:'短评-'+seat})
  }
}
function fixture(t) {
  const r=new Room('甲',()=>{},5000)
  t.after(()=>r.cancel())
  r.join('原玩家',1)
  r.join('丙',2)
  r.command(0,{action:'start'})
  r.command(1,{action:'chat',round:1,text:'我真的没炸！'})
  finish(r)
  return r
}
function vote(r,i,ready=true,ballot=r.ballot) {
  r.command(i,{action:'continue',round:r.round,ready,ballot})
}

test('replacement inherits only the public conversation, with original names, including in the model prompt',async t=>{
  const r=fixture(t)
  const app=createTable()
  app.rooms.set(r.id,r)
  app.guest.listen(0,'127.0.0.1')
  await once(app.guest,'listening')
  t.after(()=>app.close())
  const post=async(secret,action,extra={})=>{
    const res=await fetch('http://127.0.0.1:'+app.guest.address().port+'/api',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({room:r.id,secret,action,round:1,...extra})
    })
    return res.json()
  }
  const {token:old,tag}=r.seats[1]
  assert.deepEqual((await post(old,'memory')).结算亮牌,r.game.hands.map(ranks))
  for(const i of [0,1])r.command(i,{action:'ask',round:1,question:'秘密-'+i})
  await delay(2)
  assert(r.view(1).talk.answer)
  assert.equal(r.view(2).talk,null)
  assert.throws(()=>r.command(1,{action:'ask',round:1,question:'再问一次'}))
  assert.doesNotMatch(JSON.stringify(r.records),/秘密/)
  const id=r.records[0].record.id
  assert.equal((await post(old,'record',{id})).id,id)
  assert.equal((await post(old,'memory')).赛后私聊.玩家,'秘密-1')
  const others=await post(r.seats[2].token,'memory',{seat:1})
  assert.equal(others.本座,2)
  assert.doesNotMatch(JSON.stringify(others),/秘密|短评-[01]/)
  vote(r,0)
  const previous=r.ballot
  r.command(1,{action:'rename',name:'临走改名'})
  assert((await post(old,'leave')).ok)
  const {secret:fresh}=await post(null,'join',{name:'补位的',seat:1})
  assert(fresh&&fresh!==old)
  assert.notEqual(r.seats[1].tag,tag)
  assert(!r.seats[0].ready)
  assert.throws(()=>vote(r,0,true,previous))
  assert((await post(old,'pastChat')).error)
  assert((await post(null,'pastChat')).error)
  const log=await post(fresh,'pastChat')
  assert.equal(log.messages[0].text,'我真的没炸！')
  assert.equal(log.messages[0].name,'原玩家')
  assert.equal(log.messages[0].tag,tag)
  assert(!JSON.stringify(log).includes(old))
  const state=await post(fresh,'state')
  assert.deepEqual(state.previousChats,[{round:1,count:1}])
  assert.equal(state.game,undefined)
  assert.equal(state.historyCount,0)
  assert(!state.canAsk)
  assert.doesNotMatch(JSON.stringify([state,log]),/秘密|短评-|hands|initial/)
  assert((await post(fresh,'ask',{question:'上一局？'})).error)
  assert((await post(fresh,'record',{id})).error)
  assert((await post(fresh,'memory')).error)
  assert.deepEqual(await post(fresh,'library'),[])
  for(const i of [0,1,2])vote(r,i)
  assert.equal(r.round,2)
  r.game=deal(1)
  r.changed()
  const newcomer=observation(r.context())
  assert.equal(newcomer.同桌记忆摘要,'')
  assert.deepEqual(newcomer.入座前公屏摘录,[[1,tag,'原玩家','我真的没炸！']])
  assert.doesNotMatch(JSON.stringify(newcomer),/秘密|短评-|结算亮牌/)
  finish(r)
  for(const i of [1,2,0])vote(r,i)
  r.game=deal(0)
  r.changed()
  const owner=observation(r.context())
  assert.equal(owner.同桌往局,undefined)
  assert.match(owner.同桌记忆摘要,/第2局.*第1局/s)
  assert.equal(owner.上一局结果.局号,2)
  assert.doesNotMatch(JSON.stringify(owner),/秘密-|短评-|结算亮牌/)
  assert.deepEqual(owner.入座前公屏摘录,[])
  assert.deepEqual(owner.公屏,[])
  assert((await post(fresh,'record',{id})).error)
  assert((await post(fresh,'memory')).error)
  assert.equal((await post(fresh,'library')).length,1)
  r.dissolve()
  assert.equal(r.publicChats.length,0)
  assert.throws(()=>r.auth(fresh,false))
})

test('consent belongs to humans, can be withdrawn and expires on a change to the table',t=>{
  const r=fixture(t)
  assert.throws(()=>r.command(0,{action:'start'}))
  const old=r.ballot
  vote(r,0)
  r.command(0,{action:'pace',pace:33})
  assert(!r.seats[0].ready)
  assert.throws(()=>vote(r,1,true,old))
  r.command(1,{action:'mode',mode:'local'})
  r.command(0,{action:'vacate',seat:2})
  vote(r,0)
  assert.equal(r.round,1)
  vote(r,0,false)
  vote(r,1)
  assert.equal(r.round,1)
  vote(r,0)
  assert.equal(r.round,2)
  assert.equal(r.seats[2].driver.mode,'local')
  assert.equal(r.seats[2].history.length,0)
  assert.equal(r.clock.ends-r.clock.started,33000)
  assert.throws(()=>vote(r,0))
})

test('a failed private reply is retryable and only the owner summarizes the answer before the new deal',async t=>{
  const inputs=[]
  const mock=createServer(async(req,res)=>{
    let body=''
    for await(const chunk of req)body+=chunk
    const task=JSON.parse(body).messages[0].content
    inputs.push(JSON.parse(task.split('\n').at(-1)))
    const data=[{}, {answer:'下把我记住了。'}, {summary:'第一局教训：不要轻信示弱。'}, {choice:0,reason:'根据上把调整',say:'走着瞧！'}][inputs.length-1]
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(data)}}]}))
  })
  mock.listen(0,'127.0.0.1')
  await once(mock,'listening')
  providers.continuity='http://127.0.0.1:'+mock.address().port
  t.after(()=>{mock.close();delete providers.continuity})
  const r=fixture(t)
  r.command(1,{action:'mode',mode:'api',provider:'continuity',key:'test-key',model:'model'})
  const ask=()=>r.command(1,{action:'ask',round:1,question:'上把他骗我，下把小心。'})
  const until=async fn=>{
    for(let i=0;i<200&&!fn();i++)await delay(10)
    assert(fn())
  }
  ask()
  assert.throws(()=>vote(r,1))
  await until(()=>r.view(1).talk.status==='failed')
  ask()
  await until(()=>r.view(1).talk.status==='answered')
  assert.throws(ask)
  assert.equal(inputs[1].刚结束的一局.公屏[0][3],'我真的没炸！')
  assert.deepEqual(inputs[1].刚结束的一局.结算亮牌,r.game.hands.map(ranks))
  await until(()=>r.view(1).memoryDraft?.下局摘要==='第一局教训：不要轻信示弱。')
  assert.equal(r.round,1)
  assert.equal(r.clock,null)
  for(const i of [0,1,2])vote(r,i)
  assert.equal(r.round,2)
  r.game=deal(1)
  r.changed()
  await until(()=>r.game.events.length)
  assert.equal(inputs[2].刚结束的一局.赛后私聊.玩家,inputs[1].主人提问)
  assert.equal(inputs[2].刚结束的一局.赛后私聊.回复,'下把我记住了。')
  assert.deepEqual(inputs[2].刚结束的一局.结算亮牌,inputs[1].刚结束的一局.结算亮牌)
  assert.equal(inputs[3].同桌记忆摘要,'第一局教训：不要轻信示弱。')
  assert.doesNotMatch(JSON.stringify(inputs[3]),/结算亮牌|上把他骗我|下把我记住了|我真的没炸/)
  assert.doesNotMatch(JSON.stringify(inputs),/短评-[02]|test-key/)
  assert.doesNotMatch(JSON.stringify([r.view(0),r.view(2),r.records]),/上把他骗我|下把我记住了|不要轻信示弱/)
  assert.equal(r.view(2).game.chat[0].text,'走着瞧！')
})
