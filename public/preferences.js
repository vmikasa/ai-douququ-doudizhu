// Profiles are scoped to this origin and browser. Never store a room token,
// private discussion, live driver object or plaintext API key in a profile.
const prefix='ddz-profile-v1-'
export function profile(slot){
  try{return JSON.parse(localStorage.getItem(prefix+slot))||{}}catch{return {}}
}
export function rememberName(slot,name){
  localStorage.setItem(prefix+slot,JSON.stringify({...profile(slot),name}))
}
export function rememberDriver(slot,driver){
  const {mode,assist,reminders,provider,model,effort,showTrace,pause,interrupt}=driver
  if(!['local','api','codex','agy'].includes(mode))return
  const data=profile(slot)
  data[mode]={mode,assist,reminders,provider,model,effort,showTrace,pause,interrupt}
  data.preferred=mode
  localStorage.setItem(prefix+slot,JSON.stringify(data))
}

let db
let keys=new Set()
const bytes=s=>new TextEncoder().encode(s)
function transaction(write,makeRequest){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('credentials',write?'readwrite':'readonly')
    const req=makeRequest(tx.objectStore('credentials'))
    tx.oncomplete=()=>resolve(req?.result)
    tx.onabort=()=>reject(Error('浏览器无法更新已保存的密钥'))
  })
}
export async function openVault(){
  if(!globalThis.isSecureContext||!crypto.subtle)return
  try{
    db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('ddz-credentials',1)
      req.onupgradeneeded=()=>req.result.createObjectStore('credentials')
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(req.error)
    })
    keys=new Set(await transaction(false,store=>store.getAllKeys()))
  }catch{db=null}
}
export const canStore=()=>!!db
export const hasKey=id=>!!db&&keys.has(id)
export const hasSavedKeys=slot=>[...keys].some(id=>id.startsWith(slot+'/'))
export async function saveKey(id,value){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(id)},key,bytes(value))
  await transaction(true,store=>store.put({iv,key,data},id))
  keys.add(id)
}
export async function readKey(id){
  try{
    const {key,iv,data}=await transaction(false,store=>store.get(id))
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:bytes(id)},key,data)
    return new TextDecoder().decode(plain)
  }catch{
    keys.delete(id)
    throw Error('这份密钥已失效，请重新打开设置并输入 API Key')
  }
}
export async function forgetKey(id){
  await transaction(true,store=>store.delete(id))
  keys.delete(id)
}
export async function forgetProfile(slot){
  if(!db)throw Error('无法访问密钥存储，请通过浏览器清除此网站的数据')
  const range=IDBKeyRange.bound(slot+'/',slot+'/\uffff')
  await transaction(true,store=>store.delete(range))
  for(const id of keys)if(id.startsWith(slot+'/'))keys.delete(id)
  localStorage.removeItem(prefix+slot)
}
