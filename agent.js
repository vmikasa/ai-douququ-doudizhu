// The local seat owner delegates a single room to this helper.
import {setTimeout as sleep} from 'node:timers/promises'
const [key,step,choice,reason,say='',pause,note1,note2]=process.argv.slice(2)
async function main(){
  if(!/^\d{1,5}-[a-f0-9]{40}-[a-f0-9]{40}$/.test(key))throw Error('请从“已有会话”复制本桌命令')
  const [port,room,ticket]=key.split('-')
  const act=step!==undefined
  const data=step==='answer'?{action:'answer',discussion:choice,answer:reason}:
    step==='memorize'?{action:'memorize',memory:choice,summary:reason||''}:
    step==='consult'?{action:'consultReply',consultation:choice,answer:reason||''}:
    step==='react'?{action:'react',reaction:choice,say:reason||''}:
    {action:act?'pick':'observe',step:step?.includes('-')?step:Number(step),choice:Number(choice),reason,say,waitMs:Number(pause),
      impressions:[{seat:1,text:note1},{seat:2,text:note2}]}
  const until=Date.now()+20000
  for(;;){
    const res=await fetch('http://127.0.0.1:'+port+'/api',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(5000),
      body:JSON.stringify({room,ticket,...data})})
    const json=await res.json()
    if(!res.ok)throw Error(json.error)
    if(!json.waiting || Date.now()>until){console.log(JSON.stringify(json));return}
    await sleep(1200)
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
