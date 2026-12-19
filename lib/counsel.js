import { randomUUID } from 'node:crypto'
import { cardsBelongToHand, classifyMove, canBeat, sortCardIds } from '../vendor/doudizhu-rules.js'
import { check, ranks } from './game.js'
import { observation, localAdvice, localDirective, privateReply, labels } from './agents.js'

function selectedPlan(d,cards){
  if(!cards.length)return ''
  const move=classifyMove(cards)
  if(!move)return '这几张牌合不成一个合法牌型，得重新选。'
  const name=move.label+'（'+ranks(cards)+'）'
  if(d.turn!==d.seat)return '选的是'+name+'。还没轮到我们，先看接下来的牌型，别急着拆。'
  if(d.target&&!canBeat(move,d.target.move))return name+'压不住当前这手'+d.target.move.label+'。'
  if(cards.length===d.hand.length)return name+'能直接走完，就打这手。'
  if(d.seat!==d.landlord&&d.target&&d.target.seat!==d.landlord)return name+'能压，但现在是队友的牌权，让他接着走更好。'
  return name+'可以出，打完还剩 '+(d.hand.length-cards.length)+' 张。'
}

function localMessage(d,cards,question){
  const mine=d.seat,me=d.turn===mine,last=d.history.at(-1)
  const enemy=i=>i!==mine&&(mine===d.landlord||i===d.landlord)
  const urgent=d.counts.findIndex((n,i)=>n<=2&&enemy(i))
  const recent=d.history.slice(d.history.findLastIndex(e=>e[1]===null)+1)
  const name=i=>i===mine?'你':d.players[i].昵称
  const reply=[]
  if(cards.length)reply.push(selectedPlan(d,cards))
  const plan=localDirective(question)
  if(plan)reply.push(plan.cancel?'已经取消之前的打法，接下来按牌面判断。':'记住了，这把'+plan.label+'。能直接走完时优先收尾。')
  if(!plan&&/大王|小王|王炸|双王/.test(question)){
    const played=recent.findLast(e=>e[3].includes('王'))
    reply.push(played?'第 '+played[0]+' 手'+name(played[1])+'出过'+played[3]+'，不用再防王炸。':
      d.hand.some(c=>['LJ','BJ'].includes(c))?'我们手里有王，别人凑不齐王炸。':
      d.bottom.includes('LJ')&&d.bottom.includes('BJ')?'两张王都是公开底牌，还没打出，地主手里有王炸。':
      '还没见人出王，先别认定两张王在同一家。')
  }
  if(!plan&&d.phase==='play'&&/炸弹|留炸|开炸|要炸|炸吗/.test(question))reply.push(urgent>=0?
    '对方快走完了，普通牌拦不住时别舍不得炸。':'除非能直接收尾或抢回关键牌权，炸弹可以留作后手。')
  if(d.phase==='play'&&/队友|农民|配合/.test(question)){
    const mate=d.counts.findIndex((_,i)=>i!==mine&&i!==d.landlord)
    reply.push(mine===d.landlord?'你是地主，两位农民都会帮对方过牌。':
      '队友是'+name(mate)+'，还剩 '+d.counts[mate]+' 张。'+(d.target?.seat===mate?'这手可以先让队友走。':'拿到牌权时，留意能不能送队友收尾。'))
  }
  if(plan&&(!me||d.phase==='bid'))return reply.join('')
  if(me){
    const {action,reason}=localAdvice(d,plan)
    const pick=action.bid!=null?(action.bid?'叫 '+action.bid+' 分':'不叫'):action.cards.length?'出 '+ranks(action.cards):'不出'
    if(!cards.length||ranks(cards)!==ranks(action.cards||[]))reply.push('我建议'+pick+'。'+reason)
    else reply.push('我也倾向这手。'+reason)
  }else if(d.phase==='bid'){
    reply.push(d.high?'现在最高 '+d.high+' 分，轮到'+name(d.turn)+'叫分。先看对方愿意叫到多高。':'还没定地主，先看两家的叫分，再结合大牌决定要不要争。')
  }else if(urgent>=0){
    reply.push(name(urgent)+'只剩 '+d.counts[urgent]+' 张。'+(d.counts[urgent]===1?'别轻易送单张，尽量出对子或长牌。':'小心一对直接走完，尽量别放小对子。'))
  }else if(last?.[7]!=null){
    reply.push(name(d.landlord)+'当了地主。'+(mine===d.landlord?'先从长牌找出路。':'先看地主怎么拆牌，队友能接就别抢。'))
  }else if(last?.[2].includes('炸')){
    reply.push(name(last[1])+'刚用了'+last[2]+'，倍数到了 '+d.multiplier+'。看清对方还能走几手，再决定要不要反压。')
  }else if(d.target){
    const i=d.target.seat
    reply.push(name(i)+'的'+d.target.move.label+'在桌上。'+(i===mine?'如果另外两家都过，就能重新领出，先想好接下来要走的长牌。':
      !enemy(i)?'队友掌握牌权，可以先让他走。':'先看下一家跟不跟，能用同型小牌接就把大牌留下。'))
  }else reply.push(name(d.turn)+'重新领出，先等牌型。手里的对子和顺子先别拆。')
  return reply.join('')
}

function privateContext(d,question,cards,advice){
  const seen=observation(d)
  const task=question?'回应玩家刚才的想法，结合选牌和此前讨论，直接回答。可以反驳玩家，指出代价或可行的替代打法。':
    '场上刚有行动。结合最后一手和此前讨论，有新风险、机会或值得提醒的变化时主动说一两句。没有新信息可返回空串。'
  return {...seen,任务:'你是本座位的私人斗地主军师。'+task+
    '自行根据公开记录记牌，区分事实与猜测，重发后重新判断。注意现在轮到谁。用简洁中文，只说建议和依据，不写逐步思维过程。只回复玩家，不代打或发到公屏。明确约定的打法可供后续建议参考。',
    正在行动:d.turn,截至步骤:d.history.length,当前选牌:ranks(cards),本手常规建议:advice?[advice.label,advice.reason]:null,
    玩家提问:question||null}
}

// Never write model text informed by this thread to shared game events.
export class Counsel {
  lines=[]
  pending=null
  reasons=new Map()
  snapshot(round){
    return this.lines.filter(l=>l.round===round&&l.kind!=='error')
  }
  remember(round,step,reason){
    if(!this.reasons.has(round))this.reasons.set(round,new Map())
    this.reasons.get(round).set(step,reason)
  }
  // Only the owner and their adviser get this copy of the round.
  memory(hand){
    const notes=this.reasons.get(hand.局号)
    if(!notes)return hand
    const actions=hand.行动.slice()
    for(const [step,reason] of notes)actions[step-1]=actions[step-1].with(7,reason)
    return {...hand,行动:actions}
  }
  view(){
    return {lines:this.lines,pending:this.pending?.question?'question':this.pending?'tip':null}
  }
  stop(){
    const job=this.pending
    if(!job)return
    this.pending=null
    clearTimeout(job.timer)
    job.ctrl.abort()
    if(job.question)this.lines.push({round:job.round,step:job.step,kind:'error',text:'已结束这次咨询。'})
  }
  ask(room,i,b){
    const g=room.game,p=room.seats[i]
    check(p.driver.assist&&g&&g.phase!=='done'&&room.round===b.round,'请在本局人机协作时联系军师')
    const q=typeof b.text==='string'&&b.text.trim()
    check(q&&q.length<=500,'请写下想法，最多 500 个字')
    check(!this.pending?.question,'军师还在回复，可以继续出牌')
    const cards=b.cards??[]
    check(Array.isArray(cards)&&cards.length<=20&&cards.every(c=>typeof c==='string')&&
      (!cards.length||g.phase==='play'&&cardsBelongToHand(cards,g.hands[i])),'选牌已更新，请重新确认')
    this.stop()
    this.start(room,i,q,sortCardIds(cards))
  }
  notice(room,i,event){
    const p=room.seats[i],g=room.game,level=p.driver.reminders
    if(!p.driver.assist||this.pending||g.turn===i||level==='off')return
    const key=event.awarded!=null||event.label.includes('炸')||event.type==='play'&&g.hands[event.seat].length<=2
    if(level==='all'||key)this.start(room,i,'',[])
  }
  start(room,i,question,cards){
    const driver=room.seats[i].driver,d=room.context(i)
    const round=room.round,step=d.history.length,agent=driver.model||labels[driver.mode]
    const advice=i===d.turn?room.job?.advice:null
    const id=randomUUID(),ctrl=new AbortController()
    const context=driver.mode==='local'?null:privateContext(d,question,cards,advice)
    if(question)this.lines.push({round,step,kind:'user',text:question,cards:ranks(cards)})
    const job=this.pending={round,step,id,ctrl,context,question}
    const finish=(answer,failed=false)=>{
      if(this.pending!==job)return
      this.pending=null
      clearTimeout(job.timer)
      ctrl.abort()
      const text=typeof answer==='string'?answer.trim().slice(0,1000):''
      if(text)this.lines.push({round,step,kind:question?'answer':'tip',agent,text,late:room.game?.events.length!==step})
      else if(question||failed)this.lines.push({round,step,kind:'error',text:question?'军师没有及时回复，可再问一次。':'本次主动提醒未收到回复。'})
      room.changed()
    }
    job.finish=finish
    job.timer=setTimeout(()=>finish('',true),45000).unref()
    if(driver.mode==='link')return
    const run=async()=>driver.mode==='local'?localMessage(d,cards,question):privateReply(driver,context,ctrl.signal)
    run().then(answer=>finish(answer),()=>finish('',true))
  }
  respond(b){
    const job=this.pending
    check(job&&job.id===b.consultation&&typeof b.answer==='string','这次咨询已结束')
    job.finish(b.answer)
    return {accepted:true}
  }
}
