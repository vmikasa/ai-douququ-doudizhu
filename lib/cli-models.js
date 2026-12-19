import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { check } from './game.js'

const exec=promisify(execFile)
const safeId=id=>typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,119}$/.test(id)
const tiers=['none','minimal','low','medium','high','xhigh','max','ultra','persistent']

// Project just model choices. Codex's raw catalog also contains internal prompts.
export function parseCatalog(mode,stdout) {
  if(mode==='codex'){
    return JSON.parse(stdout).models.filter(m=>m.visibility==='list'&&safeId(m.slug)).map(m=>{
      const levels=(m.supported_reasoning_levels||[]).map(l=>l.effort).filter(e=>tiers.includes(e))
      return {id:m.slug,name:m.display_name||m.slug,levels,
        preset:levels.includes(m.default_reasoning_level)?m.default_reasoning_level:''}
    })
  }
  const groups=new Map()
  for(const raw of stdout.split(/\r?\n/)){
    const [id,label]=raw.trim().split(/\t+/)
    if(!safeId(id)||!label)continue
    // agy models emits a distinct selectable ID for each available effort.
    const match=label.match(/^(.+) \(([a-z]+)\)$/i)
    const level=match?.[2].toLowerCase()
    if(tiers.includes(level)&&id.endsWith('-'+level)){
      const base=id.slice(0,-level.length-1)
      if(!groups.has(base))groups.set(base,{id:base,name:match[1],levels:[],preset:level})
      const row=groups.get(base)
      if(!row.levels.includes(level))row.levels.push(level)
      if(level==='medium')row.preset=level
    }else groups.set(id,{id,name:label,levels:[],preset:''})
  }
  for(const row of groups.values())row.levels.sort((a,b)=>tiers.indexOf(a)-tiers.indexOf(b))
  return [...groups.values()]
}

async function readCLI(mode){
  const args=mode==='codex'?['debug','models']:['models']
  const {stdout}=await exec(mode,args,{windowsHide:true,timeout:20000,maxBuffer:8*1024*1024})
  return stdout
}

export function createCatalog(read=readCLI){
  const cache=new Map(),pending=new Map()
  async function list(mode,refresh=false) {
    check(mode==='codex'||mode==='agy','请选择本机牌手')
    const last=cache.get(mode)
    if(!refresh&&last?.expires>Date.now())return last.rows
    if(pending.has(mode))return pending.get(mode)
    const task=read(mode).then(raw=>{
      const rows=parseCatalog(mode,raw)
      check(rows.length,'没有可选模型')
      cache.set(mode,{rows,expires:Date.now()+600000})
      return rows
    }).catch(()=>{throw Error('暂时读不到模型，请检查本机命令行的安装和登录状态。')})
      .finally(()=>pending.delete(mode))
    pending.set(mode,task)
    return task
  }
  function select({mode,model,effort}){
    if(!model&&!effort)return {mode}
    const row=cache.get(mode)?.rows.find(m=>m.id===model)
    check(row,'请重新加载并选择可用模型')
    if(!row.levels.length){
      check(!effort,'该模型不支持单独设置思考强度')
      return {mode,model}
    }
    check(row.levels.includes(effort),'请选择该模型支持的思考强度')
    return {mode,model,effort}
  }
  return {list,select}
}

export const cliCatalog=createCatalog()

export function modelArgs({mode,model,effort}){
  if(!model)return []
  if(mode==='codex')return ['--model',model,...(effort?['-c','model_reasoning_effort='+JSON.stringify(effort)]:[])]
  return effort?['--model',model+'-'+effort,'--effort',effort]:['--model',model]
}
