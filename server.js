import { spawn } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { once } from 'node:events'
import { createTable } from './lib/server.js'
import { connectRelay } from './lib/relay.js'
import { quickTunnel } from './lib/quick-tunnel.js'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const port=Number(process.env.DDZ_PORT||3737)
const remotePort=Number(process.env.DDZ_GUEST_PORT||3738)
const house='http://127.0.0.1:'+port
const guest='http://127.0.0.1:'+remotePort
let tunnel,stopping=false
const app=createTable({storage:'.data/replays',publicUrl:process.env.DDZ_PUBLIC_URL?.replace(/\/$/,'')||'',onStop:stop})
function stop() {
  if(stopping) return
  stopping=true
  tunnel?.kill()
  app.close()
  setTimeout(()=>process.exit(0),350).unref()
}
process.once('SIGINT',stop)
process.once('SIGTERM',stop)
async function open(server,port) {
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
}
try{
  await open(app.house,port)
  await open(app.guest,remotePort)
  console.log('房主入口',house)
  console.log('本机访客测试',guest)
  const networkChanged=(url,ready)=>{
    if(app.net.publicUrl===url&&app.net.relayReady===ready)return
    Object.assign(app.net,{publicUrl:url,relayReady:ready})
    for(const r of app.rooms.values())r.changed()
  }
  const online=process.argv.includes('--online')
  const vps=join(process.cwd(),'.data','vps.json')
  if(online&&existsSync(vps)&&!process.argv.includes('--cloudflare')){
    tunnel=connectRelay(JSON.parse(readFileSync(vps,'utf8')),remotePort,networkChanged)
  }else if(online) {
    networkChanged('',false)
    if(process.platform!=='win32'||process.arch!=='x64') throw Error('请自行转发访客端口，并设置 DDZ_PUBLIC_URL')
    const exe=join(process.cwd(),'.tools','cloudflared.exe')
    const digest='6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'
    if(!existsSync(exe)){
      mkdirSync('.tools',{recursive:true})
      console.log('正在下载 Cloudflare 临时隧道工具…')
      const download=spawn('curl.exe',['-fsSL','--max-time','150','--retry','2',
        'https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-windows-amd64.exe','-o',exe],{windowsHide:true})
      if((await once(download,'exit'))[0]!==0) throw Error('下载失败，请重试')
    }
    if(createHash('sha256').update(readFileSync(exe)).digest('hex')!==digest) throw Error('隧道工具校验失败，请重新下载')
    tunnel=quickTunnel(exe,guest,networkChanged)
  }
}catch(e){
  console.error(e.message)
  if(!app.guest.listening){app.close();process.exitCode=1}
}
