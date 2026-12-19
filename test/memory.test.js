import assert from 'node:assert/strict'
import test from 'node:test'
import {Room} from '../lib/room.js'
import {deal} from '../lib/game.js'
import {localChoice,observation,asListener} from '../lib/agents.js'
import {cleanMemory} from '../lib/memory.js'

function fixture(t,assist=false){
  const r=new Room('甲',()=>{},60000)
  t.after(()=>r.cancel())
  r.join('乙',1);r.join('丙',2)
  r.command(0,{action:'mode',mode:'link',assist,reminders:'off'})
  r.command(0,{action:'start'})
  const invoke=data=>r.linked({...data,ticket:r.seats[0].driver.ticket})
  const observe=()=>invoke({action:'observe'})
  const submit=(memory,summary)=>invoke({action:'memorize',memory,summary})
  const vote=(i,ready=true)=>r.command(i,{action:'continue',round:r.round,ballot:r.ballot,ready})
  const continueAll=()=>[0,1,2].forEach(i=>vote(i))
  return {r,observe,submit,vote,continueAll}
}
function finish(r){
  while(!r.game.result){
    const i=r.game.turn
    r.perform(i,localChoice(r.context()).action,{source:'真人',reason:'本局细节-'+i+'-'+r.round})
  }
}
test('successive summaries replace one another and archive access stays private for 30 deals',t=>{
  const {r,observe,submit,continueAll}=fixture(t)
  let memo=''
  for(let round=1;round<=30;round++){
    const d=observation(r.context(0))
    assert.equal(d.同桌记忆摘要,memo)
    assert.equal(d.同桌往局,undefined)
    assert(!JSON.stringify(d).includes('本局细节-'))
    assert.equal(d.公开记录.length,0)
    assert.equal(d.公屏.length,0)
    assert(!JSON.stringify(asListener(r.context(0),{})).includes('本局细节-'))
    r.command(1,{action:'chat',round,text:'测试公屏第'+round+'局'})
    finish(r)
    continueAll()
    const task=observe()
    assert.equal(task.原摘要,memo)
    assert.equal(task.刚结束的一局.局号,round)
    assert.deepEqual(task.刚结束的一局.公屏.map(m=>m[3]),['测试公屏第'+round+'局'])
    assert.doesNotMatch(JSON.stringify(task),/本局细节-[12]/)
    assert(!r.clock)
    const next=round===1?'第一局我被诈了':round===2?'我改主意了':round===3?'':('留给自己的记忆'+round+'😀'.repeat(520))
    submit(task.memory,next)
    memo=cleanMemory(next)
    assert(Array.from(memo).length<=480)
    assert.equal(r.round,round+1)
    assert.equal(r.seats[0].history.at(-1).下局摘要,memo)
    assert.equal(r.seats[0].history.length,round)
    assert(r.clock)
    assert(Array.from(r.context(1).memo).length<=480)
    assert.doesNotMatch(JSON.stringify([r.view(1),r.view(2),r.records[0].record,observation(r.context(1))]),/留给自己|我改主意|第一局我被诈/)
  }
  assert.equal(r.records.length,30)
  assert.equal(r.seats[0].history[0].下局摘要,'第一局我被诈了')
  assert(r.seats[0].history[0].行动.length>0)
  assert.deepEqual(r.context(0).otherChats,[])
})
test('veto, skip and seat changes invalidate late summaries and never reset a live clock',t=>{
  const {r,observe,submit,vote,continueAll}=fixture(t)
  finish(r)
  continueAll()
  const first=observe()
  vote(2,false)
  assert(!r.preparing)
  assert.throws(()=>submit(first.memory,'stale'))
  assert.equal(r.round,1)
  vote(2)
  const second=observe()
  assert.notEqual(first.memory,second.memory)
  assert.throws(()=>r.command(2,{action:'skipMemory',batch:second.memory}))
  assert.throws(()=>r.command(0,{action:'skipMemory',batch:first.memory}))
  r.command(0,{action:'skipMemory',batch:second.memory})
  assert.equal(r.seats[0].history[0].摘要来源,'本地备用')
  const clock=r.clock
  assert.throws(()=>submit(second.memory,'stale'))
  assert.equal(r.clock,clock)
  finish(r)
  continueAll()
  const third=observe()
  r.command(0,{action:'vacate',seat:2})
  assert(!r.preparing)
  assert.throws(()=>submit(third.memory,'stale'))
  r.join('新玩家',2)
  continueAll()
  submit(observe().memory,'旧成员的记忆')
  assert.equal(observation(r.context(2)).同桌记忆摘要,'')
})
test('private adviser summaries never enter a substitute prompt, other seats or downloaded replay',t=>{
  const {r,observe,submit,continueAll}=fixture(t,true)
  r.seats[0].counsel.lines.push({kind:'user',round:1,step:0,text:'只说给军师的暗号'})
  finish(r)
  continueAll()
  const task=observe()
  assert.equal(task.军师私聊[0].text,'只说给军师的暗号')
  submit(task.memory,'军师记得青梅')
  r.game=deal(0);r.changed()
  const next=observation(r.context(0))
  assert.equal(next.同桌记忆摘要,'军师记得青梅')
  assert(!next.军师私聊)
  r.linked({action:'pick',step:'2-0',choice:0,ticket:r.seats[0].driver.ticket,reason:'因为青梅'})
  r.command(0,{action:'move',step:0,round:2,bid:3})
  assert.match(r.view(0).game.events[0].reason,/青梅/)
  assert.doesNotMatch(JSON.stringify(r.game.events),/青梅/)
  r.command(0,{action:'mode',mode:'local'})
  assert.doesNotMatch(JSON.stringify(observation(r.context(0))),/青梅|暗号/)
  finish(r)
  assert.doesNotMatch(JSON.stringify([r.records,r.view(1),r.view(2)]),/青梅|暗号/)
})
