import {Room} from '../lib/room.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {deal} from '../lib/game.js'

const code='0123456789'
function setup(t){
  const r=new Room('甲',()=>{},10000)
  t.after(()=>r.cancel())
  r.join('乙',1)
  r.join('丙',2)
  r.round=1
  r.game=deal(1)
  r.changed()
  return r
}
const issue=(r,i=0,seat=1)=>r.command(i,{action:'issueReturn',seat,code})
test('offline owner can resume the existing round after host rescue and revoke stale sessions',t=>{
  const r=setup(t)
  const p=r.seats[1],old=p.token,g=r.game,hand=g.hands[1].slice(),clock=r.clock
  p.last-=80000
  p.counsel.lines.push({kind:'user',text:'私聊不公开'})
  r.records.push({members:[old]})
  r.traces.set(3,{owner:old,text:'旧记录'})
  r.command(0,{action:'rescue'})
  assert.equal(p.driver.mode,'local')
  assert(r.job)
  assert.throws(()=>issue(r,2))
  assert.throws(()=>issue(r,0,0))
  issue(r)
  assert(!JSON.stringify([r.view(0),r.view(2)]).includes(code))
  assert.throws(()=>r.join('乙',1))
  assert.throws(()=>r.join({returnCode:'1111111111'}))
  const key=r.join({returnCode:code})
  assert.notEqual(key,old)
  assert.equal(r.auth(key,false),1)
  assert.throws(()=>r.auth(old,false))
  assert.throws(()=>r.join({returnCode:code}))
  assert.equal(r.clock,clock)
  assert.equal(r.game,g)
  assert.deepEqual(r.game.hands[1],hand)
  assert.equal(p.driver.mode,'manual')
  assert.equal(r.job,null)
  assert.equal(r.records[0].members[0],key)
  assert.equal(r.traces.get(3).owner,key)
  assert.equal(r.view(1).counsel.lines[0].text,'私聊不公开')
  r.command(1,{action:'move',bid:3,round:1,step:0})
  assert.equal(r.game.landlord,1)
})
test('online players, expired, retired or cancelled codes and too many guesses are rejected',t=>{
  const r=setup(t),p=r.seats[1]
  const back=()=>r.join({returnCode:code})
  assert.throws(()=>issue(r))
  p.last-=90000
  issue(r);r.returnPass.until=Date.now()-1
  assert.throws(back)
  issue(r);r.command(0,{action:'cancelReturn'})
  assert.throws(back)
  issue(r);r.auth(p.token,false);p.last-=90000
  assert.throws(back)
  issue(r)
  for(let n=0;n<5;n++)assert.throws(()=>r.join({returnCode:'wrong'}))
  assert.throws(back)
  issue(r)
  r.removeSeat(1);r.join('新人',1);r.seats[1].last-=90000
  assert.throws(back)
})
