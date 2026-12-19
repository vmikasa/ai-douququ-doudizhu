import { ranks } from './game.js'

// Each seat keeps only information it observed as a player. Never pass a replay,
// provider trace, room token or another seat's private exchange to a model.
export function rememberRound(g,round,pace,players,i) {
  if(!g.result)throw Error('只有结算后才能公开剩牌')
  return {
    局号:round,本座:i,每手秒数:pace,玩家:players,
    我的起手牌:ranks(g.initial[i]),地主:g.landlord,底牌:ranks(g.bottom),
    底分:g.high,倍数:g.multiplier,胜方:g.result.side,走完者:g.result.winner,
    春天:g.result.spring,分数变化:g.result.delta,
    结算亮牌:g.hands.map(ranks),
    行动列:'步骤、座位、动作、牌、毫秒、各家剩余、出牌者类型、我的策略短评、定地主座位、赛后揭晓的主动停顿毫秒',
    行动:g.events.map((e,j)=>[j+1,e.seat,e.label,
      e.type==='redeal'?ranks(e.hands[i]):e.cards?ranks(e.cards):'',
      e.ms??null,e.hands.map(h=>h.length),e.timedOut?'超时代打':e.effort?e.model+' · '+e.effort:e.model||e.source,
      e.seat===i?e.reason??'':'',e.awarded??null,e.pauseMs??0]),
    公屏列:'步骤、座位、来源、发言、是否插话、回复的公屏下标（从0起）',
    公屏:g.chat.map(m=>[m.step,m.seat,m.source,m.text,!!m.aside,m.replyTo??null])
  }
}

export function localReply(history,question){
  const last=history.at(-1), i=last.本座, points=last.分数变化[i]
  const mine=last.行动.filter(a=>a[1]===i)
  const result='这把咱们是'+(i===last.地主?'地主':'农民')+'，'+(points>0?'赢了':'输了')+Math.abs(points)+' 分。'
  const totals='同桌打了 '+history.length+' 局，咱们现在是 '+last.玩家[i].累计分+' 分。'
  const number=question.match(/第?\s*(\d+)\s*(?:手|步)/)
  if(/剩牌|亮牌|剩下什么|剩几张|手上|有没有炸|没炸|有炸吗/.test(question)){
    return result+'结算时，'+last.结算亮牌.map((hand,j)=>last.玩家[j].昵称+(hand?'剩 '+hand:'已出完')).join('，')+'。'
  }
  const play=number?last.行动[Number(number[1])-1]:/炸|王/.test(question)?mine.find(a=>a[2].includes('炸')||a[3].includes('王')):
    /叫分|地主/.test(question)?mine.find(a=>/叫/.test(a[2])):/不出|要不起|过牌/.test(question)?mine.find(a=>a[2]==='不出'):mine.findLast(a=>a[7])
  if(/战绩|总分|几局|几把/.test(question))return result+totals
  if(/聊天|诈|骗|吹牛/.test(question)){
    const line=last.公屏.findLast(m=>m[1]!==i)
    if(line)return result+'刚才'+last.玩家[line[1]].昵称+'说过「'+line[3]+'」。再遇到这种话，我会先看他还剩几张。'
  }
  if(play) {
    const [index,seat,label,cards,,,,reason]=play
    const who=seat===null?'牌桌':seat===i?'咱们':last.玩家[seat].昵称
    return result+'第 '+index+' 手，'+who+'的动作是「'+label+(cards?' '+cards:'')+'」。'+(reason||'这一手没有留策略短评。')+
      (/下把|下局|再来|不服/.test(question)?'上把的结果我记着，下局重新看牌。':'')
  }
  if(number)return result+'这局只记录了 '+last.行动.length+' 步。'
  return result+totals+'最后是'+last.玩家[last.走完者].昵称+'先走完。'
}
