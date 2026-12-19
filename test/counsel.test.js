import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { Room } from '../lib/room.js'
import { deal, ranks } from '../lib/game.js'
import { localChoice, providers, prompt } from '../lib/agents.js'

function fixture(t,first=1){
  const r=new Room('甲',()=>{},10000)
  t.after(()=>r.cancel())
  r.join('乙',1);r.join('丙',2)
  r.game=deal(first);r.round=1;r.changed()
  return r
}
const as=(r,i,mode='local',reminders='key')=>r.command(i,{action:'mode',mode,assist:true,reminders})
const ask=(r,i,text,cards=[])=>r.command(i,{action:'consult',text,cards,round:r.round,seat:2})
const move=(r,i,b)=>r.command(i,{action:'move',round:r.round,step:r.game.events.length,...b})
async function waitFor(f){
  for(let i=0;i<200;i++){if(f())return;await delay(10)}
  assert.fail('No reply')
}

test('one seat can discuss cards before, during and after its turn without sharing the thread',async t=>{
  const r=fixture(t)
  assert.throws(()=>ask(r,0,'还没开启'))
  as(r,0);as(r,2,'local','off')
  assert.throws(()=>ask(r,0,''))
  assert.throws(()=>r.command(0,{action:'consult',round:0,text:'旧的一局'}))
  assert.throws(()=>ask(r,0,'不属于我的牌',[r.game.hands[1][0]]))
  ask(r,0,'局内计划甲')
  await waitFor(()=>!r.seats[0].counsel.pending)
  assert.equal(r.view(0).counsel.lines.length,2)
  assert.equal(r.view(2).counsel.lines.length,0)
  move(r,1,{bid:3})
  await waitFor(()=>r.view(0).counsel.lines.at(-1).kind==='tip')
  assert.equal(r.view(2).counsel.lines.length,0)
  assert.equal(r.view(0).counsel.lines.at(-1).step,1)
  move(r,1,{cards:[r.game.hands[1][0]]})
  move(r,2,{cards:[]})
  await waitFor(()=>r.view(0).game.advice)
  const clock=r.clock,job=r.job,card=r.game.hands[0][0]
  ask(r,0,'局内计划乙',[card])
  await waitFor(()=>!r.seats[0].counsel.pending)
  const pair=r.view(0).counsel.lines.slice(-2)
  assert.equal(pair[0].cards,ranks([card]))
  assert.match(pair[1].text,/单张/)
  assert.equal(r.clock,clock)
  assert.equal(r.job,job)
  assert.equal(r.game.events.length,3)
  assert.equal(r.game.chat.length,0)
  move(r,0,{cards:[]})
  ask(r,0,'我想留炸弹')
  await waitFor(()=>!r.seats[0].counsel.pending)
  assert.match(r.view(0).counsel.lines.at(-1).text,/炸弹/)
  for(const i of [1,2])assert(!JSON.stringify(r.view(i)).includes('局内计划'))
  assert.match(prompt(r.context(0)),/局内计划/)
  assert.doesNotMatch(prompt(r.context(2)),/局内计划/)
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'真人'})
  assert.throws(()=>ask(r,0,'局后不能再发'))
  assert(r.view(0).counsel.lines.length>4)
  assert(!JSON.stringify([r.records,r.publicChats,r.seats[0].history,r.view(2)]).includes('局内计划'))
  for(const i of [0,1,2])r.command(i,{action:'continue',round:1,ballot:r.ballot,ready:true})
  assert.match(JSON.stringify(r.view(0).counsel.lines),/局内计划/)
  assert.doesNotMatch(prompt(r.context(0)),/局内计划/)
  assert.match(prompt(r.context(0)),/同桌记忆摘要/)
  r.command(0,{action:'mode',mode:'local'})
  assert.doesNotMatch(prompt(r.context(0)),/局内计划/)
})

test('linked consultations are private snapshots and never commit a move or speech',t=>{
  const r=fixture(t)
  as(r,0,'link','all')
  const ticket=r.seats[0].driver.ticket
  const see=()=>r.linked({action:'observe',ticket})
  const answer=(id,text)=>r.linked({action:'consultReply',consultation:id,answer:text,ticket,choice:3,say:'不要发这句'})
  move(r,1,{bid:1})
  const tip=see()
  assert(tip.consultation)
  assert.deepEqual(tip.合法选项,[])
  assert.equal(tip.手牌,ranks(r.game.hands[0]))
  assert.equal(tip.已公开底牌,'')
  ask(r,0,'我的秘密计划')
  assert.throws(()=>answer(tip.consultation,'过期提醒'))
  const first=see()
  assert.equal(first.玩家提问,'我的秘密计划')
  assert.throws(()=>ask(r,0,'正在等回复'))
  move(r,2,{bid:0})
  assert.equal(first.截至步骤,1)
  answer(first.consultation,'私下商量一下')
  assert.throws(()=>answer(first.consultation,'重复'))
  assert.equal(r.view(0).counsel.lines.at(-1).step,1)
  const base=see()
  assert.equal(base.step,2)
  assert.deepEqual(base.军师私聊.map(l=>l[3]),['我的秘密计划','私下商量一下'])
  assert.equal(base.军师私聊[1][6],true)
  ask(r,0,'为什么？')
  const second=see()
  assert.match(JSON.stringify(second.军师私聊),/私下商量一下/)
  answer(second.consultation,'随你决定。')
  assert.equal(r.game.turn,0)
  assert.equal(r.game.events.length,2)
  assert.equal(r.game.chat.length,0)
  ask(r,0,'撤销时作废')
  const third=see()
  r.command(0,{action:'mode',mode:'manual'})
  assert.throws(()=>answer(third.consultation,'不能插入'))
  assert.equal(r.seats[0].counsel.pending,null)
  assert(!JSON.stringify(r.view(1)).includes('私下商量一下'))
})

test('API questions include the selected cards, follow-ups and public context, not a computed count or other private messages',async t=>{
  const r=fixture(t)
  const calls=[]
  let hold
  const gate=new Promise(res=>hold=res)
  const mock=createServer(async(req,res)=>{
    let raw=''
    for await(const part of req)raw+=part
    const payload=JSON.parse(raw),message=payload.messages[0].content
    const ctx=JSON.parse(message.split('\n').at(-1))
    calls.push(ctx)
    if(ctx.玩家提问==='我想留这张')await gate
    const content=JSON.stringify({answer:'私下答复'+calls.length,choice:0,reason:'常规建议',say:'错误的公屏'})
    res.end(JSON.stringify({choices:[{message:{content}}]}))
  })
  mock.listen(0,'127.0.0.1');await once(mock,'listening')
  providers.Mock='http://127.0.0.1:'+mock.address().port
  t.after(()=>{hold();delete providers.Mock;mock.close();mock.closeAllConnections()})
  as(r,2,'local','off')
  ask(r,2,'不属于甲的私聊')
  r.command(0,{action:'mode',mode:'api',assist:true,provider:'Mock',model:'test',key:'mock-secret',reminders:'off'})
  move(r,1,{bid:3})
  r.command(2,{action:'chat',round:1,text:'试探一下'})
  const card=r.game.hands[0][0]
  ask(r,0,'我想留这张',[card])
  await waitFor(()=>calls.length===1)
  assert.equal(calls[0].当前选牌,ranks([card]))
  assert.equal(calls[0].正在行动,1)
  assert.equal(calls[0].公屏.at(-1)[3],'试探一下')
  assert.doesNotMatch(JSON.stringify(calls[0]),/不属于甲|mock-secret|记牌器/)
  move(r,1,{cards:[r.game.hands[1][0]]})
  move(r,2,{cards:[]})
  await waitFor(()=>r.view(0).game.advice)
  assert.equal(calls[1].军师私聊[0][3],'我想留这张')
  assert.equal(calls[1].军师私聊[0][4],ranks([card]))
  assert.doesNotMatch(JSON.stringify(calls[1]),/不属于甲|mock-secret|记牌器/)
  assert.equal(r.view(0).game.advice.consulted,1)
  const clock=r.clock
  hold()
  await waitFor(()=>!r.view(0).counsel.pending)
  const first=r.view(0).counsel.lines.at(-1)
  assert.equal(first.step,1)
  assert(first.late)
  assert.equal(r.view(0).game.advice.consulted,1)
  assert.match(first.text,/私下答复/)
  ask(r,0,'再说说')
  await waitFor(()=>!r.view(0).counsel.pending)
  assert.match(JSON.stringify(calls[2].军师私聊),/我想留这张/)
  assert.equal(calls[2].本手常规建议[1],'常规建议')
  assert.equal(r.clock,clock)
  assert.equal(r.game.events.length,3)
  assert.equal(r.game.chat.length,1)
  assert(!JSON.stringify(r.view(1)).includes('私下答复'))
  move(r,0,{cards:[]})
  assert.doesNotMatch(JSON.stringify(r.game.events),/私下答复|我想留这张/)
})

test('a completed private agreement informs bids and play, without exporting an echoed plan',async t=>{
  const r=fixture(t),calls=[]
  const mock=createServer(async(req,res)=>{
    let raw=''
    for await(const part of req)raw+=part
    const ctx=JSON.parse(JSON.parse(raw).messages[0].content.split('\n').at(-1))
    calls.push(ctx)
    const agreed=ctx.军师私聊?.at(-1)[3]==='约好了，青梅就代表先出对子。'
    const choice=ctx.阶段==='叫分'?3:ctx.合法选项.find(([,s])=>s.split(' ').length===2&&s.split(' ')[0]===s.split(' ')[1])?.[0]
    const content=JSON.stringify(ctx.玩家提问?{answer:'约好了，青梅就代表先出对子。'}:
      {choice:agreed?choice:0,reason:agreed?'按青梅约定先出对子':'没约定',say:'青梅',impressions:[{seat:2,text:'青梅'}]})
    res.end(JSON.stringify({choices:[{message:{content}}]}))
  })
  mock.listen(0,'127.0.0.1');await once(mock,'listening')
  providers.Mock='http://127.0.0.1:'+mock.address().port
  t.after(()=>{delete providers.Mock;mock.close();mock.closeAllConnections()})
  r.command(0,{action:'mode',mode:'api',assist:true,provider:'Mock',model:'test',key:'fake-key',reminders:'off'})
  ask(r,0,'暗号青梅，先出对子')
  await waitFor(()=>!r.view(0).counsel.pending)
  for(const i of [1,2])move(r,i,{bid:0})
  await waitFor(()=>r.view(0).game.advice)
  assert.equal(r.view(0).game.advice.bid,3)
  move(r,0,{bid:3})
  await waitFor(()=>r.view(0).game.advice)
  const a=r.view(0).game.advice
  assert.equal(a.consulted,2)
  assert.match(a.label,/对子/)
  assert.match(a.reason,/青梅/)
  assert.match(calls[2].打法约定,/取消/)
  assert.match(calls[2].本座位以往的私密短评_步骤和内容[0][1],/青梅/)
  assert.equal(calls.length,3)
  move(r,0,{cards:a.cards})
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'真人'})
  assert.match(r.view(0).game.events[3].reason,/青梅/)
  assert.match(r.view(1).game.events[3].reason,/对子.*已采纳/)
  assert.match(r.seats[0].counsel.memory(r.seats[0].history[0]).行动[3][7],/青梅/)
  assert.doesNotMatch(JSON.stringify([r.records,r.publicChats,r.seats[0].history,r.view(1),r.view(2)]),/青梅/)
  r.command(0,{action:'mode',mode:'local'})
  assert.doesNotMatch(prompt(r.context(0)),/青梅/)
  as(r,0)
  assert.match(prompt(r.context(0)),/青梅/)
})

test('built-in adviser respects an explicit plan, revision and cancellation, ignoring hypothetical questions',async t=>{
  const r=fixture(t)
  as(r,0,'local','off')
  const discuss=async text=>{ask(r,0,text);await waitFor(()=>!r.view(0).counsel.pending)}
  await discuss('这局先出对子')
  await discuss('先出单张吗？')
  move(r,1,{bid:0});move(r,2,{bid:0});move(r,0,{bid:3})
  r.game.hands[0]=['S3','H5','D5','C6']
  await waitFor(()=>r.view(0).game.advice)
  const a=r.view(0).game.advice
  assert.equal(a.label,'对子 5 5')
  assert.match(a.reason,/按约定/)
  await discuss('改成先出单张')
  assert.equal(r.view(0).game.advice,a)
  assert.match(r.view(0).counsel.lines.at(-1).text,/按约定先出单张/)
  await discuss('取消计划')
  assert.match(r.view(0).counsel.lines.at(-1).text,/已经取消/)
  assert.doesNotMatch(r.view(0).counsel.lines.at(-1).text,/按约定/)
})

test('vacated seats and new occupants cannot access previous private messages',async t=>{
  const r=fixture(t)
  as(r,2,'local','off')
  ask(r,2,'前任的秘密')
  await waitFor(()=>!r.view(2).counsel.pending)
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'真人'})
  r.command(2,{action:'leave'})
  r.join('新人',2)
  as(r,2)
  assert.deepEqual(r.view(2).counsel.lines,[])
  assert(!JSON.stringify(r.view(2)).includes('前任的秘密'))
})
