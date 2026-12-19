import { randomInt } from 'node:crypto'
import { shuffleDeck, sortCardIds, cardFromId, cardsBelongToHand, removeCards, classifyMove, canBeat } from '../vendor/doudizhu-rules.js'

export const ranks = cards => cards.map(id => cardFromId(id).rank).join(' ')
export function tableRules(seconds=60) {
  return [
    '三人一副54张牌，各发17张，留3张底牌。每次轮到一个座位（含叫分、出牌或不出），真人和AI统一限时'+seconds+'秒。超时由内置AI临时代出这一手，切换牌手不重置时间。',
    '依次不叫或叫高于当前分数的1至3分，叫3分立即定地主，否则最高分为地主。无人叫分就重发。地主收下公开底牌，先出。地主先出完则地主胜，任一农民出完则两农民共同获胜。',
    '从小到大为3至10、J、Q、K、A、2、小王、大王，花色不分大小。单张、对子、三张、三带一、三带一对、顺子（至少5张）、连对（至少3对）、飞机（至少两组连续三张，可带同组数单张或不同对子）、四带二张或两对。连续主体不能含2和王。四带二张和飞机带单均允许带对子。',
    '先手不能过。跟牌可过或用同型同长度更大的主体压制，炸弹可压普通牌，同为炸弹比点数，王炸最大。连过两家后上次出牌者重新领出。只从合法选项选编号，点数相同的牌等价。',
    '底分为地主叫分。炸弹、王炸、春天（农民均未出牌）、反春天（地主只出过一手）各翻倍。每名农民输赢底分乘倍数，地主双份。公屏允许诈唬，私密短评赛后公开。'
  ]
}
export function check(value, message) {
  if (!value) throw new Error(message)
}
const next = i => (i + 1) % 3
const copyHands = g => g.hands.map(h => h.slice())

export function deal(first = randomInt(3), attempt = 1) {
  const deck = shuffleDeck().map(c => c.id)
  const hands = [0,1,2].map(i => sortCardIds(deck.slice(i*17,i*17+17)))
  return {
    phase: 'bid', turn: first, hands, bottom: sortCardIds(deck.slice(51)), first, attempt,
    landlord: null, high: 0, highSeat: null, bids: 0, multiplier: 1, plays: [0,0,0],
    target: null, events: [], chat: [], initial: hands.map(h=>h.slice()), result: null
  }
}
export function bids(g) {
  return [0,1,2,3].filter(n=>!n || n>g.high)
}
export function act(g, seat, action, meta = {}) {
  check(g.phase !== 'done' && seat === g.turn, '还没轮到你')
  const event = { seat, at: Date.now(), ...meta }
  if (g.phase === 'bid') {
    const bid = action.bid
    check(bids(g).includes(bid), '请叫更高的分数或不叫')
    Object.assign(event, {type:'bid', bid, label:bid ? '叫 '+bid+' 分' : '不叫'})
    if (bid) { g.high = bid; g.highSeat = seat }
    g.turn = next(seat)
    if (++g.bids === 3 || bid === 3) {
      if (!g.high) {
        const previous = [...g.events, frame(g,event)]
        const re = deal(next(g.first), g.attempt+1)
        // Keep earlier deals for an accurate replay of all-pass rounds.
        re.events = [...previous,
          frame(re,{seat:null,type:'redeal',label:'无人叫分，重新发牌',at:Date.now()})]
        re.initial = g.initial
        re.chat = g.chat
        Object.assign(g,re)
        return
      }
      const i = g.highSeat
      g.phase = 'play'
      g.landlord = g.turn = i
      g.hands[i] = sortCardIds([...g.hands[i], ...g.bottom])
      event.awarded = i
    }
  } else {
    const cards = action.cards
    check(Array.isArray(cards) && cards.length <= 20 && cards.every(id=>typeof id==='string'), '请选择手牌')
    if (!cards.length) {
      check(g.target, '你先出牌，不能过')
      Object.assign(event, {type:'pass',label:'不出'})
      if (next(seat) === g.target.seat) g.target = null
    } else {
      check(cardsBelongToHand(cards,g.hands[seat]), '这手牌里有重复或不属于你的牌')
      const move = classifyMove(cards)
      check(move, '牌型不成立，请重新选牌')
      check(!g.target || canBeat(move,g.target.move), '请出更大的同型牌、炸弹或王炸')
      g.hands[seat] = removeCards(g.hands[seat],cards)
      g.target = {seat,cards:sortCardIds(cards),move}
      g.plays[seat]++
      if (move.isBomb) g.multiplier *= 2
      Object.assign(event,{type:'play',cards:g.target.cards,label:move.label})
      if (!g.hands[seat].length) {
        const win = seat===g.landlord
        const spring = win ? g.plays.every((n,i)=>i===seat||n===0) : g.plays[g.landlord]===1
        if (spring) g.multiplier *= 2
        const stake = g.high * g.multiplier * (win ? 1 : -1)
        g.result = { winner:seat, side:win?'地主':'农民', spring:spring?(win?'春天':'反春天'):'',
          delta:g.plays.map((_,i)=>i===g.landlord ? 2*stake : -stake) }
        g.phase = 'done'
      }
    }
    g.turn = g.phase==='done' ? null : next(seat)
  }
  g.events.push(frame(g,event))
}
function frame(g,e) {
  return {...e,hands:copyHands(g),turn:g.turn,landlord:g.landlord,high:g.high,
    bottom:g.bottom.slice(),multiplier:g.multiplier}
}
export function publicEvents(g, viewer) {
  return g.events.map(({seat,type,cards,bid,label,awarded,source,ms,reason,model,effort,at,say,timedOut,pauseMs})=>({
    seat,type,cards,bid,label,awarded,source,ms,model,effort,at,say,timedOut,
    ...(viewer===seat || g.phase==='done' ? {reason,pauseMs} : {})
  }))
}

// Generate one representative per rank combination. Suits never break a tie.
export function moves(hand,target) {
  const groups = Array.from({length:18},()=>[])
  for (const id of hand) groups[cardFromId(id).value].push(id)
  const out = new Map()
  function add(cards) {
    if (target && ![2,4,target.size].includes(cards.length)) return
    const move = classifyMove(cards)
    if (!move || (target && !canBeat(move,target))) return
    const sorted = sortCardIds(cards)
    out.set(ranks(sorted),{cards:sorted,move})
  }
  function wings(core,excluded,remaining,pair,start=3) {
    if (!remaining) return add(core)
    for(let i=start;i<=17;i++){
      if (excluded.includes(i)) continue
      const max = pair ? (groups[i].length>=2?1:0) : Math.min(remaining,groups[i].length)
      for(let n=1;n<=max;n++) wings(core.concat(groups[i].slice(0,pair?2:n)),excluded,remaining-n,pair,i+1)
    }
  }
  if (groups[16].length && groups[17].length) add(['BJ','LJ'])
  for(let i=3;i<=17;i++) {
    for(let n=1;n<=groups[i].length;n++) add(groups[i].slice(0,n))
    if(groups[i].length===4) {
      if (!target || target.type==='four_two') wings(groups[i],[i],2,false)
      if (!target || target.type==='four_two_pairs') wings(groups[i],[i],2,true)
    }
    for (let copies=1;copies<=3;copies++) {
      const core=[], used=[]
      for(let j=i;j<=(copies===3 && i===15?15:14) && groups[j].length>=copies;j++) {
        core.push(...groups[j].slice(0,copies)); used.push(j)
        if(used.length>=[0,5,3,2][copies]) add(core)
        if (copies===3) {
          if(!target || target.size===used.length*4) wings(core,used,used.length,false)
          if(!target || target.size===used.length*5) wings(core,used,used.length,true)
        }
      }
    }
  }
  return [...out.values()]
}

// This projection is also the sole input to the built-in opponent.
export function decision(g,seat=g.turn) {
  const choices = seat!==g.turn?[]:g.phase==='bid' ? bids(g).map(bid=>({bid})) : moves(g.hands[seat],g.target?.move)
  if (g.target&&seat===g.turn) choices.push({cards:[]})
  const lastMs=[null,null,null],notes=[],pauses=[]
  const history=g.events.map((e,index)=>{
    if(e.seat!=null)lastMs[e.seat]=e.ms??null
    if(e.seat===seat && e.reason)notes.push([index+1,e.reason])
    if(e.seat===seat && e.pauseMs)pauses.push([index+1,e.pauseMs])
    return [index+1,e.seat,e.label,e.type==='redeal'?ranks(e.hands[seat]):e.cards?ranks(e.cards):'',e.ms??null,
      e.hands?.map(h=>h.length),e.timedOut?'超时':e.source,e.awarded??null]
  })
  return {seat, phase:g.phase, hand:g.hands[seat].slice(), counts:g.hands.map(h=>h.length),
    landlord:g.landlord, bottom:g.landlord===null?[]:g.bottom.slice(), high:g.high,
    initial:g.initial?.[seat]??g.hands[seat],lastMs,history,notes,pauses,chat:(g.chat||[]).slice(),
    multiplier:g.multiplier, target:g.target, choices}
}
