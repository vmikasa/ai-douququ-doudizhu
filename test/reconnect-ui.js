import assert from 'node:assert/strict'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {createTable} from '../lib/server.js'
import {deal} from '../lib/game.js'
const table=createTable({delay:60000,publicUrl:'https://first.trycloudflare.com'})
for(const s of [table.house,table.guest]){
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
}
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
try{
  const desk=await browser.newPage()
  const phone=await browser.newPage({viewport:{width:360,height:740},hasTouch:true,isMobile:true})
  const errors=[]
  for(const p of [desk,phone]){
    p.setDefaultTimeout(7500)
    p.on('pageerror',err=>errors.push(err.message))
  }
  await desk.goto('http://127.0.0.1:'+table.house.address().port)
  await desk.locator('[data-do=start]').waitFor()
  const r=[...table.rooms.values()][0]
  const link='http://127.0.0.1:'+table.guest.address().port+'/#'+r.id
  await phone.goto(link)
  await phone.locator('[name=nick]').fill('小满')
  await phone.locator('#joinForm button').click()
  await phone.locator('[data-do=mode]').first().waitFor()
  r.join('同桌',2)
  r.game=deal(1);r.round=1;r.changed()
  await phone.locator('[data-bid="3"]').waitFor()
  const clock=r.clock,hand=r.game.hands[1].slice(),tag=r.seats[1].tag
  const ctx=phone.context()
  await ctx.setOffline(true)
  await phone.locator('[data-do=reconnect]').waitFor()
  r.seats[1].last-=60000
  r.command(0,{action:'rescue'})
  assert.equal(r.seats[1].driver.mode,'local')
  await ctx.setOffline(false)
  await phone.locator('[data-bid="3"]').waitFor()
  await phone.locator('[data-do=reconnect]').waitFor({state:'hidden'})
  await phone.getByText('已回到原座位，临时代打已结束').waitFor()
  assert.equal(r.seats[1].driver.mode,'manual')
  assert.equal(r.clock,clock)
  assert.deepEqual(r.game.hands[1],hand)
  // Losing the localStorage entry alone still leaves the independent cookie.
  await phone.evaluate(id=>localStorage.removeItem('seat-'+id),r.id)
  await phone.reload()
  await phone.locator('[data-bid="3"]').waitFor()
  assert.equal(r.seats[1].tag,tag)
  const visitor=await browser.newPage()
  await visitor.goto(link)
  await visitor.getByText('本局已开始').waitFor()
  assert.equal(await visitor.locator('.mine').count(),0)
  // A stalled old state request must not delay the first new state after resume.
  await ctx.setOffline(true)
  await phone.locator('[data-do=reconnect]').waitFor()
  r.command(2,{action:'chat',round:1,text:'还在吗？'})
  await ctx.setOffline(false)
  await phone.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))
  await phone.locator('.bubble').filter({hasText:'还在吗？'}).waitFor({timeout:4500})
  assert.equal(r.clock,clock)
  await phone.locator('[data-bid="3"]').click()
  await phone.locator('.mine').nth(19).waitFor()
  assert.equal(r.game.landlord,1)
  await desk.locator('header [data-do=invite]').click()
  Object.assign(table.net,{relayReady:false,publicUrl:''});r.changed()
  await desk.getByText('正在恢复联机入口',{exact:false}).waitFor()
  assert(!(await desk.locator('[data-do=copy]').isEnabled()))
  Object.assign(table.net,{relayReady:true,publicUrl:'https://new.trycloudflare.com'});r.changed()
  await desk.getByText('临时网址变了',{exact:false}).waitFor()
  assert.equal(await desk.locator('#url').inputValue(),table.net.publicUrl+'/#'+r.id)
  assert.deepEqual(errors,[])
  console.log('Offline and online, automatic control return, browser credential recovery, isolation, restored polling and changed invitations passed')
}finally{await browser.close();table.close()}
