// Manual VPS integration test only. No game, credentials or model traffic
// goes into the simulated interruption. Keep the production port untouched.
import {createServer,connect} from 'node:net'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {relayCommand,connectRelay} from '../lib/relay.js'
const cfg=JSON.parse(readFileSync('.data/vps.json','utf8'))
const remote=new URL(cfg.publicUrl).hostname
const port=13739
assert.notEqual(port,cfg.relayPort)
const links=new Set()
let disconnected=false,lease
const fake=createServer(s=>s.end('test-only'))
const bridge=createServer(socket=>{
  const upstream=connect({host:remote,port:cfg.sshPort||22})
  links.add(socket);links.add(upstream)
  for(const [a,b] of [[socket,upstream],[upstream,socket]]){
    a.on('data',bytes=>{if(!disconnected)b.write(bytes)})
    a.on('error',()=>{})
    a.on('close',()=>{if(!disconnected)b.destroy()})
  }
})
for(const srv of [bridge,fake]){
  srv.listen(0,'127.0.0.1')
  await once(srv,'listening')
}
const local=fake.address().port
const ssh=spawn('ssh.exe',['-T','-o','BatchMode=yes','-o','ExitOnForwardFailure=yes','-o','StrictHostKeyChecking=yes',
  '-o','ControlMaster=no','-o','ControlPath=none','-o','HostKeyAlias='+remote,
  '-p',String(bridge.address().port),'-R','127.0.0.1:'+port+':127.0.0.1:'+local,
  cfg.destination.split('@')[0]+'@127.0.0.1',relayCommand],{windowsHide:true,stdio:['pipe','pipe','pipe']})
ssh.stderr.on('data',x=>console.log(x.toString().slice(0,150)))
try{
  let received=''
  ssh.stdout.on('data',x=>{received+=x;if(received==='DDZ_READY\n')ssh.stdin.write('DDZ_PING\n')})
  for(let i=0;i<120&&ssh.exitCode==null&&!received.includes('DDZ_PONG');i++)await delay(100)
  assert(received.includes('DDZ_PONG'),'Initial handshake failed')
  disconnected=true
  const start=Date.now()
  console.log('Unresponsive SSH session simulated on dedicated test forward',port)
  await delay(21400)
  assert.equal(ssh.exitCode,null)
  let up=false
  lease=connectRelay({...cfg,relayPort:port,publicUrl:'https://isolated.example'},local,(_,ready)=>{up=ready})
  for(let i=0;i<150&&!up;i++)await delay(100)
  assert(up,'Cannot reuse port after dropped packets')
  console.log('Second session reused port with old client still open after',Date.now()-start,'ms')
  await delay(23200)
  assert(up,'Healthy session unexpectedly expired')
  console.log('Healthy heartbeat survived beyond timeout')
}finally{
  lease?.kill();ssh.kill()
  for(const link of links)link.destroy()
  bridge.close();fake.close()
}
