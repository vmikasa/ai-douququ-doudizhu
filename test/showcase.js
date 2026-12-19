// Scripted example for the README. A fresh table with no storage, accounts or network tunnel.
import { chromium } from 'playwright-core'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createTable } from '../lib/server.js'
import { deal } from '../lib/game.js'
import { localChoice } from '../lib/agents.js'
import { createDeck, sortCardIds } from '../vendor/doudizhu-rules.js'

const table=createTable({delay:60000})
table.house.listen(0,'127.0.0.1')
await once(table.house,'listening')
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const p=await browser.newPage({viewport:{width:1360,height:820}})
p.setDefaultTimeout(5500)
const btn=key=>p.locator('[data-do="'+key+'"]').first()
mkdirSync('docs',{recursive:true})
try {
  await p.goto('http://127.0.0.1:'+table.house.address().port)
  await btn('start').waitFor()
  const r=[...table.rooms.values()][0]
  r.command(0,{action:'rename',name:'茶茶'})
  for(const [seat,botName] of [[1,'墨仔'],[2,'花卷']]){
    r.command(0,{action:'mode',seat,mode:'local',botName,interrupt:false})
  }
  const tea='S8 H8 SA DA D6 H7 C8 H9 S10 CQ DQ C5 D7 C2 LJ S4 H3'.split(' ')
  const flower='S3 H4 D5 C6 S7 SJ HJ DJ CJ S6 H6 SK HK S2 H2 D4 D9'.split(' ')
  const bottom='D3 HA C10'.split(' ')
  const rest=createDeck().map(c=>c.id).filter(c=>![...tea,...flower,...bottom].includes(c))
  assert.equal(rest.length,17)
  r.round=1
  const g=r.game=deal(0)
  g.hands=[tea,rest,flower].map(h=>sortCardIds(h))
  g.initial=g.hands.map(h=>h.slice())
  g.bottom=sortCardIds(bottom)
  r.changed()
  function play(move,reason,say='',pauseMs=0){
    const seat=g.turn
    const action=typeof move==='number'?{bid:move}:{cards:move?move.split(' '):[]}
    const ms=900+g.events.length*173%1850+pauseMs
    r.perform(seat,action,{source:seat?'演示牌手':'真人',reason,say,pauseMs})
    g.events.at(-1).ms=ms
  }
  play(0,'')
  play(1,'有大王坐镇，先探一分。')
  play(3,'四张 J 压阵，还有两对大牌，值得抢地主。','这把我来。')
  play('S6 H6','先试试小对子。')
  play('S8 H8','')
  play('','队友已经接住，先不抢。')
  play('SK HK','引出对 A。')
  play('SA DA','','还要吗？')
  play('','让队友的对 A 再顶一会儿。')
  play('S2 H2','拿回牌权，下一手走顺子。')
  play('','')
  play('','对子管不住，看看地主打算走什么。','舍得出对 2 啊。')
  play('S3 H4 D5 C6 S7','四个 J 先不动，看看谁愿意把大牌交出来。','我没炸，你们随便走。',1700)
  r.command(0,{action:'mode',mode:'local',assist:true,reminders:'off'})
  await btn('prefill').click()
  await p.locator('aside .tabs [data-do="chatTab"]').click()
  await p.screenshot({path:'docs/table.png',animations:'disabled'})
  play('D6 H7 C8 H9 S10','','那我就信你一次。')
  r.command(0,{action:'mode',mode:'manual'})
  play('','队友的顺子够大，我不拆牌。')
  play('SJ HJ DJ CJ','顺子接不了，炸掉拿回主动。','刚摸到的。')
  while(!g.result){
    const {action,reason}=localChoice(r.context())
    play(action.cards.join(' '),reason)
  }
  const example={...r.records[0].record,id:'example-four-jacks'}
  let now=Date.UTC(2026,0,1,12)
  for(const event of example.events)event.at=now+=event.ms
  for(const msg of example.chat)msg.at=example.events[msg.step-1].at
  example.date=now
  writeFileSync('docs/example-round.json',JSON.stringify(example)+'\n')
  await btn('library').click()
  await p.locator('#import').setInputFiles('docs/example-round.json')
  await p.setViewportSize({width:1360,height:1170})
  await p.locator('.clips .mismatch').first().click()
  await p.locator('.quoteFocus').waitFor()
  assert.match(await p.locator('.quoteFocus').innerText(),/四张 J/)
  await p.locator('dialog[open]').screenshot({path:'docs/replay.png',animations:'disabled'})
  console.log('Example round replayed',example.events.length)
} finally {
  await browser.close()
  table.close()
}
