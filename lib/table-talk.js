// These judgments are private to a player. Identity is tied to a participant,
// never to their seat number or display name.
export const emptyStats=()=>({games:0,wins:0,lord:0,lordWins:0,bombs:0,streak:0})
export function tally(stats,g,i){
  const won=g.result.delta[i]>0
  stats.games++
  if(won)stats.wins++
  if(g.landlord===i){stats.lord++;if(won)stats.lordWins++}
  stats.bombs+=g.events.filter(e=>e.seat===i&&e.type==='play'&&/炸/.test(e.label)).length
  const direction=won?1:-1
  stats.streak=(Math.sign(stats.streak)===direction?stats.streak:0)+direction
}

export function readTable(owner,seats){
  return seats.flatMap((p,seat)=>{
    const note=p&&owner.reads.get(p.tag)
    return note?[{seat,name:p.name,...note}]:[]
  })
}

export function updateReads(owner,seats,items,round,step,source){
  if(!Array.isArray(items))return
  for(const item of items.slice(0,2)){
    const p=Number.isInteger(item?.seat)&&seats[item.seat]
    if(!p||p===owner||typeof item.text!=='string')continue
    const text=Array.from(item.text.trim()).slice(0,120).join('')
    if(text&&owner.reads.get(p.tag)?.text!==text)owner.reads.set(p.tag,{text,round,step,source})
  }
}

export function limitWait(value,remaining){
  if(!Number.isFinite(value)||!Number.isFinite(remaining))return 0
  return Math.max(0,Math.floor(Math.min(10000,remaining-300,value)))
}

// Built-in judgments use public evidence only. No inspection of other hands.
export function localReads(d){
  const notes=[]
  for(const seat of [0,1,2]){
    if(seat===d.seat)continue
    const past=d.previous?.at(-1)
    const line=d.chat.findLast(m=>m.seat===seat&&/没炸|没王|没大|不信|管不了/.test(m.text))
    const turns=d.history.filter(h=>h[1]===seat)
    const bombs=turns.filter(h=>/炸/.test(h[2]))
    const passes=turns.filter(h=>h[2]==='不出')
    let text=''
    if(line&&bombs.some(h=>h[0]>line.step)&&/没炸/.test(line.text))
      text='说过没炸，后来却出了炸弹。下回他说手里没牌，我要多留个心眼。'
    else if(bombs.length)text='已经出了 '+bombs.length+' 次炸弹，抢牌权挺果断。'
    else if(line)text='主动喊「'+line.text.slice(0,30)+'」，可能在引我交大牌。'
    else if(turns.some(h=>h[2]==='叫 3 分'))text='直接叫满三分，我猜他愿意冒险争地主。'
    else if(passes.length>=3&&passes.length*2>=turns.length)text='好几次让过，可能在攒牌。别急着把好牌全交了。'
    else if(turns.some(h=>h[4]>=8000))text='有一手等了好几秒。也许难选，也可能只是网络慢。'
    else if(turns.some(h=>/顺子|飞机|连对/.test(h[2])))text='会抓住机会走长牌，得留意他还剩几手。'
    else if(past?.玩家[seat]?.席位标记===d.players?.[seat]?.席位标记&&past?.分数变化[seat]>0)
      text='上一局赢了，这把可能会更敢叫。'
    else if(turns.length&&!d.reads?.some(r=>r.seat===seat))
      text=turns[0][2]==='不叫'?'起手没争地主，先看看他会不会留着大牌。':'刚才那手「'+turns[0][2]+'」还看不出习惯，先观察。'
    if(text)notes.push({seat,text})
  }
  return notes
}

export function localInterjection(cue,seat){
  const t=cue.text||''
  const line=(a,b)=>seat%2?a:b
  if(/没炸|没王|没大|管不了|要不起/.test(t))return line('这话我先记着，亮牌再看。','你越这么说，我越觉得你还有炸。')
  if(/炸|王/.test(t))return line('留神，别把自己也炸进去了。','先别急着交底呀。')
  if(/张|收工|最后/.test(t)||cue.count<=2)return line('先过了这一手再说！','注意余牌，别把人放走了。')
  if(/快|慢|等/.test(t))return line('催得这么急，心虚了？','慢慢来，我可不着急。')
  if(cue.label?.includes('炸'))return '这手舍得啊！'
  return line('这句话我只信一半。','你说你的，我看牌。')
}
