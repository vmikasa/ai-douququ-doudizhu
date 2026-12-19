import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { act,decision,deal,moves,ranks } from '../lib/game.js'
import { Room } from '../lib/room.js'
import { localChoice,config,prompt,choose,providers } from '../lib/agents.js'
import { createTable } from '../lib/server.js'
import { classifyMove,canBeat } from '../vendor/doudizhu-rules.js'
import {createServer} from 'node:http'

test('host names AI seats without changing their credentials, identity or votes',t=>{
  const r=new Room('房主',()=>{})
  t.after(()=>r.cancel())
  r.join('朋友',1)
  r.command(1,{action:'mode',mode:'local'})
  const set={action:'mode',mode:'api',seat:2,botName:'  小\u202e诸葛 ',provider:'DeepSeek',model:'test',key:'fake-key'}
  assert.throws(()=>r.command(1,set))
  assert.throws(()=>r.command(0,{...set,seat:1}))
  assert.throws(()=>r.command(0,{...set,seat:0}))
  assert.throws(()=>r.command(0,{action:'rename',seat:2,name:'空座'}))
  r.command(0,set)
  const bot=r.seats[2],driver=bot.driver,tag=bot.tag
  assert.equal(r.view(1).seats[2].name,'小诸葛')
  assert.equal(r.roster()[2].昵称,'小诸葛')
  assert.throws(()=>r.command(0,{...set,provider:'bad',botName:'未提交'}))
  assert.equal(bot.name,'小诸葛')
  const rename={action:'rename',seat:2,name:'牌桌常胜将军一二三四五'}
  assert.throws(()=>r.command(1,rename))
  assert.throws(()=>r.command(0,{...rename,seat:1}))
  assert.throws(()=>r.command(0,{...rename,name:'  '}))
  assert.equal(r.seats[1].name,'朋友')
  const ballot=r.ballot
  r.command(0,rename)
  assert.equal(r.ballot,ballot)
  assert.equal(r.roster()[2].昵称,'牌桌常胜将军一二三四')
  assert.equal(r.seats[2].driver,driver)
  assert.equal(driver.key,'fake-key')
  assert.equal(r.seats[2].tag,tag)
  r.command(0,{action:'mode',mode:'local',seat:2})
  r.command(0,{action:'start'})
  assert.throws(()=>r.command(0,{...rename,name:'中途改名'}))
  assert.throws(()=>r.command(0,{action:'mode',mode:'local',seat:2,botName:'中途改名'}))
  assert.equal(r.view(1).seats[2].name,'牌桌常胜将军一二三四')
})

test('stale takeover confirmation leaves the current driver intact',t=>{
  const r=new Room('房主',()=>{})
  t.after(()=>r.cancel())
  r.command(0,{action:'mode',seat:2,mode:'local',botName:'  '})
  assert.equal(r.seats[2].name,'奶糖')
  r.command(0,{action:'mode',mode:'link'})
  const ticket=r.seats[0].driver.ticket
  const takeover={action:'mode',mode:'manual',expectedMode:'link',round:0}
  assert.throws(()=>r.command(0,{...takeover,expectedMode:'local'}))
  r.command(0,{action:'start'})
  assert.throws(()=>r.command(0,takeover))
  assert.equal(r.seats[0].driver.ticket,ticket)
  const end=r.clock.ends
  r.command(0,{...takeover,round:1})
  assert.equal(r.seats[0].driver.mode,'manual')
  assert.equal(r.clock.ends,end)
})

function ids(str){
  const seen={}
  return str.split(' ').map(s=>s.endsWith('J')&&s.length===2?s:'SHDC'[(seen[s]=(seen[s]||0)+1)-1]+s)
}
test('all 14 move shapes, wings, invalid runs and bomb hierarchy',()=>{
  for(const [type,hand] of Object.entries({
    single:'3',pair:'2 2',triple:'5 5 5',triple_single:'2 2 2 4',triple_pair:'5 5 5 7 7',
    straight:'10 J Q K A',pair_straight:'6 6 7 7 8 8',plane:'5 5 5 6 6 6',
    plane_single:'4 4 4 5 5 5 6 6',plane_pair:'4 4 4 5 5 5 6 6 9 9',
    four_two:'4 4 4 4 7 8',four_two_pairs:'4 4 4 4 5 5 6 6',bomb:'8 8 8 8',rocket:'BJ LJ'
  })){
    const cards=ids(hand)
    assert.equal(classifyMove(cards).type,type)
    assert(moves(cards).some(o=>o.move.type===type&&o.cards.length===cards.length))
  }
  for(const hand of ['J Q K A 2','3 4 5 6','3 3 4 4','2 2 2 A A A','3 3 3 3 5','3 4 5 7 8'])assert.equal(classifyMove(ids(hand)),null)
  const shape=h=>classifyMove(ids(h))
  assert(canBeat(shape('BJ LJ'),shape('2 2 2 2')))
  assert(canBeat(shape('3 3 3 3'),shape('2 2 2')))
  assert(!canBeat(shape('3 3 3 3'),shape('BJ LJ')))
  assert(!canBeat(shape('5 6 7 8 9 10'),shape('3 4 5 6 7')))
})
test('generator matches brute force enumeration on mixed hands',()=>{
  for(const hand of ['3 3 3 3 4 4 4 5 5 6 7 BJ LJ','7 7 7 8 8 8 9 9 9 10 10 10 2','3 4 5 6 7 8 9 10 J Q K A 2']){
    const h=ids(hand)
    const all=new Set()
    const key=cards=>ranks(cards).split(' ').sort().join()
    for(let mask=1;mask<(1<<h.length);mask++){
      const c=h.filter((_,i)=>mask&(1<<i))
      if(classifyMove(c))all.add(key(c))
    }
    assert.deepEqual(new Set(moves(h).map(o=>key(o.cards))),all)
  }
})
test('redeal, bid visibility, invalid plays, two passes and spring scoring',()=>{
  const g=deal(0)
  for(const i of [0,1,2])act(g,i,{bid:0})
  assert.equal(g.attempt,2)
  assert.equal(g.turn,1)
  assert.equal(g.events.length,4)
  assert.deepEqual(decision(g).bottom,[])
  act(g,1,{bid:2})
  assert.throws(()=>act(g,2,{bid:1}))
  act(g,2,{bid:0});act(g,0,{bid:0})
  assert.equal(g.hands[1].length,20)
  assert.throws(()=>act(g,1,{cards:[]}))
  assert.throws(()=>act(g,1,{cards:[g.hands[0][0]]}))
  g.hands[1]=ids('3 3 3 3 4')
  act(g,1,{cards:ids('3 3 3 3')})
  act(g,2,{cards:[]});act(g,0,{cards:[]})
  assert.equal(g.target,null)
  act(g,1,{cards:ids('4')})
  assert.equal(g.result.spring,'春天')
  assert.deepEqual(g.result.delta,[-8,16,-8])
  const anti=deal(0)
  act(anti,0,{bid:3})
  anti.hands[0]=ids('3 4')
  anti.hands[1]=ids('5')
  act(anti,0,{cards:ids('3')});act(anti,1,{cards:ids('5')})
  assert.equal(anti.result.spring,'反春天')
  assert.deepEqual(anti.result.delta,[-12,6,6])
})
test('100 full games, conservation of cards, turn order, replay snapshots',()=>{
  for(let n=0;n<100;n++){
    const g=deal()
    let played=[]
    while(!g.result){
      assert(g.events.length<250)
      const d=decision(g)
      const {action}=localChoice(d)
      act(g,d.seat,action)
      if(action.cards) played.push(...action.cards)
      const deck=[...played,...g.hands.flat(),...(g.phase==='bid'?g.bottom:[])]
      assert.equal(deck.length,54)
      assert.equal(new Set(deck).size,54)
      assert.deepEqual(g.events.at(-1).hands,g.hands)
    }
    assert.equal(g.result.delta.reduce((s,n)=>s+n),0)
  }
})
test('isolated seats and full review only after finish',()=>{
  let record
  const r=new Room('A',v=>record=v)
  r.join('B',1);r.join('C',2)
  r.command(0,{action:'start'})
  const g=r.game,i=g.turn,j=(i+1)%3
  const marker='private reason'
  assert.deepEqual(r.view(j).game.bottom,[])
  r.perform(i,{bid:3},{source:'API',reason:marker})
  assert.equal(r.view(j).game.hands,undefined)
  assert(!JSON.stringify(r.view(j)).includes(marker))
  assert(JSON.stringify(r.view(i)).includes(marker))
  assert(prompt(decision(g)).includes(marker),'地主领出时保留自己叫分时的短评')
  r.perform(i,{cards:[g.hands[i][0]]},{source:'真人'})
  assert(!prompt(decision(g)).includes(marker),'下一座位看不到地主的短评')
  assert.throws(()=>r.command(j,{action:'mode',seat:i,mode:'local'}))
  assert.throws(()=>r.command(1,{action:'mode',mode:'codex'}))
  assert.throws(()=>r.command(i,{action:'move',round:1,step:0,cards:[g.hands[i][0]]}))
  assert.throws(()=>r.command(0,{action:'vacate',seat:2}))
  while(!g.result)r.perform(g.turn,localChoice(decision(g)).action,{source:'内置 AI'})
  assert.equal(record.events[0].reason,marker)
  assert.equal(r.view(j).game.events[0].reason,marker)
  assert.equal(r.view(j).game.hands.length,3)
  for(const s of r.seats)assert(!JSON.stringify(record).includes(s.token))
})
test('API adapter sends only authorized input, handles bad choice, hides keys, and cancels stale AI',async t=>{
  let request
  const mock=createServer(async(req,res)=>{
    let s=''
    for await(const x of req)s+=x
    request={body:JSON.parse(s),auth:req.headers.authorization}
    const idx=request.body.model==='bad'?-1:0
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({choice:idx,reason:'暂不叫分。'})}}]}))
  })
  mock.listen(0,'127.0.0.1');await once(mock,'listening')
  providers.mock='http://127.0.0.1:'+mock.address().port
  t.after(()=>{delete providers.mock;mock.close()})
  const c=config({mode:'api',model:'test',key:'test-secret-key',provider:'mock'},true)
  const g=deal(0)
  const d=decision(g)
  const reply=await choose(c,d)
  assert.equal(reply.action.bid,0)
  assert.equal(request.auth,'Bearer '+c.key)
  assert(!JSON.stringify(request.body).includes(c.key))
  assert(!JSON.stringify(request.body).includes(ranks(g.hands[2])))
  await assert.rejects(()=>choose({...c,model:'bad'},d))
  const r=new Room('A',()=>{},30)
  r.join('B',1);r.join('C',2)
  r.game=g
  r.command(0,{action:'mode',...c})
  assert(!JSON.stringify(r.view(0)).includes(c.key))
  r.command(0,{action:'mode',mode:'manual'})
  await new Promise(r=>setTimeout(r,60))
  assert.equal(g.events.length,0)
  r.command(0,{action:'mode',...c,model:'bad'})
  await new Promise(r=>setTimeout(r,180))
  assert.equal(r.seats[0].driver.mode,'local')
  assert.match(g.events[0].reason,/已切到/)
})
test('public port rejects host access, file reads, invalid invites and unfinished archives',async t=>{
  const app=createTable()
  t.after(()=>app.close())
  app.guest.listen(0,'127.0.0.1');await once(app.guest,'listening')
  const url='http://127.0.0.1:'+app.guest.address().port
  const api=b=>fetch(url+'/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)})
  const r=new Room('A',()=>{})
  app.rooms.set(r.id,r)
  const x={room:r.id,secret:r.join('B',1)}
  for(const action of ['stop','new','start','record'])assert(!(await api({...x,action})).ok)
  assert(!(await api({...x,action:'state',secret:r.seats[0].token})).ok)
  assert(!(await api({action:'join',room:'wrong',name:'C'})).ok)
  assert.deepEqual(await (await api({...x,action:'library'})).json(),[])
  assert.equal((await fetch(url+'/.data/replays')).status,404)
  assert.equal((await fetch(url+'/server.js')).status,404)
  assert((await api({...x,action:'state'})).ok)
})
