import {routerEfforts} from '../public/api-effort.js'

// Only the fixed public catalog is requested. No model key or table data.
export function routerCatalog(rows){
  const entries=[]
  for(const {id,reasoning} of rows){
    if(typeof id!=='string'||!/^[\w./:@+-]{1,100}$/.test(id))continue
    const list=reasoning?.supported_efforts
    if(list!==null&&!Array.isArray(list))continue
    const levels=routerEfforts.filter(e=>(!list||list.includes(e))&&!(e==='none'&&reasoning.mandatory))
    entries.push([id,levels])
  }
  return Object.fromEntries(entries)
}

export let catalog
let loading,expires=0
export async function routerModels(){
  if(Date.now()<expires)return catalog
  if(!loading)loading=(async()=>{
    try{
      const res=await fetch('https://openrouter.ai/api/v1/models',{redirect:'error',signal:AbortSignal.timeout(6500)})
      if(!res.ok)throw Error('Unavailable')
      const data=routerCatalog((await res.json()).data)
      if(!Object.keys(data).length)throw Error('No metadata')
      catalog=data
      expires=Date.now()+600000
    }catch{
      expires=Date.now()+30000
    }finally{loading=null}
    return catalog
  })()
  return loading
}

export function effortParams({provider,effort,showTrace}){
  if(provider==='DeepSeek'){
    if(effort==='none')return {thinking:{type:'disabled'}}
    if(effort)return {thinking:{type:'enabled'},reasoning_effort:effort}
    if(showTrace)return {thinking:{type:'enabled'}}
  }
  if(!effort)return {}
  return provider==='OpenRouter'?{reasoning:{effort}}:{reasoning_effort:effort}
}
