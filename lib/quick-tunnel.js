import {spawn} from 'node:child_process'

// Let cloudflared reconnect to its existing hostname first. A new process
// will normally register a different hostname, but the table stays alive.
export function quickTunnel(exe,guest,onStatus,{launch=spawn,retryMs=2000,timeoutMs=90000}={}){
  let child,retryTimer,watchdog,stopped=false,backoff=retryMs
  const start=()=>{
    if(stopped)return
    onStatus('',false)
    const proc=child=launch(exe,['tunnel','--no-autoupdate','--protocol','http2','--url',guest],
      {windowsHide:true,stdio:['ignore','pipe','pipe']})
    let url='',connected=false,ready=false
    const watch=()=>{
      if(!watchdog)watchdog=setTimeout(()=>{if(!stopped&&proc===child)proc.kill()},timeoutMs)
    }
    watch()
    function line(s){
      if(stopped||proc!==child)return
      const host=s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)?.[0]
      if(host)url=host
      if(/Registered tunnel connection/i.test(s))connected=true
      else if(/Retrying connection|Connection terminated|Unregistered tunnel connection|failed to serve tunnel connection/i.test(s))connected=false
      if(!connected&&ready){
        ready=false
        onStatus('',false)
        watch()
      }
      if(connected&&url&&!ready){
        clearTimeout(watchdog)
        watchdog=null
        backoff=retryMs
        ready=true
        onStatus(url,true)
        console.log('访客入口',url)
      }
    }
    for(const stream of [proc.stderr,proc.stdout]){
      let tail=''
      stream.setEncoding('utf8')
      stream.on('data',chunk=>{
        const lines=(tail+chunk).split('\n')
        tail=lines.pop().slice(-4096)
        for(const s of lines)line(s)
      })
    }
    proc.on('error',err=>console.error('临时隧道未启动',err.message))
    proc.on('close',()=>{
      clearTimeout(watchdog)
      watchdog=null
      if(stopped)return
      onStatus('',false)
      console.log('临时隧道已断开，保留原桌并重新连接。')
      retryTimer=setTimeout(start,backoff)
      backoff=Math.min(30000,backoff*2)
    })
  }
  start()
  return {kill(){
    stopped=true
    clearTimeout(watchdog)
    clearTimeout(retryTimer)
    child?.kill()
  }}
}
