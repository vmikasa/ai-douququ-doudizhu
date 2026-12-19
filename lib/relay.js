import {spawn} from 'node:child_process'

// Only this SSH session owns the remote loopback forward. A client-side
// keepalive alone leaves that port bound after a network black hole.
export const relayCommand=`exec bash -c '
session=$PPID
printf "DDZ_READY\\n"
while :; do
  IFS= read -r -t 20 beat
  status=$?
  if (( status > 128 )); then break; fi
  if (( status != 0 )) || [[ "$beat" != "DDZ_PING" ]]; then exit; fi
  printf "DDZ_PONG\\n"
done
# A disconnected SSH server can keep waiting for channel close. End only
# this specific, non-multiplexed SSH session, never the SSH listener.
if [[ "$PPID" == "$session" && "$session" -gt 1 && -r /proc/$session/comm ]]; then
  case "$(< /proc/$session/comm)" in
    sshd|sshd-session) kill -TERM "$session" ;;
  esac
fi
'`

export function connectRelay(config,guestPort,onStatus){
  const {destination,publicUrl,relayPort=13738,sshPort=22}=config
  if(!/^[a-zA-Z0-9_][a-zA-Z0-9_@.-]*$/.test(destination)||
      !/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(publicUrl)||
      ![relayPort,sshPort,guestPort].every(p=>Number.isInteger(p)&&p>0&&p<=65535))
    throw Error('请检查 .data/vps.json 的目标、端口和 HTTPS 入口')
  const args=['-T','-p',String(sshPort),'-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ExitOnForwardFailure=yes','-o','ConnectTimeout=9','-o','ServerAliveInterval=6',
    '-o','ControlPath=none','-o','ControlMaster=no',
    '-o','ServerAliveCountMax=3','-o','ForwardAgent=no','-o','ForwardX11=no',
    '-R','127.0.0.1:'+relayPort+':127.0.0.1:'+guestPort,destination,
    relayCommand]
  let child,timer,closed=false,retry=1500
  function connect(){
    if(closed)return
    child=spawn(process.platform==='win32'?'ssh.exe':'ssh',args,{windowsHide:true,stdio:['pipe','pipe','pipe']})
    child.stdin.on('error',()=>{})
    child.stdout.setEncoding('utf8')
    let response='',ready=false,lastSeen=Date.now()
    const current=child
    const heartbeat=setInterval(()=>{
      if(Date.now()-lastSeen>24000){
        current.kill()
        return
      }
      if(ready&&current.stdin.writable)current.stdin.write('DDZ_PING\n')
    },4000)
    child.stdout.on('data',chunk=>{
      if(closed)return
      const lines=(response+chunk).split('\n')
      response=lines.pop().slice(-256)
      for(const line of lines){
        if(line.trim()==='DDZ_PONG')lastSeen=Date.now()
        if(ready||line.trim()!=='DDZ_READY')continue
        ready=true
        lastSeen=Date.now()
        retry=1500
        current.stdin.write('DDZ_PING\n')
        onStatus(publicUrl,true)
        console.log('访客入口',publicUrl)
      }
    })
    child.stderr.on('data',chunk=>console.error('SSH',chunk.toString().trim().slice(0,240)))
    child.on('error',err=>console.error('SSH',err.message))
    child.on('close',()=>{
      clearInterval(heartbeat)
      if(closed)return
      onStatus(publicUrl,false)
      console.log('访客入口断开，'+(retry/1000)+' 秒后重试，本机牌局保留。')
      timer=setTimeout(connect,retry)
      retry=Math.min(12000,retry*2)
    })
  }
  onStatus(publicUrl,false)
  connect()
  return {kill(){
    closed=true
    clearTimeout(timer)
    child?.stdin.end()
    child?.kill()
  }}
}
