import assert from 'node:assert/strict'
import test from 'node:test'
import {EventEmitter,once} from 'node:events'
import {PassThrough} from 'node:stream'
import {setTimeout as sleep} from 'node:timers/promises'
import {quickTunnel} from '../lib/quick-tunnel.js'
import {createTable} from '../lib/server.js'
import {Room} from '../lib/room.js'
import {deal} from '../lib/game.js'

test('quick tunnel retains a healthy hostname and advertises a replacement only after registration',async t=>{
  t.mock.method(console,'log',()=>{})
  const changes=[],procs=[]
  function launch(){
    const p=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill(){this.emit('close')}})
    procs.push(p)
    return p
  }
  const tunnel=quickTunnel('stub','http://localhost',(url,ready)=>changes.push([url,ready]),{launch,retryMs:5})
  t.after(()=>tunnel.kill())
  const first=procs[0].stderr
  first.write('created https://first-');first.write('demo.trycloudflare.com |\n')
  assert.deepEqual(changes.at(-1),['',false])
  first.write('Registered tunnel connection\n')
  assert.deepEqual(changes.at(-1),['https://first-demo.trycloudflare.com',true])
  first.write('failed to serve incoming request: context canceled\n')
  assert.equal(changes.at(-1)[1],true)
  first.write('Retrying connection\n')
  assert.deepEqual(changes.at(-1),['',false])
  first.write('Registered tunnel connection\n')
  assert.deepEqual(changes.at(-1),['https://first-demo.trycloudflare.com',true])
  procs[0].kill()
  await sleep(40)
  assert.equal(procs.length,2)
  assert.deepEqual(changes.at(-1),['',false])
  procs[1].stderr.write('created https://second.trycloudflare.com\nRegistered tunnel connection\n')
  assert.deepEqual(changes.at(-1),['https://second.trycloudflare.com',true])
  tunnel.kill()
  await sleep(30)
  assert.equal(procs.length,2)
})
test('a stalled quick tunnel is replaced after the recovery window, but a restored one stays alive',async t=>{
  t.mock.method(console,'log',()=>{})
  const procs=[]
  const launch=()=>{
    const p=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill(){this.emit('close')}})
    procs.push(p)
    return p
  }
  const tunnel=quickTunnel('stub','http://localhost',()=>{},{launch,retryMs:5,timeoutMs:60})
  t.after(()=>tunnel.kill())
  const log=procs[0].stderr
  log.write('created https://first-demo.trycloudflare.com\nRegistered tunnel connection\n')
  log.write('Retrying connection\nRegistered tunnel connection\n')
  await sleep(90)
  assert.equal(procs.length,1)
  log.write('Connection terminated\n')
  assert.equal(procs.length,1)
  await once(procs[0],'close')
  await sleep(15)
  assert.equal(procs.length,2)
})
test('guest return cookie works only for the same origin, room and current occupant',async t=>{
  const table=createTable()
  t.after(()=>table.close())
  table.guest.listen(0,'127.0.0.1');await once(table.guest,'listening')
  const base='http://127.0.0.1:'+table.guest.address().port
  const r=new Room('owner',()=>{})
  table.rooms.set(r.id,r)
  const api=async(payload,cookie='',origin=base)=>{
    const res=await fetch(base+'/api',{method:'POST',headers:{'Content-Type':'application/json',cookie,origin},
      body:JSON.stringify({room:r.id,...payload})})
    return {data:await res.json(),headers:res.headers}
  }
  const joined=await api({action:'join',name:'guest',seat:1})
  const header=joined.headers.get('set-cookie')
  assert.match(header,/HttpOnly; SameSite=Strict/)
  const cookie=header.split(';')[0]
  assert(!cookie.includes(joined.data.secret))
  assert.equal((await api({action:'resume'},cookie)).data.secret,joined.data.secret)
  assert.equal((await api({action:'resume'},cookie,base.replace('http:','https:'))).data.secret,undefined)
  assert.equal((await api({action:'preview'},cookie)).data.secret,undefined)
  assert.equal((await api({action:'resume'})).data.secret,undefined)
  const second=new Room('other',()=>{})
  table.rooms.set(second.id,second)
  assert.equal((await api({action:'resume',room:second.id},cookie)).data.secret,undefined)
  r.seats[1].last-=90000
  r.command(0,{action:'issueReturn',seat:1,code:'0123456789'})
  const migrated=await api({action:'join',name:{returnCode:'0123456789'}})
  assert.equal((await api({action:'resume'},cookie)).data.secret,undefined)
  const moved=migrated.headers.get('set-cookie').split(';')[0]
  assert.equal((await api({action:'resume'},moved)).data.secret,migrated.data.secret)
  await api({action:'leave',secret:migrated.data.secret},moved)
  r.join('new',1)
  assert.equal((await api({action:'resume'},moved)).data.secret,undefined)
})
test('only the rescued guest gets a return signal and an old reply cannot override a deliberate AI selection',t=>{
  const r=new Room('owner',()=>{},60000)
  t.after(()=>r.cancel())
  r.join('guest',1);r.join('friend',2);r.round=1;r.game=deal(1);r.changed()
  r.seats[1].last-=80000
  r.command(0,{action:'rescue'})
  const relief=r.view(1).relief
  assert(relief)
  assert(!JSON.stringify([r.view(0),r.view(2)]).includes(relief))
  r.command(2,{action:'backAtTable',relief})
  assert.equal(r.seats[1].driver.mode,'local')
  r.command(1,{action:'mode',mode:'local'})
  r.command(1,{action:'backAtTable',relief})
  assert.equal(r.seats[1].driver.mode,'local')
  assert(!r.view(1).relief)
})
