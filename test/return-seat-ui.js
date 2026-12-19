import assert from 'node:assert/strict'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {createTable} from '../lib/server.js'
import {deal} from '../lib/game.js'
const app=createTable({delay:30000})
for(const s of [app.house,app.guest]){
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
}
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
try{
  const desk=await browser.newPage()
  const phone=await browser.newPage({viewport:{width:390,height:820},isMobile:true,hasTouch:true})
  for(const page of [desk,phone])page.setDefaultTimeout(4500)
  const click=(p,a)=>p.locator('[data-do="'+a+'"]').first().click()
  await desk.goto('http://127.0.0.1:'+app.house.address().port)
  await desk.locator('[data-do=start]').waitFor()
  const r=[...app.rooms.values()][0]
  r.join('断线玩家',1);r.join('同桌',2)
  r.game=deal(1);r.round=1;r.seats[1].last-=60000;r.changed()
  r.command(0,{action:'rescue'})
  const g=r.game
  await phone.goto('http://127.0.0.1:'+app.guest.address().port+'/#'+r.id)
  await phone.getByText('本局已开始').waitFor()
  await click(phone,'returnSeat')
  await click(desk,'more')
  await click(desk,'helpReturn')
  await click(desk,'issueReturn')
  const code=await desk.locator('#seatCode').inputValue()
  assert.match(code,/^\d{10}$/)
  await phone.locator('[name=returnCode]').fill(code)
  await phone.locator('#returnForm button').click()
  await phone.locator('.mine').nth(16).waitFor()
  assert.equal(r.game,g)
  assert.equal(r.seats[1].driver.mode,'manual')
  // A temporary proxy failure must not erase the newly issued seat key.
  let transient=0
  await phone.route('**/api',route=>{
    const action=route.request().postDataJSON().action
    if(action==='state'&&transient<2){
      const status=[400,404][transient++]
      return route.fulfill({status,body:'Temporary relay fault'})
    }
    return route.continue()
  })
  await phone.reload()
  await phone.locator('[data-bid="3"]').click({timeout:9000})
  assert.equal(transient,2)
  await phone.locator('.mine').nth(19).waitFor()
  assert.equal(r.game.landlord,1)
  console.log('Verified mobile recovery from a fresh browser during bot takeover, reload, bidding.')
}finally{await browser.close();app.close()}
