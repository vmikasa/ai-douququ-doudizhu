import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { providers } from '../lib/agents.js'
import { createTable } from '../lib/server.js'
import { deal } from '../lib/game.js'

mkdirSync('.test-output',{recursive:true})
const payloads=[]
const mock=createServer(async(req,res)=>{
  let data=''
  for await(const part of req)data+=part
  const payload=JSON.parse(data)
  payloads.push(payload)
  const message={content:JSON.stringify({choice:payloads.length===1?3:0,reason:'先把大牌留在手上，故意示弱。',say:'我这把可真没大牌。'}),reasoning_content:'API_TEST_FIELD_321'}
  res.end(JSON.stringify({choices:[{message}]}))
})
mock.listen(0,'127.0.0.1');await once(mock,'listening')
const endpoint=providers.DeepSeek
providers.DeepSeek='http://127.0.0.1:'+mock.address().port
const table=createTable({delay:250})
table.house.listen(0,'127.0.0.1');await once(table.house,'listening')
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const p=await browser.newPage({viewport:{width:1280,height:790}})
p.setDefaultTimeout(6500)
try{
  const click=a=>p.locator('[data-do="'+a+'"]').first().click()
  await p.goto('http://127.0.0.1:'+table.house.address().port)
  await click('mode')
  await p.locator('.choices label').filter({has:p.locator('input[value="api"]')}).click()
  const levels=()=>p.locator('#apiEffort option').evaluateAll(list=>list.map(o=>o.value))
  await p.locator('[name="model"]').fill('gpt-5.4')
  assert.deepEqual(await levels(),['','none','low','medium','high','xhigh'])
  await p.locator('#apiEffort').selectOption('xhigh')
  await p.locator('[name="model"]').fill('gpt-4o')
  assert(await p.locator('#apiEffort').isDisabled())
  await p.locator('[name="provider"]').selectOption('DeepSeek')
  await p.locator('[name="model"]').fill('deepseek-v4-pro')
  assert.deepEqual(await levels(),['','none','low','high','max'])
  await p.locator('[name="key"]').fill('fake-api-key')
  const toggle=p.locator('[name="showTrace"]')
  assert(!(await toggle.isChecked()))
  await p.locator('#apiEffort').selectOption('none')
  assert(await toggle.isDisabled())
  await p.locator('#apiEffort').selectOption('max')
  await toggle.check()
  await p.locator('#setup button').click()
  await p.locator('.driver').waitFor()
  const r=[...table.rooms.values()][0]
  r.join('乙',1);r.join('丙',2)
  r.round=1;r.game=deal(0);r.changed()
  await p.locator('[data-do="trace"]').nth(1).waitFor()
  assert.equal(payloads.length,2)
  assert.equal(payloads[0].thinking.type,'enabled')
  assert.equal(payloads[0].reasoning_effort,'max')
  assert.equal(r.view(0).seats[0].effort,'max')
  assert(payloads[1].messages[0].content.includes('故意示弱'))
  assert(!payloads[1].messages[0].content.includes('API_TEST_FIELD_321'))
  assert((await p.locator('.timeline').innerText()).includes('故意示弱'))
  assert(!(await p.locator('body').innerText()).includes('API_TEST_FIELD_321'))
  await p.screenshot({path:'.test-output/agent-notes.png',fullPage:true})
  await click('trace')
  await p.getByText('API_TEST_FIELD_321').waitFor()
  await click('close')
  await click('chatTab')
  const chat=await p.locator('.timeline').innerText()
  assert(chat.includes('我这把可真没大牌。')&&!chat.includes('故意示弱')&&!chat.includes('API_TEST_FIELD_321'))
  assert(!JSON.stringify(r.view(1)).includes('故意示弱'))
  console.log('API UI passed: opt-in, timeline, private display, public chat, next prompt')
}finally{
  providers.DeepSeek=endpoint
  await browser.close()
  mock.close();table.close()
}
