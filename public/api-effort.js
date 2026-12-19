// Shared by the settings form and the server. Empty effort means omit the
// parameter, not "none". Only match known text models and dated snapshots.
const normal=['low','medium','high']
const extended=['none',...normal,'xhigh']
const maximum=[...extended,'max']
export const routerEfforts=['none','minimal',...normal,'xhigh','max']

function openAI(id){
  if(/^gpt-5(?:-mini|-nano)?$/.test(id))return ['minimal',...normal]
  if(id==='gpt-5.1')return ['none',...normal]
  if(/^gpt-5\.(?:2|4(?:-mini|-nano)?|5)$/.test(id))return extended
  if(/^gpt-(?:5\.6(?:-sol)?|6-(?:sol|luna)|6\.1-terra)$/.test(id))return maximum
  if(/^gpt-6(?:(?:\.[23])?-astra|\.[12]-sol)$/.test(id))return maximum.slice(1)
  if(/^o(?:1|3|3-mini|4-mini)$/.test(id))return normal
  return []
}
function gemini(id){
  if(id==='gemini-helium')return ['minimal',...normal,'xhigh']
  if(/^gemini-4-(neon|hydrogen)$/.test(id))return [...normal,'xhigh']
  if(id==='gemini-4-carbon'||id==='gemini-3.1-pro')return normal
  if(id==='gemini-3-pro')return ['low','high']
  if(/^gemini-3(?:\.[15])?-flash(?:-lite)?$/.test(id))return ['minimal',...normal]
  if(id==='gemini-2.5-pro')return normal
  if(/^gemini-2\.5-flash(?:-lite)?$/.test(id))return ['none',...normal]
  return []
}
export function apiLevels(provider,model,router){
  const name=(model||'').trim()
  if(!name)return []
  if(provider==='OpenRouter')return router&&Object.hasOwn(router,name)?router[name]:[]
  const id=name.toLowerCase().replace(/-\d{4}-\d\d-\d\d$/,'')
  if(provider==='OpenAI')return openAI(id)
  if(provider==='DeepSeek'&&/^deepseek-(flash|v4-flash(?:-vision-exp)?|v4-pro)$/.test(id))
    return ['none','low','high','max']
  if(provider==='Gemini')return gemini(id.replace(/-preview(-\d\d-\d\d)?$/,''))
  // A custom endpoint can remap model IDs. Let its operator opt in.
  if(provider==='自定义')return routerEfforts
  return []
}
