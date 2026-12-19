import { randomBytes } from 'node:crypto'
import { check, deal, act, decision, publicEvents, bids, ranks } from './game.js'
import { config, choose, labels, localChoice, localAdvice, observation, parseDecision,cleanSpeech,reply,discussion,asListener,interject,summarize } from './agents.js'
import {activeMemory,fitMemory,clip,localMemory,lastScore,memoryTask} from './memory.js'
import { rememberRound } from './continuity.js'
import { Counsel } from './counsel.js'
import { emptyStats,tally,readTable,updateReads,limitWait } from './table-talk.js'

export const token=()=>randomBytes(20).toString('hex')
const cleanName=value=>Array.from(String(value??'').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').trim()).slice(0,10).join('')
const newcomer=()=>({tag:randomBytes(6).toString('hex'),history:[],ready:false,score:0,stats:emptyStats(),reads:new Map()})
const user=name=>({...newcomer(),token:token(),name,driver:{mode:'manual'},last:Date.now(),counsel:new Counsel()})
const robot=(i,name)=>({...newcomer(),name:cleanName(name)||['花卷','墨仔','奶糖'][i],driver:{mode:'local'}})
const agentName=d=>d.model?(d.model+(d.effort?' · '+d.effort:'')):labels[d.mode]
const humanTurn=d=>d.mode==='manual'||d.assist
function suggestion({action,reason},driver) {
  const {bid,cards,move}=action
  const label=bid!=null?(bid?'叫 '+bid+' 分':'不叫'):cards.length?move.label+' '+ranks(cards):'不出'
  return {bid,cards,label,reason,agent:agentName(driver)}
}
export const active=g=>g && g.phase!=='done'
export class Room {
  constructor(name,save,delay=2000,catalog,botNames=[]) {
    this.catalog=catalog
    this.botNames=[null,cleanName(botNames?.[1]),cleanName(botNames?.[2])]
    this.id=token()
    this.seats=[user(cleanName(name)||'玩家一'),null,null]
    this.rev=0
    this.round=0
    this.game=null
    this.save=save
    this.delay=delay
    this.pace=60
    this.traces=new Map()
    this.memories=new Map()
    this.records=[]
    this.publicChats=[]
    this.ballot=token()
    this.waiters=new Set()
    this.updated=Date.now()
  }
  join(name,index) {
    if(name&&typeof name==='object'&&typeof name.returnCode==='string')
      return this.reclaim(name.returnCode)
    check(!active(this.game),'这局已经开始，请等下一局')
    const i=index??this.seats.findIndex(s=>!s)
    check([1,2].includes(i)&&!this.seats[i],'座位已被占用，请换个座位')
    const n=cleanName(name)
    check(n,'请填写昵称')
    if(this.game) this.game=null
    this.seats[i]=user(n)
    this.seats[i].earlier=this.recentChat()
    this.resetVotes()
    this.changed()
    return this.seats[i].token
  }
  issueReturn(i,{seat,code}){
    check(i===0&&[1,2].includes(seat),'仅房主可帮离线牌友找回座位')
    const p=this.seats[seat]
    check(p?.token&&Date.now()-p.last>45000,'仅可找回离线超过 45 秒的真人座位')
    check(typeof code==='string'&&/^\d{10}$/.test(code),'找回码格式错误')
    // The host sends this code to the original player out of band. Never
    // publish it in state, even in the owner's long-poll response.
    this.returnPass={seat,tag:p.tag,code,until:Date.now()+180000,tries:5}
  }
  reclaim(code){
    const pass=this.returnPass
    const err='找回码错误或已失效，请向房主索取新码'
    check(pass&&pass.until>Date.now()&&pass.tries>0,err)
    const p=this.seats[pass.seat]
    check(p?.token&&p.tag===pass.tag&&Date.now()-p.last>45000,err)
    pass.tries--
    check(code===pass.code,err)
    this.returnPass=null
    const old=p.token
    delete p.resume
    delete p.relief
    p.token=token()
    p.last=Date.now()
    for(const item of this.records){
      const index=item.members.indexOf(old)
      if(index>=0)item.members[index]=p.token
    }
    for(const t of this.traces.values())if(t.owner===old)t.owner=p.token
    p.counsel.stop()
    this.stopSummary(p)
    p.driver={mode:'manual'}
    if(!active(this.game))this.resetVotes()
    this.changed()
    return p.token
  }
  auth(secret,local) {
    const i=this.seats.findIndex(p=>secret && p?.token===secret)
    check(i>=0 && (i!==0 || local),'座位已失效，请重新加入')
    if(this.returnPass?.seat===i)this.returnPass=null
    this.seats[i].last=Date.now()
    return i
  }
  changed() {
    this.rev++
    this.updated=Date.now()
    for(const w of this.waiters) w()
    this.waiters.clear()
    this.schedule()
  }
  resetVotes(){
    this.ballot=token()
    for(const p of this.seats)if(p)p.ready=false
  }
  nextDeal(){
    this.stopReaction()
    for(const [p,draft] of this.memories){
      this.stopSummary(p)
      const hand=p.history.at(-1)
      // Never expose a summary written with adviser chat to a substitute.
      p.memo=draft.assist?localMemory(hand,p.memo).text:draft.note.text
      p.adviserMemo=draft.assist?draft.note.text:undefined
      Object.assign(hand,this.summaryView(p))
      p.earlier=[]
    }
    this.memories.clear()
    this.seats=this.seats.map((s,k)=>s??robot(k,this.botNames[k]))
    this.round++
    this.resetVotes()
    this.traces.clear()
    for(const p of this.seats){p.talk=null;p.counsel?.stop()}
    this.game=deal()
  }
  // Settlement, not voting, starts one independent job per participant.
  // A vote is free to change while a model is reflecting or a replay is open.
  prepareMemory(p){
    const hand=p.history.at(-1),driver=p.driver
    const previous=this.memories.get(p)
    const assist=!!driver.assist
    const external=!['local','manual'].includes(driver.mode)
    const keep=external&&previous&&!previous.ctrl&&previous.assist===assist
    const draft={assist,note:keep?previous.note:localMemory(hand,activeMemory(p)),
      source:keep?previous.source:external?'本地备用':'本地整理'}
    this.stopSummary(p)
    this.memories.set(p,draft)
    if(!external)return
    const ctrl=draft.ctrl=new AbortController()
    const context=memoryTask(p,hand)
    if(keep)context.本局已有草稿=previous.note.text
    if(driver.mode==='link'){
      draft.task={memory:token(),...context}
      return
    }
    summarize(driver,context,ctrl.signal)
      .then(text=>this.remember(p,draft,text),()=>this.remember(p,draft))
  }
  remember(p,draft,text){
    if(this.memories.get(p)!==draft||!draft.ctrl)return
    if(typeof text==='string'){
      draft.note=fitMemory(text)
      draft.source=agentName(p.driver)
    }
    delete draft.ctrl
    delete draft.task
    this.dealIfReady()
    this.changed()
  }
  summaryView(p){
    const draft=this.memories.get(p)
    if(!draft)return
    if(draft.ctrl)return {整理中:true}
    return {下局摘要:draft.note.text,摘要来源:draft.source,军师专用:draft.assist,
      摘要已裁剪:draft.note.trimmed}
  }
  stopSummary(p){
    const draft=this.memories.get(p)
    if(!draft?.ctrl)return
    draft.ctrl.abort()
    delete draft.ctrl
    delete draft.task
  }
  get preparing(){
    const pending=[...this.memories.values()].filter(d=>d.ctrl).length
    if(!pending)return
    return {pending,waiting:this.seats.every(s=>!s?.token||s.ready),id:this.ballot}
  }
  dealIfReady(){
    if(!this.preparing&&this.seats.every(s=>!s?.token||s.ready))this.nextDeal()
  }
  roster(){
    return this.seats.map((p,i)=>p?{座位:i,席位标记:p.tag,昵称:p.name,累计分:p.score,牌手:(p.driver.assist?'人机协作 · ':'')+agentName(p.driver),
      战绩:{局数:p.stats.games,胜场:p.stats.wins,地主局:p.stats.lord,地主胜场:p.stats.lordWins,炸弹:p.stats.bombs,连续胜负:p.stats.streak}}:null)
  }
  recentChat(){
    const rows=[]
    for(let j=this.publicChats.length-1;j>=0&&rows.length<6;j--){
      const {round,messages}=this.publicChats[j]
      for(const m of messages.slice(rows.length-6).reverse())
        rows.unshift([round,m.tag,m.name,clip(m.text,80)])
    }
    return rows
  }
  closeTalk(p){
    const talk=p?.talk
    if(!talk)return
    clearTimeout(talk.timer)
    talk.ctrl.abort()
    p.talk=null
  }
  resolveTalk(p,talk,answer){
    if(p.talk!==talk||talk.status!=='waiting')return
    clearTimeout(talk.timer)
    if(answer){
      talk.status='answered'
      talk.answer=answer
      p.history.at(-1).赛后私聊={玩家:talk.question,回复:answer,牌手:talk.agent}
      // Only this seat has new information. Replies to its old job are stale.
      if(!['manual','local'].includes(p.driver.mode))this.prepareMemory(p)
    }else{
      talk.ctrl.abort()
      talk.status='failed'
    }
    this.changed()
  }
  ask(p,b){
    check(!active(this.game)&&b.round===this.round&&p.history.at(-1)?.局号===this.round&&this.round>0,'只能和自己的牌手复盘刚结束的对局')
    check(!p.ready,'请先取消继续')
    check(!p.talk||p.talk.status==='failed','本局已经提过问题了')
    const question=typeof b.question==='string'?b.question.trim():''
    check(question&&question.length<=500,'问题请控制在 500 字内')
    const driver=p.driver
    const talk=p.talk={question,agent:driver.mode==='manual'?'内置 AI':agentName(driver),
      status:'waiting',ctrl:new AbortController(),id:token()}
    talk.timer=setTimeout(()=>this.resolveTalk(p,talk,null),90000).unref()
    if(driver.mode==='link')return
    reply(driver,p.history,question,talk.ctrl.signal,activeMemory(p))
      .then(answer=>this.resolveTalk(p,talk,answer),()=>this.resolveTalk(p,talk,null))
  }
  removeSeat(i){
    if(this.returnPass?.seat===i)this.returnPass=null
    this.seats[i]?.counsel?.stop()
    this.stopSummary(this.seats[i])
    this.memories.delete(this.seats[i])
    this.closeTalk(this.seats[i])
    for(const p of this.seats)p?.reads.delete(this.seats[i]?.tag)
    this.seats[i]=null
    this.game=null
    this.traces.clear()
    this.resetVotes()
  }
  syncClock() {
    const g=this.game, clock=this.clock
    if(active(g) && clock?.game===g && clock.step===g.events.length)return
    if(clock) clearTimeout(clock.timer)
    this.clock=null
    if(!active(g))return
    const started=Date.now()
    const limit=this.pace*1000
    const current=this.clock={game:g,step:g.events.length,started,ends:started+limit}
    const wake=()=>{
      if(current!==this.clock)return
      const remaining=current.ends-Date.now()
      if(remaining>0) current.timer=setTimeout(wake,remaining).unref()
      else this.expire(current)
    }
    current.timer=setTimeout(wake,limit).unref()
  }
  expire(clock=this.clock) {
    if(!clock || clock!==this.clock || !clock.ends || clock.ends>Date.now())return false
    const g=this.game
    if(!active(g)||clock.game!==g||clock.step!==g.events.length)return false
    const d=decision(g)
    const {action,reason}=localChoice(d)
    this.cancelJob()
    this.perform(g.turn,action,{source:'内置 AI',timedOut:true,reason:'本手超时，临时代出。'+reason})
    return true
  }
  context(i=this.game.turn){
    const p=this.seats[i],d=decision(this.game,i)
    if(p.driver.assist){
      d.counsel=p.counsel.snapshot(this.round)
      const notes=p.counsel.reasons.get(this.round)
      if(notes)for(const entry of d.notes)entry[1]=notes.get(entry[0])??entry[1]
    }
    return {...d,turn:this.game.turn,seconds:this.pace,remainingMs:this.clock?.ends?Math.max(0,this.clock.ends-Date.now()):null,
      reads:readTable(p,this.seats),allowPause:!p.driver.assist&&p.driver.pause!==false,
      assist:!!p.driver.assist,
      round:this.round,players:this.roster(),memo:activeMemory(p),last:lastScore(p.history.at(-1)),otherChats:p.earlier??[]}
  }
  stopReaction(){
    const r=this.reaction
    if(!r)return
    this.reaction=null
    clearTimeout(r.timeout)
    clearTimeout(r.timer)
    r.ctrl.abort()
  }
  // A single listener gets a chance to respond. A response cannot trigger
  // another response. Attempts count even on failure or intentional silence.
  offerReaction(cue){
    const g=this.game,now=Date.now()
    if(!active(g)||this.reaction)return
    const budget=g.reactions??={last:0,counts:[0,0,0],times:[0,0,0]}
    if(now-budget.last<4000)return
    const i=[(g.turn+2)%3,(g.turn+1)%3].find(j=>{
      const d=this.seats[j].driver
      return j!==cue.seat&&!humanTurn(d)&&d.interrupt!==false&&budget.counts[j]<3&&now-budget.times[j]>=12000
    })
    if(i===undefined)return
    const driver=this.seats[i].driver
    budget.last=budget.times[i]=now
    budget.counts[i]++
    const r=this.reaction={id:token(),game:g,seat:i,driver,ctrl:new AbortController(),cue}
    r.timeout=setTimeout(()=>{if(this.reaction===r)this.stopReaction()},15000).unref()
    if(driver.mode==='link')return
    r.timer=setTimeout(async()=>{
      if(this.reaction!==r)return
      try{
        const say=await interject(driver,this.context(i),cue,r.ctrl.signal)
        this.finishReaction(r,say)
      }catch{if(this.reaction===r)this.stopReaction()}
    },driver.mode==='local'?650:30).unref()
  }
  finishReaction(r,say){
    if(!r||r!==this.reaction||this.expire())return false
    this.stopReaction()
    const g=this.game
    if(!active(g)||g!==r.game||r.seat===g.turn||r.driver!==this.seats[r.seat].driver)return false
    if(say){
      g.chat.push({step:g.events.length,seat:r.seat,at:Date.now(),source:labels[r.driver.mode],
        text:cleanSpeech(say),aside:true,replyTo:r.cue.index})
      g.reactions.last=Date.now()
      this.changed()
    }
    return true
  }
  commitAgent(job,i,output,meta){
    // Keep the result on the pending turn. Polls and chat must not request
    // more advice, and even a linked agent cannot commit a player's move.
    if(job.driver.assist){
      if(this.job!==job||this.expire())return
      job.advice={...suggestion({...output,reason:meta.reason},job.driver),consulted:job.consulted??0}
      job.trace=output.trace
      this.changed()
      return
    }
    const started=Date.now()
    const delay=job.driver.pause===false?0:limitWait(output.waitMs,this.clock.ends-started)
    const play=()=>{
      if(this.job!==job||this.expire())return
      this.job=null
      this.perform(i,output.action,{...meta,impressions:output.impressions,say:output.say,trace:output.trace,
        ...(delay?{pauseMs:Math.max(0,Date.now()-started)}:{})})
    }
    if(delay)job.timer=setTimeout(play,delay).unref()
    else play()
  }
  schedule() {
    this.syncClock()
    const g=this.game
    const i=g?.turn
    const p=this.seats[i]
    const r=this.reaction
    if(r&&(!active(g)||r.game!==g||i===r.seat||this.seats[r.seat]?.driver!==r.driver))this.stopReaction()
    if(this.job && (this.job.game!==g || this.job.step!==g.events.length || this.job.driver!==p?.driver)) this.cancelJob()
    if(this.job || !active(g) || ['manual','link'].includes(p.driver.mode)) return
    const wait=p.driver.assist?0:p.driver.mode==='local'?Math.min(this.delay,this.pace*750):Math.min(220,this.delay)
    const job=this.job={game:g,step:g.events.length,driver:p.driver,ctrl:new AbortController()}
    job.timer=setTimeout(async()=>{
      if(this.job!==job||this.expire())return
      let output, fallback=''
      const d=this.context()
      job.consulted=d.counsel?.length
      try {
        output=await choose(job.driver,d,job.ctrl.signal)
      } catch(e) {
        if(this.job!==job||this.expire())return
        fallback=/^HTTP \d+$/.test(e.message)?e.message:e.name==='TimeoutError'?'等待超时':'调用失败或选项无效'
        output=job.driver.assist?localAdvice(d):localChoice(d)
        // Do not keep billing or delaying subsequent turns after an error.
        if(job.driver.assist){
          output.reason=labels[job.driver.mode]+' '+fallback+'，已切到内置 AI 军师。'+output.reason
          p.counsel.stop()
          p.driver=job.driver={mode:'local',assist:true,reminders:job.driver.reminders}
          return this.commitAgent(job,i,output,{reason:output.reason})
        }
        p.driver={mode:'local'}
      }
      if(this.job!==job||this.expire())return
      const source=labels[job.driver.mode]
      this.commitAgent(job,i,output,{source:fallback?'内置 AI':source,model:fallback?undefined:job.driver.model,
        effort:fallback?undefined:job.driver.effort,
        reason:(fallback?source+' '+fallback+'，已切到内置 AI。':'')+output.reason})
    },wait)
    job.timer.unref()
  }
  cancel() {
    for(const p of this.memories.keys())this.stopSummary(p)
    this.memories.clear()
    this.stopReaction()
    clearTimeout(this.clock?.timer)
    this.clock=null
    this.cancelJob()
    for(const p of this.seats){this.closeTalk(p);p?.counsel?.stop()}
  }
  dissolve(){
    this.returnPass=null
    this.cancel()
    this.seats=[null,null,null]
    this.publicChats=[]
    this.traces.clear()
    this.records=[]
    this.game=null
    for(const wake of this.waiters)wake()
  }
  cancelJob(){
    if(this.job) {clearTimeout(this.job.timer);this.job.ctrl.abort();this.job=null}
  }
  perform(i,action,{trace,impressions,...meta}) {
    const g=this.game
    const step=g.events.length+1
    const ms=this.clock?Math.max(0,Date.now()-this.clock.started):0
    act(g,i,action,{...meta,ms})
    const advice=this.job?.advice
    if(advice&&meta.source==='真人'){
      const event=g.events[step-1]
      const followed=event.type==='bid'?event.bid===advice.bid:ranks(event.cards??[])===ranks(advice.cards)
      event.reason='军师（'+advice.agent+'）建议'+advice.label+'，'+(followed?'已采纳':'未采纳')+'。'
      if(advice.consulted||this.seats[i].adviserMemo||this.job.driver.mode==='link'&&this.seats[i].counsel.lines.length){
        this.seats[i].counsel.remember(this.round,step,event.reason+advice.reason)
      }else event.reason+=advice.reason
      trace=this.job.trace
    }
    updateReads(this.seats[i],this.seats,impressions,this.round,step,meta.model||meta.source)
    if(trace && this.seats[i].token) this.traces.set(step,{owner:this.seats[i].token,text:trace})
    if(meta.say)g.chat.push({step,seat:i,text:meta.say,at:Date.now(),source:meta.source})
    if(g.phase==='done') {
      this.seats.forEach((p,j)=>{p.score+=g.result.delta[j];tally(p.stats,g,j)})
      const players=this.roster()
      this.seats.forEach((p,j)=>p.history.push({...rememberRound(g,this.round,this.pace,players,j),我的牌友印象:readTable(p,this.seats)}))
      this.publicChats.push({round:this.round,messages:g.chat.map(m=>({...m,name:this.seats[m.seat].name,tag:this.seats[m.seat].tag}))})
      this.resetVotes()
      const record={version:1,id:token(),date:Date.now(),round:this.round,
        players:this.seats.map(p=>p.name),pace:this.pace,initial:g.initial,events:g.events,chat:g.chat,result:g.result}
      this.records.unshift({record,members:this.seats.map(p=>p.token).filter(Boolean)})
      if(this.records.length>50) this.records.pop()
      try {this.save(record)} catch {this.storageError=true}
    }
    const e=g.events[step-1]
    this.syncClock()
    for(const [seat,p] of this.seats.entries()){
      if(!active(g))p.counsel?.stop()
      else p.counsel?.notice(this,seat,e)
    }
    if(g.phase==='done')for(const p of this.seats)this.prepareMemory(p)
    this.changed()
    if(meta.say||(e.type==='play'&&(/炸/.test(e.label)||g.hands[i].length<=2)))
      this.offerReaction({step,seat:i,label:e.label,count:g.hands[i].length,text:meta.say,index:meta.say?g.chat.length-1:undefined})
  }
  linked(b) {
    this.expire()
    const driver=this.seats[0].driver
    check(driver.mode==='link' && b.ticket===driver.ticket,'本桌授权已结束')
    const g=this.game
    const p=this.seats[0],talk=p.talk
    p.last=Date.now()
    const step=this.round===1?g?.events.length:this.round+'-'+g?.events.length
    const draft=this.memories.get(p)
    if(b.action==='memorize'){
      check(draft?.task&&draft.task.memory===b.memory&&typeof b.summary==='string','本次记忆整理已结束')
      this.remember(p,draft,b.summary)
      return {accepted:true}
    }
    if(b.action==='observe'){
      if(talk?.status==='waiting')return {discussion:talk.id,...discussion(p.history.at(-1),talk.question,activeMemory(p))}
      if(draft?.task)return draft.task
      const consult=p.counsel.pending
      if(consult&&(consult.question||g.turn!==0||this.job))return {consultation:consult.id,...consult.context}
      const r=this.reaction
      if(r?.seat===0)return {reaction:r.id,...asListener(this.context(0),r.cue)}
      if(!active(g)||g.turn!==0||this.job) return {waiting:true,between:!!this.round&&!active(g)}
      const d=this.context()
      if(driver.assist)driver.observed={step,count:d.counsel.length}
      return {step,...observation(d)}
    }
    if(b.action==='consultReply')return p.counsel.respond(b)
    if(b.action==='react'){
      const r=this.reaction
      check(r?.seat===0&&b.reaction===r.id&&typeof b.say==='string'&&this.finishReaction(r,b.say),'插话机会已过，请继续取牌')
      return {accepted:true}
    }
    if(b.action==='answer'){
      check(talk?.status==='waiting'&&b.discussion===talk.id,'本次私聊已结束')
      check(typeof b.answer==='string'&&b.answer.trim(),'请填写回复')
      this.resolveTalk(p,talk,b.answer.trim().slice(0,1000))
      return {accepted:true}
    }
    check(active(g)&&g.turn===0&&!this.job&&step===b.step,'不是你的回合或步骤已过期')
    const output=parseDecision(JSON.stringify(b),decision(g))
    const job=this.job={game:g,step:g.events.length,driver,ctrl:new AbortController()}
    if(driver.assist&&driver.observed?.step===step)job.consulted=driver.observed.count
    this.commitAgent(job,0,output,{source:labels.link,reason:output.reason})
    return {accepted:true,between:!!g.result}
  }
  command(i,b) {
    this.expire()
    const g=this.game, p=this.seats[i]
    const host=i===0
    switch(b.action) {
      case 'issueReturn':
        return this.issueReturn(i,b)
      case 'cancelReturn':
        check(host,'仅房主可撤销找回码')
        this.returnPass=null
        return
      case 'pace':
        check(host&&!active(g),'开局前由房主设置节奏')
        check(Number.isInteger(b.pace)&&b.pace>=1&&b.pace<=3600,'请输入 1 至 3600 的整数秒数')
        this.pace=b.pace
        this.resetVotes()
        break
      case 'ask':
        this.ask(p,b)
        break
      case 'consult':
        p.counsel.ask(this,i,b)
        break
      case 'continue':
        check(!active(g)&&this.round>0&&b.round===this.round&&this.ballot===b.ballot,'续局状态已变，请重新确认')
        check(typeof b.ready==='boolean'&&p.talk?.status!=='waiting','请先等赛后回复')
        if(!b.ready&&this.preparing?.waiting)this.ballot=token()
        p.ready=b.ready
        this.dealIfReady()
        break
      case 'skipMemory':
        check(host&&this.preparing?.waiting&&b.batch===this.ballot,'全员同意后才可以跳过等待')
        this.nextDeal()
        break
      case 'chat': {
        check(active(g)&&b.round===this.round,'只能在当前对局发言')
        const text=typeof b.text==='string' && cleanSpeech(b.text)
        check(text,'请输入要说的话')
        const sent=g.chat.filter(m=>m.seat===i&&m.source==='真人')
        check(sent.length<60,'本局个人发言已达 60 条')
        check(!sent.length||Date.now()-sent.at(-1).at>=700,'说慢一点')
        g.chat.push({step:g.events.length,seat:i,text,at:Date.now(),source:'真人'})
        this.offerReaction({step:g.events.length,seat:i,text,index:g.chat.length-1})
        break
      }
      case 'start':
        check(host&&!g&&!this.round,'下一局需要全员同意')
        this.nextDeal()
        break
      case 'move':
        check(active(g)&&b.round===this.round && b.step===g.events.length,'牌局已更新，请重新选择')
        check(humanTurn(p.driver),'请先切回自己打或人机协作')
        return this.perform(i,b,{source:'真人'})
      case 'rename': {
        const j=b.seat??i
        check(!active(g),'请在局外修改昵称')
        check([0,1,2].includes(j) && (j===i || (host&&this.seats[j]&&!this.seats[j].token)),'只能修改自己的昵称或房主安排的 AI 昵称')
        const name=typeof b.name==='string'&&cleanName(b.name)
        check(name,'请填写昵称')
        this.seats[j].name=name
        if(j!==i)this.botNames[j]=name
        break
      }
      case 'mode': {
        const j=b.seat??i
        check([0,1,2].includes(j) && (j===i || (host&&!this.seats[j]?.token)),'只能设置自己的座位或空位')
        if(b.restore)check(!g&&!this.round&&(j===i?p.driver.mode==='manual':!this.seats[j]),'座位已变化，请重新选择')
        const player=this.seats[j]??robot(j,this.botNames[j])
        if(b.expectedMode!==undefined)check(b.expectedMode===player.driver.mode && !!b.expectedAssist===!!player.driver.assist && b.round===this.round,'牌手或局次已变，请重新确认')
        if(b.botName!==undefined)check(host&&!player.token&&!active(g)&&typeof b.botName==='string','仅房主可在局外设置 AI 昵称')
        check(player.talk?.status!=='waiting','请等待牌手回复')
        const driver=config(b,host,player.driver,this.catalog)
        if(b.assist===true){
          check(player.token&&j===i&&driver.mode!=='manual','人机协作需要真人座位和 AI 军师')
          driver.assist=true
          driver.reminders=b.reminders??'key'
          check(['off','key','all'].includes(driver.reminders),'请选择军师提醒频率')
        }
        if(b.pause===false)driver.pause=false
        if(b.interrupt===false)driver.interrupt=false
        if(!player.token)delete driver.showTrace
        if(driver.mode==='link'){
          check(j===0,'只可连接房主自己的座位')
          driver.ticket=token()
        }
        check(player.token||driver.mode!=='manual','空位需要 AI')
        player.counsel?.stop()
        if(b.botName!==undefined)player.name=this.botNames[j]=cleanName(b.botName)||player.name
        delete player.relief
        this.stopSummary(player)
        player.driver=driver
        if(!active(g))this.resetVotes()
        this.seats[j]=player
        break
      }
      case 'vacate':
        check(host && !active(g) && [1,2].includes(b.seat),'仅房主可在局外腾出座位')
        this.removeSeat(b.seat)
        break
      case 'leave':
        check(!host && !active(g),'请在局外离开座位')
        this.removeSeat(i)
        break
      case 'rescue':
        check(host && active(g) && g.turn!==0 && this.seats[g.turn].token &&
          Date.now()-this.seats[g.turn].last>45000,'对方仍在线')
        this.seats[g.turn].counsel.stop()
        this.seats[g.turn].relief=token()
        this.seats[g.turn].driver={mode:'local'}
        break
      case 'backAtTable':
        // Only return control after the owner received the current state.
        // A late acknowledgement must never cancel a user-selected driver.
        if(!p.relief||p.relief!==b.relief)return
        delete p.relief
        p.driver={mode:'manual'}
        break
      default: throw new Error('不支持的操作')
    }
    this.changed()
  }
  view(i) {
    const g=this.game
    const me=this.seats[i],talk=me.talk,preparing=this.preparing
    const result={rev:this.rev,round:this.round,me:i,pace:this.pace,storageError:this.storageError,
      ...(me.relief?{relief:me.relief}:{}),
      reads:readTable(me,this.seats),
      ballot:this.ballot,historyCount:me.history.length,
      preparing:preparing?{pending:preparing.pending,waiting:preparing.waiting,...(i===0?{id:preparing.id}:{})}:undefined,
      memoryDraft:this.summaryView(me),
      previousChats:this.publicChats.filter(c=>!g?.result||c.round!==this.round).map(c=>({round:c.round,count:c.messages.length})),
      canAsk:!!this.round&&!active(g)&&me.history.at(-1)?.局号===this.round,
      ...(me.driver.assist||me.counsel?.lines.length?{counsel:me.counsel.view(),reminders:me.driver.reminders}:{}),
      talk:talk?{status:talk.status,question:talk.question,agent:talk.agent,answer:talk.answer}:null,
      seats:this.seats.map((p,j)=>p?{name:p.name,score:p.score,bot:!p.token,stats:{...p.stats},
        ready:p.ready,
        offline:!!p.token && Date.now()-p.last>45000,mode:p.driver.mode,assist:!!p.driver.assist,
        ...(i===j || (i===0 && !p.token)?{provider:p.driver.provider,model:p.driver.model,effort:p.driver.effort,
          pause:p.driver.pause!==false,interrupt:p.driver.interrupt!==false}:{}),
        showTrace:i===j&&p.driver.showTrace===true,count:g?.hands[j].length}:null)}
    if(g) result.game={phase:g.phase,turn:g.turn,landlord:g.landlord,hand:g.hands[i],
      ...(active(g)&&me.driver.assist&&g.turn===i?{advice:this.job?.advice??null}:{}),
      ...(g.phase==='done'?{hands:g.hands,players:this.records[0].record.players}:{}),target:g.target,events:publicEvents(g,i),chat:g.chat,
      traceSteps:[...this.traces].filter(([,v])=>v.owner===this.seats[i].token).map(([step])=>step),
      clock:this.clock?{started:this.clock.started,ends:this.clock.ends}:null,
      high:g.high,bids:bids(g),multiplier:g.multiplier,bottom:g.landlord===null?[]:g.bottom,
      result:g.result,record:g.result?this.records[0].record.id:null,
      hints:g.phase==='play' && g.turn===i ? decision(g).choices.filter(c=>c.cards.length).map(c=>c.cards):[]}
    if(g&&me.counsel)for(const [step,reason] of me.counsel.reasons.get(this.round)??[]){
      Object.assign(result.game.events[step-1],{reason,privateAdvice:true})
    }
    return result
  }
}
