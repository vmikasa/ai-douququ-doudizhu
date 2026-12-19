import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { Room } from '../lib/room.js'
import { deal } from '../lib/game.js'
import { observation, providers, localChoice, choose } from '../lib/agents.js'

function fixture(t,turn=0) {
  const r=new Room('甲',()=>{},10000)
  t.after(()=>r.cancel())
  r.join('乙',1);r.join('丙',2)
  r.game=deal(turn);r.round=1;r.changed()
  return r
}
const move=(r,i,data)=>r.command(i,{action:'move',round:r.round,step:r.game.events.length,...data})
async function waitFor(f){
  for(let i=0;i<250;i++){if(f())return;await delay(10)}
  assert.fail('Advice did not arrive')
}

test('linked adviser cannot speak or act, and only the actual player move reaches the replay',t=>{
  const r=fixture(t)
  r.command(0,{action:'mode',mode:'link',assist:true})
  const ticket=r.seats[0].driver.ticket
  const see=()=>r.linked({action:'observe',ticket})
  const offer=(step,choice)=>r.linked({action:'pick',ticket,step,choice,reason:'手上大牌够多',say:'不要公开',waitMs:5000})
  const info=see()
  assert.match(info.任务,/自行.*记牌/)
  assert.equal(info.可额外停顿毫秒,0)
  assert.equal(info.已公开底牌,'')
  assert.deepEqual(info.各家剩余,[17,17,17])
  assert.deepEqual(Object.keys(info).filter(k=>!Object.keys(observation({...r.context(),assist:false})).includes(k)),['step','任务'])
  const clock=r.clock
  offer(0,0)
  assert.equal(r.game.events.length,0)
  assert.equal(r.clock,clock)
  assert.deepEqual(r.game.chat,[])
  assert.equal(r.view(0).game.advice.bid,0)
  assert.equal(see().waiting,true)
  assert.throws(()=>offer(0,1))
  assert.equal(r.view(1).game.advice,undefined)
  move(r,0,{bid:3})
  assert.equal(r.game.events[0].bid,3)
  assert.match(r.game.events[0].reason,/不叫，未采纳/)
  assert.equal(r.view(1).game.events[0].reason,undefined)
  assert.match(see().本座位以往的私密短评_步骤和内容[0][1],/未采纳/)
  // A hand with both jokers has a rocket at index 0. Playing it would
  // correctly request a private reminder instead of returning "waiting".
  offer(1,r.context().choices.findIndex(option=>option.cards.length===1))
  const a=r.view(0).game.advice
  assert(a.cards.length)
  move(r,0,{cards:a.cards})
  assert.equal(r.game.events[1].source,'真人')
  assert.match(r.game.events[1].reason,/已采纳/)
  assert(!JSON.stringify(r.view(1)).includes('手上大牌够多'))
  assert.equal(r.view(0).game.advice,undefined)
  r.command(2,{action:'chat',round:1,text:'大王在我这呢'})
  assert(!r.reaction)
  assert.equal(see().waiting,true)
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'真人'})
  assert.match(r.view(1).game.events[1].reason,/已采纳/)
  assert.equal(r.records[0].record.events[0].bid,3)
  assert.match(r.records[0].record.events[1].reason,/手上大牌够多/)
  assert(!JSON.stringify(r.records[0]).includes('不要公开'))
})

test('playing a rocket prompts a private reminder, not a public response',t=>{
  const r=fixture(t)
  r.command(0,{action:'mode',mode:'link',assist:true})
  const ticket=r.seats[0].driver.ticket
  move(r,0,{bid:3})
  r.game.hands[0]=['BJ','LJ','S3','S4','S5']
  move(r,0,{cards:['BJ','LJ']})
  const tip=r.linked({action:'observe',ticket})
  assert(tip.consultation)
  assert(!r.reaction)
  r.linked({action:'consultReply',ticket,consultation:tip.consultation,answer:'现在手里只剩小牌。'})
  assert.equal(r.linked({action:'observe',ticket}).waiting,true)
  assert.deepEqual(r.game.chat,[])
  assert.equal(r.view(1).counsel,undefined)
  assert.equal(r.view(0).counsel.lines.at(-1).text,'现在手里只剩小牌。')
})

test('the built-in adviser uses its own reading of public plays, starting over on a redeal',async()=>{
  const d={phase:'play',seat:0,landlord:0,hand:['S2','H3'],counts:[2,3,5],
    target:{seat:1},choices:[{cards:['S2'],move:{type:'single',mainValue:15,size:1}},{cards:[]}],
    history:[[4,null,'无人叫分，重新发牌','大王 小王']]}
  const advise=async()=>choose({mode:'local',assist:true},d)
  assert.doesNotMatch((await advise()).reason,/两张王都已经出过/)
  d.history.push([5,0,'叫 3 分',''],[6,0,'王炸','大王 小王'],[7,1,'不出',''],[8,2,'不出',''],[9,0,'单张','K'],[10,1,'单张','A'],[11,2,'不出',''])
  assert.match((await advise()).reason,/两张王都已经出过/)
})

test('local advice is optional, pass is manual, switching and timing out discard pending advice',async t=>{
  const r=fixture(t)
  const mode={action:'mode',mode:'local',assist:true}
  r.command(1,mode)
  move(r,0,{bid:3})
  r.game.hands[0]=['BJ','S3']
  r.game.hands[1]=['H6','H7']
  move(r,0,{cards:['BJ']})
  await waitFor(()=>r.view(1).game.advice)
  assert.deepEqual(r.view(1).game.advice.cards,[])
  const clock=r.clock
  r.command(1,{action:'mode',mode:'manual'})
  assert.equal(r.clock,clock)
  assert.equal(r.view(1).game.advice,undefined)
  r.command(1,mode)
  await waitFor(()=>r.view(1).game.advice)
  move(r,1,{cards:[]})
  assert.match(r.game.events.at(-1).reason,/建议不出，已采纳/)
  r.command(2,mode)
  await waitFor(()=>r.view(2).game.advice)
  r.clock.ends=Date.now()-5
  assert(r.expire())
  assert.equal(r.game.events.length,4)
  assert(r.game.events.at(-1).timedOut)
  assert.doesNotMatch(r.game.events.at(-1).reason,/采纳/)
  assert.equal(r.seats[2].driver.assist,true)
  const lobby=new Room('甲',()=>{})
  assert.throws(()=>lobby.command(0,{...mode,seat:1}))
  assert.throws(()=>lobby.command(0,{...mode,mode:'manual'}))
})

test('API advice is once per turn, private, cancellable and stays advisory on provider failure',async t=>{
  const calls=[],r=fixture(t)
  const server=createServer(async(req,res)=>{
    let raw=''
    for await(const part of req)raw+=part
    calls.push(JSON.parse(raw).messages[0].content)
    const seq=calls.length
    if(seq===2)await delay(150)
    if(seq===3){res.writeHead(503);res.end();return}
    const answer={choice:0,reason:seq===1?'建议甲':'过时回复',say:'不应发言',waitMs:9000}
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(answer),reasoning_content:'private-field'}}]}))
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  providers.Mock='http://127.0.0.1:'+server.address().port
  t.after(()=>{delete providers.Mock;server.close();server.closeAllConnections()})
  const mode={action:'mode',mode:'api',assist:true,provider:'Mock',key:'fake-key',model:'test',showTrace:true}
  r.command(0,mode)
  await waitFor(()=>r.view(0).game.advice)
  assert.match(calls[0],/自行记牌/)
  assert(!calls[0].includes('fake-key'))
  assert.equal(r.view(0).game.advice.reason,'建议甲')
  assert(!JSON.stringify(r.view(1)).includes('建议甲'))
  r.command(1,{action:'chat',round:1,text:'你好'})
  r.changed();r.changed()
  await delay(20)
  assert.equal(r.game.events.length,0)
  assert.equal(calls.length,1)
  move(r,0,{bid:3})
  assert.deepEqual(r.view(0).game.traceSteps,[1])
  assert.deepEqual(r.view(1).game.traceSteps,[])
  assert.equal(r.game.chat.length,1)
  await waitFor(()=>calls.length===2)
  assert.match(calls[1],/建议甲/)
  assert(!calls[1].includes('private-field'))
  const pending=r.job
  move(r,0,{cards:[r.game.hands[0][0]]})
  assert(pending.ctrl.signal.aborted)
  await delay(180)
  assert.equal(r.game.events.length,2)
  assert(!JSON.stringify(r.game).includes('过时回复'))
  move(r,1,{cards:[]});move(r,2,{cards:[]})
  await waitFor(()=>r.view(0).game.advice)
  assert.match(r.view(0).game.advice.reason,/内置 AI 军师/)
  assert.equal(r.game.events.length,4)
  assert.equal(r.seats[0].driver.mode,'local')
  assert.equal(r.seats[0].driver.assist,true)
  assert.equal(calls.length,3)
})
