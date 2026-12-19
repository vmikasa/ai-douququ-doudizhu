import {spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
const home='http://127.0.0.1:'+(process.env.DDZ_PORT||3737)
const online=process.argv.includes('--online')
const status=async()=>{
  try{
    const res=await fetch(home+'/api',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"action":"info"}',signal:AbortSignal.timeout(1500)})
    const info=await res.json()
    if(info.local&&Array.isArray(info.providers))return info
  }catch{}
}
function open(){
  spawn('rundll32.exe',['url.dll,FileProtocolHandler',home],{windowsHide:true,stdio:'ignore'}).unref()
}
const running=await status()
if(running){
  open()
  if(online&&!running.url){
    console.log('本机牌桌已在运行，尚无公网地址。若未在连接隧道，请在页面右上角关闭本机服务后重试。')
    process.exitCode=1
  }
}else{
  const child=spawn(process.execPath,['server.js',...process.argv.slice(2).filter(s=>['--online','--cloudflare'].includes(s))],{stdio:'inherit'})
  child.on('exit',code=>process.exitCode=code||0)
  for(let i=0;i<25 && child.exitCode==null;i++){
    await sleep(250)
    if(await status()){open();break}
  }
}
