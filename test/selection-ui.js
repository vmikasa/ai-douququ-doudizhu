import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createTable } from '../lib/server.js'
import { createCatalog,cliCatalog } from '../lib/cli-models.js'
import { deal } from '../lib/game.js'

const installed=process.argv.includes('--installed')
const fixture=createCatalog(async mode=>mode==='codex'?JSON.stringify({models:[
  {slug:'test-one',visibility:'list',display_name:'One',default_reasoning_level:'low',supported_reasoning_levels:[{effort:'low'},{effort:'medium'}]}
]}):['sample-low\tSample (Low)','sample-high\tSample (High)','special\tSpecial'].join('\n'))
const table=createTable({catalog:installed?cliCatalog:fixture})
table.house.listen(0,'127.0.0.1')
await once(table.house,'listening')
mkdirSync('.test-output',{recursive:true})
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const p=await browser.newPage({viewport:{width:1366,height:768}})
p.setDefaultTimeout(24000)
const shot=name=>p.screenshot({path:'.test-output/'+name+'.png',fullPage:true})
const click=name=>p.locator('[data-do="'+name+'"]').first().click()
const mode=k=>p.locator('.choices label').filter({has:p.locator('input[value="'+k+'"]')}).click()
const confirm=async()=>{await p.locator('#setup [type="submit"]').click();await p.locator('dialog[open]').waitFor({state:'hidden'})}
const models=p.locator('#modelChoice')
const effort=p.locator('#effortChoice')
try{
  await p.goto('http://127.0.0.1:'+table.house.address().port)
  await click('mode')
  const room=[...table.rooms.values()][0]
  await mode('local')
  await p.locator('[name="pause"]').uncheck()
  await p.locator('[name="interrupt"]').uncheck()
  await confirm()
  assert.equal(room.seats[0].driver.interrupt,false)
  assert.equal(room.seats[0].driver.pause,false)
  await click('mode')
  assert(!await p.locator('[name="pause"]').isChecked())
  assert(!await p.locator('[name="interrupt"]').isChecked())
  await mode('codex')
  await p.locator('[name="pause"]').check()
  await p.locator('[name="interrupt"]').check()
  await models.selectOption({index:1})
  const mine=await models.inputValue()
  await effort.selectOption('medium')
  await shot('codex-options')
  await confirm()
  assert.deepEqual(room.seats[0].driver,{mode:'codex',model:mine,effort:'medium'})
  await click('mode')
  await models.waitFor()
  assert.equal(await models.inputValue(),mine)
  assert.equal(await effort.inputValue(),'medium')
  await click('close')
  await p.setViewportSize({width:360,height:720})
  await p.locator('[data-do="seat"][data-seat="1"]').click()
  await mode('agy')
  await models.selectOption({index:1})
  const other=await models.inputValue()
  await effort.selectOption('low')
  await shot('agy-options')
  await models.selectOption(installed?'gemini-pro-orchestrator':'special')
  assert(await effort.isDisabled())
  await models.selectOption(other)
  await effort.selectOption('low')
  await confirm()
  assert.deepEqual(room.seats[1].driver,{mode:'agy',model:other,effort:'low'})
  assert.equal(room.seats[0].driver.effort,'medium')
  console.log('Independent CLI settings checked without starting a model turn',mine,other)
  room.command(0,{action:'mode',mode:'manual'})
  room.command(0,{action:'vacate',seat:1})
  room.join('手机牌友',1);room.join('第三位',2)
  room.game=deal(0);room.round=1;room.changed()
  room.perform(0,{bid:3},{source:'真人'})
  await p.locator('.mine').first().waitFor()
  assert.equal(await p.locator('.leftRow').count(),0)
  // A legal spring: both opponents pass on every single.
  while(!room.game.result){
    const seat=room.game.turn
    room.perform(seat,{cards:seat===0?[room.game.hands[0][0]]:[]},{source:'真人',say:'我把最后的炸弹留到下局用。'})
  }
  await p.locator('.scores').waitFor()
  assert.equal(await p.locator('.scoreRow').count(),3)
  assert.equal(await p.locator('.scoreRow .left').count(),34)
  assert.equal(await p.locator('.scoreRow').getByText('已出完',{exact:true}).count(),1)
  for(const [width,height] of [[360,680],[390,840],[920,704],[1366,768],[1440,900]]){
    await p.setViewportSize({width,height})
    await shot('spring-'+width)
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert(await p.locator('.scoreRow').evaluateAll(rows=>rows.every(row=>row.scrollWidth<=row.clientWidth+1)))
    const bottom=await p.locator('.postLinks').boundingBox()
    const foot=await p.locator('.meBar').boundingBox()
    assert(bottom.y+bottom.height<foot.y,'controls overlap at '+width)
  }
  console.log('Settlement shows both complete hands on phone and desktop')
}finally{await browser.close();table.close()}
