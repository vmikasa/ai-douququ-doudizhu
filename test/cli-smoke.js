// Manual opt-in only. One fictional hand per selected CLI, no network game state.
import { choose } from '../lib/agents.js'
import { decision } from '../lib/game.js'
import { classifyMove } from '../vendor/doudizhu-rules.js'
const d=decision({phase:'play',turn:0,hands:[['S2','S5','D5'],['S9','CJ'],['S7','C7','C4']],
  landlord:0, bottom:['S2','S5','D5'], high:2,events:[],target:{seat:1,cards:['H4','D4'],move:classifyMove(['H4','D4'])}})
for(const mode of process.argv.slice(2)){
  try{console.log(mode,await choose({mode},d,AbortSignal.timeout(75000)))}
  catch(e){console.error(mode,e.message);process.exitCode=1}
}
