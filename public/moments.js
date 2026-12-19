// Rebuild from snapshots so downloaded and older replays work identically.
// A message belongs to the last completed step; step 0 uses the initial deal.
const rank=id=>id==='BJ'?'大王':id==='LJ'?'小王':id.slice(1)
export function compareClaim(msg,hand){
  if(!Array.isArray(hand)||!hand.every(id=>typeof id==='string'))return null
  const t=msg.text.trim().split(/[，,。！!；;、]/,1)[0].replace(/\s/g,'')
  const ranks=hand.map(rank)
  const counts=new Map()
  for(const r of ranks)counts.set(r,(counts.get(r)||0)+1)
  const four=[...counts].find(([,n])=>n===4)?.[0]
  const jokers=ranks.filter(r=>r.endsWith('王'))
  const pair=[...counts].find(([,n])=>n>=2)?.[0]
  const rocket=jokers.length===2
  const result=(different,detail)=>({different,detail})
  // Narrow, first-person claims only. Avoid questions, quotations and reports
  // about other players. A mismatch alone cannot establish intent.
  if(/[?？吗么]|你|他|她|说|听|「|」|如果|要是|有没有|是不是|可能|猜|[不没]信/.test(t))return null
  if(/(?:没|没有|无)(?:有|了|什么|带)?王炸/.test(t))
    return result(rocket,rocket?'当时大小王都在手里':'当时没有王炸')
  if(/(?:没|没有|无)(?:有|了|什么|带|留|一个)?炸|炸弹?都?没了/.test(t)){
    return result(!!four||rocket,four?'当时握着四张 '+four:rocket?'当时握着王炸':'当时没有炸弹或王炸')
  }
  if(/没(?:有|了|什么)?[大儿小]?王/.test(t)){
    const specific=t.includes('大王')?'大王':t.includes('小王')?'小王':null
    const found=specific?jokers.includes(specific):!!jokers.length
    return result(found,jokers.length?'当时手里有'+jokers.join('和'):'当时手里没有王')
  }
  if(/没(?:有|了|什么)?对子/.test(t))return result(!!pair,pair?'当时至少有一对 '+pair:'当时没有对子')
  if(/我(?:手上|手里|这把|这儿)?(?:真|还真)?有(?:个|一[手个])?王炸/.test(t))
    return result(!rocket,rocket?'当时大小王都在手里':'当时没有王炸')
  if(/我(?:手上|手里|这把)?(?:真|还真)?有(?:个|一[手个])?炸/.test(t))
    return result(!four&&!rocket,four?'当时握着四张 '+four:rocket?'当时握着王炸':'当时没有炸弹或王炸')
  const amount=t.match(/(?:只剩|还剩|我剩|我就剩|我就)([0-9]{1,2}|一|二|两|三|四|五|六|七|八|九|十)张(?![0-9JQKA王])/)
  if(amount){
    const n=amount[1]==='两'?2:Number(amount[1])||'零一二三四五六七八九十'.indexOf(amount[1])
    return result(hand.length!==n,'当时手里有 '+hand.length+' 张牌')
  }
  return null
}
export function quoteAt(rec,index){
  const msg=rec.chat?.[index]
  if(!msg||!Number.isInteger(msg.step)||msg.step<0||msg.step>rec.events.length)return null
  const hands=msg.step?rec.events[msg.step-1].hands:rec.initial
  const claim=compareClaim(msg,hands[msg.seat])
  return {index,step:msg.step,seat:msg.seat,said:msg.text,claim,
    title:claim?.different?'说法与手牌不符':claim?'说法与手牌吻合':msg.aside?'场外接话':'公屏发言'}
}
export function highlights(rec){
  const list=[]
  for(let n=0;n<(rec.chat?.length||0);n++){
    const m=quoteAt(rec,n)
    if(m?.claim?.different)list.push(m)
  }
  rec.events.forEach((e,i)=>{
    const step=i+1
    if(e.type==='play'&&/炸/.test(e.label))list.push({step,seat:e.seat,title:e.label})
    if(e.pauseMs>0)list.push({step,seat:e.seat,title:'主动等了 '+(e.pauseMs/1000).toFixed(1)+' 秒'})
    if(step===rec.events.length)list.push({step,seat:e.seat,title:rec.result.spring||'最后一手'})
  })
  return list.sort((a,b)=>a.step-b.step)
}
