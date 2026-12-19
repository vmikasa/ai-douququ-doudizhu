import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createTable} from '../lib/server.js'
import {localChoice,providers} from '../lib/agents.js'

const original=providers.DeepSeek
const table=createTable({delay:60000})
let release
const gate=new Promise(resolve=>{release=resolve})
const inputs=[]
const kept='第1局，纸鸢说没炸，我下把再观察。'.padEnd(589,'甲')+'。'
const mock=createServer(async(req,res)=>{
  let raw=''
  for await(const chunk of req)raw+=chunk
  const body=JSON.parse(raw)
  inputs.push(body)
  await gate
  const content=JSON.stringify({summary:kept+'乙'.repeat(70),choice:0,reason:'看看牌面。'})
  res.end(JSON.stringify({choices:[{message:{content}}]}))
})
for(const s of [mock,table.house]){
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
}
providers.DeepSeek='http://127.0.0.1:'+mock.address().port
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
try{
  const p=await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true})
  p.setDefaultTimeout(7000)
  const button=a=>p.locator('[data-do="'+a+'"]').first()
  await p.goto('http://127.0.0.1:'+table.house.address().port)
  await button('start').waitFor()
  const r=[...table.rooms.values()][0]
  r.command(0,{action:'mode',seat:1,mode:'local',botName:'纸鸢'})
  r.command(0,{action:'start'})
  r.command(1,{action:'chat',round:1,text:'我没炸。'})
  r.command(0,{action:'mode',mode:'api',provider:'DeepSeek',model:'deepseek-flash',effort:'low',key:'fake-test-key'})
  while(!r.game.result)r.perform(r.game.turn,localChoice(r.context()).action,{source:'内置 AI'})
  await button('continue').waitFor()
  await p.locator('.toggle .active[data-do=ai]').waitFor()
  await p.getByText(/在后台整理记忆/).first().waitFor()
  await button('review').tap()
  await p.locator('.reSeat').first().waitFor()
  assert.equal(inputs.length,1)
  assert.match(inputs[0].messages[0].content,/500字以内/)
  await button('close').tap()
  await button('continue').tap()
  await button('skipMemory').waitFor()
  await p.getByText(/正在整理记忆|在整理记忆/).first().waitFor()
  assert.equal(r.round,1)
  assert.equal(r.clock,null)
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await button('continue').tap()
  await button('skipMemory').waitFor({state:'hidden'})
  await button('memory').tap()
  await p.locator('#memoryNote').getByText(/正在后台/).waitFor()
  release()
  await p.locator('#memoryNote').getByText(/590 字.*已裁剪/).waitFor()
  assert.equal(await p.locator('#memoryNote p').textContent(),kept)
  assert.equal(inputs.length,1)
  assert.equal(r.round,1)
  assert.equal(r.clock,null)
  await button('close').tap()
  await button('continue').tap()
  await p.locator('.mine').first().waitFor()
  assert.equal(inputs[0].reasoning_effort,'low')
  assert.equal(r.round,2)
  await button('memory').tap()
  await p.locator('#memoryNote').getByText(/590 字.*已裁剪/).waitFor()
  assert.equal(await p.locator('#memoryNote p').textContent(),kept)
  assert((await p.locator('.memory').innerText()).includes('起手牌'))
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  console.log('Mobile background summary, replay, vote withdrawal, live note, effort, delayed clock and archive passed')
}finally{
  release()
  providers.DeepSeek=original
  await browser.close()
  table.close()
  mock.close()
  mock.closeAllConnections()
}
