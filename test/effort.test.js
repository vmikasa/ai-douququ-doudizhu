import assert from 'node:assert/strict'
import test from 'node:test'
import {apiLevels} from '../public/api-effort.js'
import {config} from '../lib/agents.js'
import {effortParams,routerCatalog} from '../lib/api-effort.js'

const driver=(provider,model,effort,showTrace=false)=>config({mode:'api',provider,model,effort,showTrace,key:'fake-key'},false)
test('API effort is model-specific and defaults leave old requests unchanged',()=>{
  assert.deepEqual(apiLevels('OpenAI','gpt-5-2025-08-07'),['minimal','low','medium','high'])
  assert.deepEqual(apiLevels('OpenAI','gpt-5.4-mini'),['none','low','medium','high','xhigh'])
  assert.deepEqual(apiLevels('OpenAI','gpt-6.1-sol'),['low','medium','high','xhigh','max'])
  assert(apiLevels('OpenAI','gpt-6-luna').includes('none'))
  assert.deepEqual(apiLevels('Gemini','gemini-3.1-pro-preview'),['low','medium','high'])
  assert.deepEqual(apiLevels('Gemini','gemini-3-flash-preview'),['minimal','low','medium','high'])
  assert.deepEqual(apiLevels('Gemini','gemini-2.5-flash'),['none','low','medium','high'])
  assert.deepEqual(apiLevels('Gemini','gemini-2.5-pro'),['low','medium','high'])
  assert.deepEqual(apiLevels('OpenAI','gpt-4o'),[])
  assert.deepEqual(effortParams(driver('OpenAI','unknown')), {})
  assert.deepEqual(effortParams(driver('OpenAI','gpt-5.4','none')), {reasoning_effort:'none'})
  assert.deepEqual(effortParams(driver('Gemini','gemini-3.1-pro-preview','medium')), {reasoning_effort:'medium'})
  assert.throws(()=>driver('OpenAI','gpt-4o','high'))
  assert.throws(()=>driver('OpenAI','gpt-6.1-sol','none'))
  assert.throws(()=>driver('Gemini','gemini-2.5-pro','none'))
  assert.throws(()=>driver('DeepSeek','deepseek-v4-pro','medium'))
  assert.throws(()=>driver('OpenAI','gpt-5.4',{level:'high'}))
  assert.throws(()=>driver('自定义','custom-model','high'))
})

test('DeepSeek can disable thinking or request low, high and max without displaying a trace',()=>{
  const params=(effort,trace)=>effortParams(driver('DeepSeek','deepseek-v4-pro',effort,trace))
  assert.deepEqual(params(''),{})
  assert.deepEqual(params('',true),{thinking:{type:'enabled'}})
  assert.deepEqual(params('none',true),{thinking:{type:'disabled'}})
  assert(!driver('DeepSeek','deepseek-flash','none',true).showTrace)
  for(const level of ['low','high','max'])assert.deepEqual(params(level,false),
    {thinking:{type:'enabled'},reasoning_effort:level})
})
test('OpenRouter respects mandatory reasoning and differentiates null from missing effort metadata',()=>{
  const catalog=routerCatalog([
    {id:'vendor/test',reasoning:{supported_efforts:['high','low','unknown','none'],mandatory:true}},
    {id:'vendor/full',reasoning:{supported_efforts:null}},
    {id:'vendor/plain',reasoning:{mandatory:false}},
    {id:'vendor/unsupported'}
  ])
  assert.deepEqual(apiLevels('OpenRouter','vendor/test',catalog),['low','high'])
  assert.deepEqual(apiLevels('OpenRouter','vendor/full',catalog),['none','minimal','low','medium','high','xhigh','max'])
  for(const id of ['vendor/plain','vendor/unsupported','constructor'])assert.deepEqual(apiLevels('OpenRouter',id,catalog),[])
  assert.deepEqual(effortParams({provider:'OpenRouter',effort:'low'}),{reasoning:{effort:'low'}})
})
