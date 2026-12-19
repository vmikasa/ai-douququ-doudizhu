import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync, renameSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { Room,active,token } from './room.js'
import { check } from './game.js'
import { providers } from './agents.js'
import { cliCatalog } from './cli-models.js'
import {routerModels} from './api-effort.js'

const files=new Map(Object.entries({'/':'index.html','/app.js':'app.js','/api-effort.js':'api-effort.js','/preferences.js':'preferences.js','/style.css':'style.css','/art.js':'art.js','/moments.js':'moments.js','/icon.svg':'icon.svg'}))
const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'}
const summary=({id,date,round,players,result})=>({id,date,round,players,result})

// A guest can lose page storage while retaining this browser's cookie.
// Scope it to this room and origin. It is never accepted by host routes.
function returnCookie(req,res,room){
  const origin=req.headers.origin
  const name='ddz-return-'+room.id
  const cookie=req.headers.cookie?.split(/;\s*/).find(part=>part.startsWith(name+'='))?.slice(name.length+1)
  const secure=origin?.startsWith('https://')
  const allowed=secure||/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)
  function set(value,seconds){
    if(allowed)res.setHeader('Set-Cookie',name+'='+value+'; Path=/api; HttpOnly; SameSite=Strict; Max-Age='+seconds+(secure?'; Secure':''))
  }
  return {
    owner(){
      if(!allowed||!cookie)return
      return room.seats.find((p,i)=>i>0&&p?.token&&p.resume?.origin===origin&&p.resume.id===cookie)
    },
    remember(p){
      if(!allowed||!p?.token)return
      if(!p.resume||p.resume.origin!==origin)p.resume={id:token(),origin}
      if(p.resume.id!==cookie||Date.now()-p.resume.issued>3600000){
        p.resume.issued=Date.now()
        set(p.resume.id,86400)
      }
    },
    clear(){set('',0)}
  }
}
export function createTable({storage,delay,publicUrl='',onStop,catalog=cliCatalog}={}) {
  const rooms=new Map()
  const net={publicUrl}
  const records=new Map()
  if(storage){
    mkdirSync(storage,{recursive:true})
    for(const f of readdirSync(storage).filter(f=>/^[a-f0-9]{40}\.json$/.test(f))){
      try {const rec=JSON.parse(readFileSync(join(storage,f),'utf8')); records.set(rec.id,summary(rec))} catch {}
    }
  }
  function save(record){
    if(!storage) return
    const dest=join(storage,record.id+'.json')
    writeFileSync(dest+'.tmp',JSON.stringify(record))
    renameSync(dest+'.tmp',dest)
    records.set(record.id,summary(record))
  }
  function endpoint(local) {
    return createServer(async(req,res)=>{
      res.setHeader('Cache-Control','no-store')
      res.setHeader('X-Content-Type-Options','nosniff')
      res.setHeader('Referrer-Policy','no-referrer')
      res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
      const send=(data,status=200)=>{
        res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
        res.end(JSON.stringify(data))
      }
      try {
        const host=req.headers.host
        if(local) check(['localhost','127.0.0.1'].some(x=>x+':'+req.socket.localPort===host),'仅限本机')
        const path=req.url.split('?')[0]
        if(req.method==='GET' && files.has(path)){
          const file=files.get(path)
          const data=readFileSync(new URL('../public/'+file,import.meta.url))
          res.writeHead(200,{'Content-Type':types[file.split('.').pop()]+'; charset=utf-8'})
          return res.end(data)
        }
        if(path!=='/api'||req.method!=='POST')return send({error:'页面不存在'},404)
        check(req.headers['content-type']==='application/json','请求格式错误')
        if(req.headers.origin) check(['http://'+host,'https://'+host].includes(req.headers.origin),'来源无效')
        let raw=''
        req.setEncoding('utf8')
        for await(const part of req){raw+=part;check(raw.length<8192,'请求过长')}
        const b=JSON.parse(raw)
        const {action,room,secret}=b
        const r=rooms.get(room)
        if(action==='info') return send({local,apiEfforts:true,providers:Object.keys(providers).filter(k=>local||k!=='自定义'),
          ...(local?{url:net.publicUrl,relayReady:net.relayReady,customId:providers.自定义?createHash('sha256').update(providers.自定义).digest('hex'):undefined}:{})})
        if(action==='new'){
          check(local,'请通过邀请链接加入')
          if(r&&secret===r.seats[0].token){
            check(!active(r.game),'请在本局结束后换房')
            r.dissolve()
            rooms.delete(room)
          }
          check(rooms.size<60,'房间数已达上限')
          const table=new Room(b.name,save,delay,catalog,b.botNames)
          rooms.set(table.id,table)
          return send({room:table.id,secret:table.seats[0].token})
        }
        if(action==='stop'){
          check(local&&onStop,'仅限本机控制')
          send({ok:true})
          setTimeout(onStop,100)
          return
        }
        if(action==='library'&&local) return send([...records.values()].sort((a,b)=>b.date-a.date))
        if(action==='record'&&local&&records.has(b.id)&&/^[a-f0-9]{40}$/.test(b.id))
          return send(JSON.parse(readFileSync(join(storage,b.id+'.json'),'utf8')))
        if(!r) return send({error:'邀请无效或房间已关闭'},404)
        const backup=local?null:returnCookie(req,res,r)
        if(action==='resume'){
          const owner=backup?.owner()
          return send(owner?{room:r.id,secret:owner.token}:{})
        }
        if(action==='preview')return send({seats:r.seats.map(s=>s?.name||null),running:!!active(r.game)})
        if(action==='join'){
          const key=r.join(b.name,b.seat)
          backup?.remember(r.seats.find(p=>p?.token===key))
          return send({room:r.id,secret:key})
        }
        if(local && ['observe','pick','answer','react','consultReply','memorize'].includes(action))return send(r.linked(b))
        const i=r.auth(secret,local)
        if(action==='routerModels')return send({levels:await routerModels()})
        if(action==='mode'&&b.mode==='api'&&b.provider==='OpenRouter'&&b.effort){
          await routerModels()
          r.auth(secret,local)
        }
        if(action==='models'){
          check(local&&i===0,'仅房主可查看本机模型')
          return send(await catalog.list(b.mode,b.refresh===true))
        }
        if(action==='memory'){
          const hand=r.seats[i].history.find(h=>h.局号===b.round)
          check(hand,'当前座位没有这局的记忆')
          return send(r.seats[i].counsel.memory(hand))
        }
        if(action==='pastChat'){
          const log=r.publicChats.find(c=>c.round===b.round)
          check(log,'找不到这局的公屏')
          return send(log)
        }
        if(action==='trace'){
          const item=r.traces.get(b.step)
          check(r.game&&b.round===r.round&&item?.owner===secret,'本手没有可查看的模型返回内容')
          return send({text:item.text})
        }
        if(action==='library'||action==='record') {
          const saved=r.records.filter(x=>x.members.includes(secret)).map(x=>x.record)
          if(action==='library')return send(saved.map(summary))
          const rec=saved.find(x=>x.id===b.id)
          check(rec,'只有参局者能查看已结束的牌局')
          return send(rec)
        }
        if(action==='state'&&b.rev===r.rev){
          check(r.waiters.size<16,'打开的窗口过多')
          await new Promise(done=>{
            const wake=()=>{clearTimeout(timer);r.waiters.delete(wake);res.off('close',wake);done()}
            const timer=setTimeout(wake,13000)
            r.waiters.add(wake)
            res.once('close',wake)
          })
          if(res.destroyed) return
          r.auth(secret,local)
        } else if(action!=='state'){
          r.command(i,b)
          if(action==='leave'){backup?.clear();return send({ok:true})}
        }
        if(action==='state')backup?.remember(r.seats[i])
        const driver=r.seats[0].driver
        const bridge=local && i===0 && driver.mode==='link' ?
          {helper:fileURLToPath(new URL('../agent.js',import.meta.url)),ticket:driver.ticket} : undefined
        return send({...r.view(i),serverTime:Date.now(),bridge,...(local&&i===0?{url:net.publicUrl,relayReady:net.relayReady}:{})})
      } catch(e) {
        if(!res.headersSent)send({error:e.constructor===Error&&!e.code?e.message:'请求无效'},400)
      }
    })
  }
  const house=endpoint(true),guest=endpoint(false)
  const sweep=setInterval(()=>{
    for(const [id,r] of rooms) if(Date.now()-Math.max(r.updated,...r.seats.map(s=>s?.last||0))>86400000) {
      r.cancel();rooms.delete(id)
    }
  },60000)
  sweep.unref()
  function close() {
    clearInterval(sweep)
    for(const r of rooms.values()){r.cancel(); for(const wake of r.waiters)wake()}
    for(const s of [house,guest]){s.close();s.closeAllConnections()}
  }
  return {house,guest,rooms,net,close}
}
