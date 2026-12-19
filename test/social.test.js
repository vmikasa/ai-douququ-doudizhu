import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { createTable } from '../lib/server.js'
import { Room } from '../lib/room.js'
import { deal } from '../lib/game.js'
import { observation,providers,localChoice,choose } from '../lib/agents.js'

function fixture(t){
  const table=new Room('甲',()=>{},20)
  table.join('乙',1);table.join('丙',2)
  t.after(()=>table.cancel())
  return table
}
test('all players use the same editable clock, chat and changing drivers cannot rewind it',async t=>{
  const room=fixture(t)
  assert.equal(room.pace,60)
  assert.throws(()=>room.command(2,{action:'pace',pace:9}))
  for(const pace of [0,-100,null,1.1,3601])assert.throws(()=>room.command(0,{action:'pace',pace}))
  room.command(0,{action:'pace',pace:1})
  room.command(0,{action:'start'})
  const g=room.game,first=g.turn
  const clock=room.clock
  assert.equal(clock.ends-clock.started,1000)
  assert.throws(()=>room.command(0,{action:'pace',pace:7}))
  room.command(first,{action:'mode',mode:'local'})
  room.command(first,{action:'mode',mode:'manual'})
  room.command(2,{action:'chat',round:1,text:'王炸在我这。'})
  assert.equal(room.clock,clock)
  await delay(1250)
  assert.equal(g.events.length,1)
  assert.equal(g.events[0].timedOut,true)
  assert(g.events[0].ms>=1000)
  assert.equal(room.seats[first].driver.mode,'manual')
  assert.equal(room.clock.ends-room.clock.started,1000)
  assert.equal(room.expire(clock),false)
  assert.throws(()=>room.command(first,{action:'move',step:0,round:1,bid:3}))
})
test('private notes persist for owner while speech, time and counts reach all seats',async t=>{
  const r=fixture(t)
  r.command(0,{action:'pace',pace:47})
  r.game=deal(0)
  r.round=1
  r.changed()
  r.clock.started-=4050
  r.perform(0,{bid:3},{source:'API',reason:'私有甲',say:'我没有对子。'})
  r.command(1,{action:'chat',round:1,text:'那我信了。'})
  const a=observation(r.context())
  assert.equal(a.每手限时秒,47)
  assert.match(a.本桌规则.join(''),/47秒/)
  assert(a.本手剩余毫秒<=47000 && a.本手剩余毫秒>45000)
  assert.deepEqual(a.各家剩余,[20,17,17])
  assert.equal(a.本座位以往的私密短评_步骤和内容[0][1],'私有甲')
  assert.equal(a.公屏.length,2)
  assert(a.各家上次行动毫秒[0]>=4050)
  r.perform(0,{cards:[r.game.hands[0][0]]},{source:'API',reason:'故意示弱',say:'这把没法打。'})
  const b=observation(r.context())
  assert.deepEqual(b.各家剩余,[19,17,17])
  assert(!JSON.stringify(b).includes('私有甲'))
  assert(!JSON.stringify(b).includes('故意示弱'))
  assert.equal(b.公屏.at(-1).at(-1),'这把没法打。')
  assert.equal(b.公开记录.length,2)
  r.perform(1,{cards:[]},{source:'API',reason:'私有乙'})
  r.perform(2,{cards:[]},{source:'真人'})
  const restored=JSON.stringify(observation(r.context()))
  assert(restored.includes('私有甲')&&restored.includes('故意示弱')&&!restored.includes('私有乙'))
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'内置 AI'})
  const saved=r.records[0].record
  assert.equal(saved.chat.length,3)
  assert.equal(saved.events[1].say,'这把没法打。')
  assert.equal(saved.events[2].reason,'私有乙')
  for(const seat of [0,1,2])r.command(seat,{action:'continue',round:r.round,ballot:r.ballot,ready:true})
  assert.equal(r.game.chat.length,0)
  assert.equal(r.context().previous.length,1)
  assert.deepEqual(r.context().notes,[])
  assert.equal(JSON.stringify(observation(r.context())).includes('私有甲'),r.game.turn===0)
})
test('provider-supplied optional field is accessible on demand only by its owner, never replayed',async t=>{
  const mock=createServer(async(req,res)=>{
    let body=''
    for await(const x of req)body+=x
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({choice:0,reason:'短评',say:'快出吧！'}),reasoning_content:'private-provider-fixture'}}]}))
  })
  mock.listen(0,'127.0.0.1');await once(mock,'listening')
  providers.fixture='http://127.0.0.1:'+mock.address().port
  const app=createTable({delay:10})
  t.after(()=>{app.close();mock.close();delete providers.fixture})
  app.guest.listen(0,'127.0.0.1');await once(app.guest,'listening')
  const r=fixture(t)
  app.rooms.set(r.id,r)
  r.game=deal(1)
  r.round=1
  const cfg={mode:'api',provider:'fixture',model:'mock',key:'test-key'}
  const reply=await choose(cfg,r.context())
  assert.equal(reply.trace,undefined)
  r.command(1,{...cfg,action:'mode',showTrace:true})
  for(let i=0;i<100&&!r.game.events.length;i++)await delay(10)
  const request=async i=>{
    const res=await fetch('http://127.0.0.1:'+app.guest.address().port+'/api',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({room:r.id,secret:r.seats[i].token,action:'trace',step:1,round:r.round})})
    return res.json()
  }
  assert.equal((await request(1)).text,'private-provider-fixture')
  assert((await request(2)).error)
  assert.deepEqual(r.view(1).game.traceSteps,[1])
  assert.deepEqual(r.view(2).game.traceSteps,[])
  assert(!JSON.stringify(r.view(1)).includes('private-provider-fixture'))
  assert(!JSON.stringify(r.view(2)).includes('短评'))
  assert.equal(r.view(2).game.chat[0].text,'快出吧！')
  r.command(1,{action:'mode',mode:'manual'})
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'内置 AI'})
  assert(!JSON.stringify(r.records).includes('private-provider-fixture'))
  assert((await request(2)).error)
  for(const seat of [0,1,2])r.command(seat,{action:'continue',round:r.round,ballot:r.ballot,ready:true})
  assert((await request(1)).error)
})
test('late model response is ignored after the server deadline',async t=>{
  const mock=createServer(async(req,res)=>{
    await delay(1600)
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({choice:0,reason:'too late',say:'late'})}}]}))
  })
  mock.listen(0,'127.0.0.1');await once(mock,'listening')
  providers.lag='http://127.0.0.1:'+mock.address().port
  t.after(()=>{mock.close();delete providers.lag})
  const r=fixture(t)
  r.command(0,{action:'pace',pace:1})
  r.game=deal(1)
  r.command(1,{action:'mode',mode:'api',provider:'lag',model:'mock',key:'test-key'})
  await delay(1750)
  assert.equal(r.game.events.length,1)
  assert.equal(r.game.events[0].timedOut,true)
  assert.equal(r.game.chat.length,0)
  assert.equal(r.seats[1].driver.mode,'api')
})
