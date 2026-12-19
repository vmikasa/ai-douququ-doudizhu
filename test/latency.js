// Measure game HTTP requests over a reused connection. No credentials or game data.
import {setTimeout as sleep} from 'node:timers/promises'
import {writeFileSync,mkdirSync} from 'node:fs'
async function ping(url){
  const start=performance.now()
  try{
    const response=await fetch(url+'/api',{method:'POST',headers:{'Content-Type':'application/json'},
      body:'{"action":"info"}',redirect:'error',signal:AbortSignal.timeout(5000)})
    const info=await response.json()
    if(!response.ok || info.local!==false || !info.providers?.length)throw Error('Unexpected game response')
    return Math.round((performance.now()-start)*10)/10
  }catch(e){return e.cause?.code||e.name}
}
const base='http://127.0.0.1:3738'
const host=await (await fetch('http://127.0.0.1:3737/api',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"action":"info"}'})).json()
const url=process.argv[2]||host.url
if(!url || !url.startsWith('https://'))throw Error('No HTTPS guest endpoint')
const rows=[]
for(let n=0;n<41;n++){
  const [local,publicMs]=await Promise.all([ping(base),ping(url)])
  rows.push({local,publicMs})
  await sleep(400)
}
function stats(key){
 const samples=rows.slice(1).map(x=>x[key]).filter(Number.isFinite).sort((a,b)=>a-b)
 const q=p=>samples[Math.ceil(samples.length*p)-1]
 return {cold:rows[0][key],count:samples.length,failed:40-samples.length,min:samples[0],median:q(.5),p95:q(.95),max:q(1),over1000:samples.filter(x=>x>=1000).length}
}
const summary={at:new Date(),endpoint:new URL(url).hostname,local:stats('local'),internet:stats('publicMs')}
console.log(JSON.stringify(summary))
mkdirSync('.test-output',{recursive:true})
writeFileSync('.test-output/latency-'+Date.now()+'.json',JSON.stringify({summary,rows},null,2))
