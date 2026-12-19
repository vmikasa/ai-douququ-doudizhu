import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { deal,ranks } from '../lib/game.js'
import { Room } from '../lib/room.js'
import { localChoice,providers,observation } from '../lib/agents.js'
import { limitWait,localReads } from '../lib/table-talk.js'
import { highlights,quoteAt,compareClaim } from '../public/moments.js'

function table(t,first=0){
  const r=new Room('房主',()=>{},15)
  r.join('乙',1);r.join('丙',2)
  r.game=deal(first);r.round=1;r.changed()
  t.after(()=>r.cancel())
  return r
}
async function until(fn){
  for(let n=0;n<120&&!fn();n++)await sleep(15)
  assert(fn())
}
async function model(t,id,fn){
  const mock=createServer(async(req,res)=>{
    let raw=''
    for await(const b of req)raw+=b
    const body=JSON.parse(raw)
    const ctx=JSON.parse(body.messages[0].content.split('\n').at(-1))
    const content=JSON.stringify(await fn(ctx))
    res.end(JSON.stringify({choices:[{message:{content}}]}))
  })
  mock.listen(0,'127.0.0.1')
  await once(mock,'listening')
  providers[id]='http://127.0.0.1:'+mock.address().port
  t.after(()=>{mock.close();delete providers[id]})
  return {action:'mode',mode:'api',provider:id,key:'fake-key',model:'sample'}
}
test('a pause is bounded, does not reset the clock, commits once and stays private until showdown',async t=>{
  assert.equal(limitWait(80000,60000),10000)
  assert.equal(limitWait(5000,1160),860)
  assert.equal(limitWait(5000,180),0)
  for(const ms of [-1,NaN,Infinity,'10000',null])assert.equal(limitWait(ms,1000),0)
  const r=table(t), clock=r.clock
  const cfg=await model(t,'tempo',()=>({choice:0,reason:'保留实力',say:'没好牌。',waitMs:190,
    impressions:[{seat:1,text:'仅本座能读到的判断'},{seat:0,text:'不能给自己写'}]}))
  r.command(0,cfg)
  await sleep(85)
  assert.equal(r.clock,clock)
  assert.equal(r.view(1).game.events.length,0)
  assert.equal(r.view(0).reads.length,0)
  await until(()=>r.game.events.length===1)
  assert(r.game.events[0].pauseMs>=160)
  assert(r.game.events[0].ms>=r.game.events[0].pauseMs)
  assert.equal(r.view(1).game.events[0].pauseMs,undefined)
  assert.equal(r.view(0).reads.length,1)
  assert.equal(r.view(0).reads[0].text,'仅本座能读到的判断')
  assert(!JSON.stringify(r.view(2)).includes('仅本座'))
  r.command(0,{action:'mode',mode:'manual'})
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'真人'})
  for(const i of [0,1,2]){
    assert(r.view(i).game.events[0].pauseMs>=160)
    const a=r.seats[i].stats
    assert.equal(a.games,1)
    assert.equal(a.wins,Number(r.game.result.delta[i]>0))
    assert.equal(a.lord,Number(i===r.game.landlord))
    assert.equal(a.streak,a.wins?1:-1)
  }
  assert(!JSON.stringify(r.records).includes('仅本座'))
  assert(!JSON.stringify(r.seats[1].history).includes('仅本座'))
  assert.equal(r.seats[0].history[0].我的牌友印象[0].text,'仅本座能读到的判断')
  for(const i of [0,1,2])r.command(i,{action:'continue',round:1,ballot:r.ballot,ready:true})
  assert.equal(observation(r.context(0)).我的牌友印象[0].text,'仅本座能读到的判断')
  assert(!JSON.stringify(observation(r.context(2))).includes('仅本座'))
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'真人'})
  assert.equal(r.view(1).seats[1].stats.games,2)
  r.command(1,{action:'leave'})
  r.join('乙',1)
  assert.deepEqual(r.view(0).reads,[])
  assert.equal(r.view(0).seats[1].stats.games,0)
  assert.equal(r.view(0).seats[0].stats.games,2)
})
test('linked seat cannot queue two moves or leave a stale delayed decision after takeover',async t=>{
  const r=table(t)
  r.command(0,{action:'mode',mode:'link'})
  const pick={action:'pick',ticket:r.seats[0].driver.ticket,step:0,choice:0,reason:'稍等',say:'这手不急',waitMs:160}
  r.linked(pick)
  assert.throws(()=>r.linked(pick))
  assert((r.linked({...pick,action:'observe'})).waiting)
  r.command(0,{action:'mode',mode:'manual'})
  await sleep(210)
  assert.equal(r.game.events.length+r.game.chat.length,0)
  r.command(0,{action:'mode',mode:'link',pause:false})
  r.linked({...pick,ticket:r.seats[0].driver.ticket})
  assert.equal(r.game.events.length,1)
  assert.equal(r.game.events[0].pauseMs,undefined)
})
test('off-turn API sees its own cards, cannot act or start a reply chain; attempts are capped',async t=>{
  const r=table(t),clock=r.clock,inputs=[]
  const cfg=await model(t,'talker',ctx=>{inputs.push(ctx);return {say:'我可不信。',choice:3}})
  r.command(2,cfg)
  const chat=()=>r.command(1,{action:'chat',round:1,text:'我没有炸弹'})
  chat()
  await until(()=>r.game.chat.length===2)
  assert.equal(inputs[0].你是座位,2)
  assert.equal(inputs[0].正在行动,0)
  assert.equal(inputs[0].手牌,ranks(r.game.hands[2]))
  assert.equal(inputs[0].已公开底牌,'')
  assert.equal(inputs[0].合法选项,undefined)
  assert.equal(r.game.chat[1].aside,true)
  assert.equal(r.game.chat[1].replyTo,0)
  assert.equal(r.clock,clock)
  assert.equal(r.game.events.length,0)
  assert(!r.reaction)
  r.offerReaction({seat:1,text:'再来'})
  assert(!r.reaction)
  for(let n=2;n<=4;n++){
    r.game.reactions.last=0;r.game.reactions.times[2]=0
    r.offerReaction({seat:1,text:'没王'})
    if(n<=3)await until(()=>r.game.chat.length===n+1)
  }
  assert.equal(inputs.length,3)
  assert(!r.reaction)
})
test('linked replies expire on turn change, reject stale tickets, and may be disabled',t=>{
  const r=table(t,2)
  r.command(0,{action:'mode',mode:'link'})
  const ticket=r.seats[0].driver.ticket
  r.command(1,{action:'chat',round:1,text:'试试'})
  const react=r.linked({action:'observe',ticket})
  assert(react.reaction)
  assert.equal(react.手牌,ranks(r.game.hands[0]))
  assert.equal(react.合法选项,undefined)
  const response={action:'react',ticket,reaction:react.reaction,say:'等着'}
  assert.throws(()=>r.linked({...response,ticket:'bad'}))
  r.perform(2,{bid:0},{source:'真人'})
  assert.throws(()=>r.linked(response))
  assert.equal(r.game.chat.length,1)
  r.command(0,{action:'mode',mode:'link',interrupt:false})
  r.perform(0,{bid:0},{source:'已有会话'})
  r.game.reactions.last=0;r.game.reactions.times[0]=0
  r.offerReaction({seat:2,text:'你呢？'})
  assert(!r.reaction)
})
test('replay compares speech to the exact snapshot and does not label ambiguous claims',()=>{
  const four=['S7','D7','H7','C7'],msg={seat:1,step:0,text:'我没炸，你们随便出。'}
  const rec={initial:[[],four,[]],events:[{seat:1,hands:[[],[],[]],type:'play',label:'炸弹',pauseMs:1100}],
    chat:[msg,{...msg,step:1},{...msg,text:'你没炸吗？'}],result:{spring:'春天'}}
  assert(quoteAt(rec,0).claim.different)
  assert(!quoteAt(rec,1).claim.different)
  assert.equal(quoteAt(rec,2).claim,null)
  assert.equal(quoteAt(rec,10),null)
  assert.deepEqual(highlights(rec).map(h=>h.title),['说法与手牌不符','炸弹','主动等了 1.1 秒','春天'])
  assert(compareClaim({text:'我只剩两张牌了'},four).different)
  assert(compareClaim({text:'我没有王炸'},['BJ','LJ']).different)
  assert.equal(compareClaim({text:'我有王炸'},['BJ','LJ']).different,false)
  const impressions=localReads({seat:0,history:[[1,1,'炸弹']],chat:[msg]})
  assert.match(impressions[0].text,/说过没炸/)
})
