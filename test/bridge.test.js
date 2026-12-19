import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createTable } from '../lib/server.js'
import { deal } from '../lib/game.js'

test('session bridge accepts only current host seat, live step and unexpired ticket',async t=>{
  const table=createTable({delay:10000})
  t.after(()=>table.close())
  for(const server of [table.house,table.guest]){
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
  }
  const api=async(server,b)=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)})
    return response.json()
  }
  const host=await api(table.house,{action:'new'})
  const guest=await api(table.guest,{action:'join',room:host.room,seat:1,name:'访客'})
  const state=await api(table.house,{...host,action:'mode',mode:'link'})
  const {helper}=state.bridge
  let {ticket}=state.bridge
  assert(ticket && !JSON.stringify(await api(table.guest,{...guest,action:'state'})).includes(ticket))
  assert((await api(table.guest,{room:host.room,action:'observe',ticket})).error)
  const room=table.rooms.get(host.room)
  room.command(0,{action:'start'})
  room.game=deal(0);room.changed()
  const run=async(...args)=>JSON.parse((await promisify(execFile)(process.execPath,[helper,table.house.address().port+'-'+room.id+'-'+ticket,...args],{windowsHide:true})).stdout)
  room.game=deal(2);room.changed()
  room.command(1,{action:'chat',round:1,text:'你信我吗？'})
  const invited=await run()
  assert(invited.reaction)
  assert.equal(invited.正在行动,2)
  await run('react',invited.reaction,'先看你出牌。')
  assert.equal(room.game.chat.at(-1).text,'先看你出牌。')
  assert.equal(room.game.events.length,0)
  await assert.rejects(run('react',invited.reaction,'不能重复插话'))
  room.game=deal(0);room.changed()
  const view=await run()
  assert.equal(view.step,0)
  assert.equal(view['手牌'].split(' ').length,17)
  assert.equal(view['已公开底牌'],'')
  assert.equal(view['每手限时秒'],60)
  assert(view['本手剩余毫秒']<=60000&&view['本手剩余毫秒']>0)
  assert(view['本桌规则'].join('').includes('60秒'))
  await assert.rejects(run('0','100','错误'))
  await run('0','3','争取地主。','我只是手气好。','100','先观察一下。','说话直接。')
  const second=await run()
  assert.equal(room.game.landlord,0)
  assert.equal(second.我的牌友印象[1].text,'说话直接。')
  assert(second.我的主动停顿_步骤和毫秒[0][1]>0)
  await assert.rejects(run('0','0','过期'))
  assert(!JSON.stringify(room.view(1)).includes('争取地主。'))
  assert.equal(room.view(1).game.chat[0].text,'我只是手气好。')
  assert.equal(second.step,1)
  assert.equal(second['本座位以往的私密短评_步骤和内容'][0][1],'争取地主。')
  assert.equal(second['公屏'][0][3],'我只是手气好。')
  room.command(0,{action:'mode',mode:'manual'})
  await assert.rejects(run())
  room.command(0,{action:'mode',mode:'link'})
  room.game.hands[0]=['S3']
  room.linked({action:'pick',ticket:room.seats[0].driver.ticket,step:1,choice:0,reason:'最后一张。'})
  assert.equal(room.seats[0].driver.mode,'link')
  assert.equal(room.game.phase,'done')
  ticket=room.seats[0].driver.ticket
  room.command(0,{action:'ask',round:1,question:'下次还要抢地主吗？'})
  const privateQuestion=await run()
  assert.equal(privateQuestion.主人提问,'下次还要抢地主吗？')
  await run('answer',privateQuestion.discussion,'下次先看牌。')
  await assert.rejects(run('answer',privateQuestion.discussion,'不能重复回复。'))
  for(const i of [0,1])room.command(i,{action:'continue',round:1,ready:true,ballot:room.ballot})
  room.game=deal(0);room.changed()
  assert.equal(room.round,2)
  await assert.rejects(run('0','0','前一局的消息'))
  const later=await run()
  assert.equal(later.step,'2-0')
  assert.equal(later.同桌往局[0].赛后私聊.回复,'下次先看牌。')
  await run(later.step,'3','继续试试。')
  room.command(0,{action:'mode',mode:'manual'})
  await assert.rejects(run())
  room.command(0,{action:'mode',mode:'link',assist:true})
  ticket=room.seats[0].driver.ticket
  room.command(0,{action:'consult',round:2,text:'我想先拆对子，合适吗？',cards:[room.game.hands[0][0]]})
  const consult=await run()
  assert(consult.consultation&&consult.当前选牌)
  assert.match(consult.玩家提问,/拆对子/)
  assert((await api(table.guest,{...guest,action:'consultReply',ticket,consultation:consult.consultation,answer:'不能冒充军师'})).error)
  await run('consult',consult.consultation,'先留对子抓回牌权。')
  assert.equal(room.view(0).counsel.lines.at(-1).text,'先留对子抓回牌权。')
  assert.equal(room.game.events.length,1)
  assert.equal(room.game.turn,0)
  const advice=await run()
  assert.deepEqual(advice.军师私聊.map(x=>x[3]),['我想先拆对子，合适吗？','先留对子抓回牌权。'])
  assert(!JSON.stringify(await api(table.guest,{...guest,action:'state'})).includes('留对子抓回牌权'))
})
