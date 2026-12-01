import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const exports = {}
vm.runInNewContext(ts.transpileModule(readFileSync('lib/platform/buyer-question-provider.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, {
  exports,module:{exports},Error,URL,Buffer,Date,AbortSignal,
  require:name=>{assert.equal(name,'server-only');return {}},fetch:()=>{throw Error('Real networking forbidden')},
})
const {normalizeBuyerQuestion,planBuyerQuestion,normalizeBuyerQuestionResult,fetchBuyerQuestion}=exports
const question='Which AEO agencies help small businesses in Los Angeles?'
const input={domain:'example.com',question}
const fixture=(request=input)=>{const plan=planBuyerQuestion(request);return {status_code:20000,tasks_error:0,tasks_count:1,cost:.004,tasks:[{status_code:20000,id:'synthetic-provider-task',cost:.004,data:{...plan.task,se:'chat_gpt'},result:[{keyword:plan.question,location_code:2840,language_code:'en',model:'test-model',datetime:'2026-11-30 12:00:00 +00:00',markdown:'A bounded observed answer.',sources:[{url:'https://example.com/service',title:'Example'}],brand_entities:[{title:'Example Agency'}],items:[],search_results:[{url:'https://unused.example.com/'}]}]}]}}
let calls,reservations,settlements,allowed,payload,throws
function setup(request=input){calls=[];reservations=[];settlements=[];allowed=true;throws=false;payload=fixture(request);return {enabled:true,consent:true,login:'synthetic-login',password:'synthetic-password',workspaceId:'workspace-1',jobId:'job-1',ledger:{reserve:async value=>{reservations.push(value);return allowed},settle:async value=>{settlements.push(value)}},transport:async(url,init)=>{calls.push({url,init});if(throws)throw Error('PRIVATE');return new Response(JSON.stringify(payload),{headers:{'content-type':'application/json'}})}}}
let count=0
async function test(name,fn){await fn();count++;console.log(`PASS ${name}`)}
await test('canonical question validation preserves text, escapes literal plus and percent',()=>{
  assert.equal(normalizeBuyerQuestion(`  ${question.replace('AEO','AEO\u00a0  ')}  `),question)
  const plan=planBuyerQuestion({domain:'www.EXAMPLE.com',question:'Which AEO + SEO firms offer 10% savings in Los Angeles?'})
  assert.equal(plan.domain,'example.com');assert.equal(plan.estimatedMaxUsd,.004)
  assert.equal(plan.task.keyword,'Which AEO %2B SEO firms offer 10%25 savings in Los Angeles?')
  assert.deepEqual(JSON.parse(plan.fingerprint),{endpoint:'chat_gpt/llm_scraper/live/advanced',domain:'example.com',task:{keyword:plan.task.keyword,location_code:2840,language_code:'en',force_web_search:true}})
  for(const value of ['too short','a'.repeat(501),question+'\n',question+'\t',question+'\u0000',question+'\u0085'])assert.throws(()=>normalizeBuyerQuestion(value))
  assert.equal(Array.from(normalizeBuyerQuestion('🙂'.repeat(500))).length,500)
  for(const domain of ['https://example.com','127.0.0.1','x.internal','bad-.com','example.com/path'])assert.throws(()=>planBuyerQuestion({domain,question}))
})
await test('fixed paid endpoint, exact task attribution and private evidence contract',async()=>{
  const options=setup();const evidence=await fetchBuyerQuestion(input,options)
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced')
  assert.equal(calls[0].init.redirect,'error');assert.equal(calls[0].init.cache,'no-store')
  assert.deepEqual(JSON.parse(calls[0].init.body),[JSON.parse(planBuyerQuestion(input).fingerprint).task])
  assert.equal(reservations[0].estimatedMaxUsd,.004);assert.equal(reservations[0].fingerprint,planBuyerQuestion(input).fingerprint)
  assert.equal(settlements[0].outcome,'confirmed');assert.equal(settlements[0].chargedUsd,.004)
  assert.equal(evidence.cited,true);assert.equal(evidence.observedAt,'2026-11-30 12:00:00 +00:00')
  assert.equal(evidence.source,'dataforseo-chatgpt-scraper');assert.doesNotMatch(JSON.stringify(evidence),/synthetic-password|synthetic-login/)
})
await test('literal percent and plus survive request/response matching',async()=>{
  const request={domain:'example.com',question:'Which SEO + AEO service offers 20% better visibility?'}
  const evidence=await fetchBuyerQuestion(request,setup(request));assert.equal(evidence.question,request.question)
})
await test('nested source citations deduplicate; retrievals and answer links never count',()=>{
  const value=fixture();const result=value.tasks[0].result[0]
  result.sources=[{url:'https://other.com/',title:'Other'}]
  result.markdown='A markdown [link](https://example.com/) is not a source record.'
  result.search_results=[{url:'https://example.com/'}]
  result.brand_entities=[{title:'A brand',urls:[{url:'https://example.com/'}]}]
  let evidence=normalizeBuyerQuestionResult(value,planBuyerQuestion(input));assert.equal(evidence.cited,false);assert.equal(evidence.citations.length,1)
  result.items=[{type:'chat_gpt_text',sources:[{url:'https://other.com/'},{url:'https://blog.example.com/answer',title:'Owned'},{url:'javascript:alert(1)'},{url:'http://example.com/'},{url:'https://u:p@example.com/'},{url:'https://127.0.0.1/'}],items:[{sources:[{url:'https://other.com/'}]}]}]
  evidence=normalizeBuyerQuestionResult(value,planBuyerQuestion(input));assert.equal(evidence.cited,true);assert.equal(evidence.citations.length,2);assert.equal(evidence.citations[0].url,'https://blog.example.com/answer')
})
await test('exact hostname boundary prevents lookalike citation matches',()=>{
  for(const url of ['https://notexample.com/','https://example.com.attacker.com/','https://example-com.com/']){const value=fixture();value.tasks[0].result[0].sources=[{url}];assert.equal(normalizeBuyerQuestionResult(value,planBuyerQuestion(input)).cited,false)}
})
await test('canonical citation URLs stay within storage bounds after Unicode encoding',()=>{
  const value=fixture(),url='https://example.com/'+ 'é'.repeat(400)
  assert.ok(url.length<2048);assert.ok(new URL(url).href.length>2048)
  value.tasks[0].result[0].sources=[{url:'https://other.com/normal',title:'Retained'}, {url,title:'Too long after encoding'}]
  const evidence=normalizeBuyerQuestionResult(value,planBuyerQuestion(input))
  assert.equal(evidence.citations.length,1);assert.equal(evidence.citations[0].url,'https://other.com/normal');assert.equal(evidence.cited,false)
})
await test('valid answer without sources is an uncited observation, not universal invisibility',()=>{
  const value=fixture();value.tasks[0].result[0].sources=null;value.tasks[0].result[0].brand_entities=null
  const evidence=normalizeBuyerQuestionResult(value,planBuyerQuestion(input));assert.equal(evidence.cited,false);assert.equal(evidence.citations.length,0);assert.match(evidence.limitations.join(' '),/does not establish zero/)
})
await test('bounded retention preserves own source and Unicode without broken surrogate',()=>{
  const value=fixture();const result=value.tasks[0].result[0]
  result.markdown='🙂'.repeat(20001);result.model='m'.repeat(110);result.sources=Array.from({length:110},(_,i)=>({url:`https://other.com/${i}`,title:'x'.repeat(400)}));result.sources.push({url:'https://example.com/retained'})
  result.brand_entities=Array.from({length:60},(_,i)=>({title:`Brand ${i}`}))
  const evidence=normalizeBuyerQuestionResult(value,planBuyerQuestion(input))
  assert.equal(Array.from(evidence.answerText).length,20000);assert.equal(evidence.model.length,100);assert.equal(evidence.citations.length,100);assert.equal(evidence.citations[0].url,'https://example.com/retained');assert.equal(evidence.cited,true);assert.equal(evidence.brands.length,50)
})
await test('disabled and malformed requests do not reserve or contact the provider',async()=>{
  for(const change of [{enabled:false},{consent:false},{login:'bad:login'},{password:undefined}]){const options=setup();await assert.rejects(fetchBuyerQuestion(input,{...options,...change}));assert.equal(calls.length,0);assert.equal(reservations.length,0)}
  const options=setup();await assert.rejects(fetchBuyerQuestion({...input,question:'short'},options));assert.equal(calls.length,0);assert.equal(reservations.length,0)
})
await test('denied reservation makes no provider call',async()=>{const options=setup();allowed=false;await assert.rejects(fetchBuyerQuestion(input,options),{code:'BUDGET_OR_DUPLICATE'});assert.equal(calls.length,0);assert.equal(settlements.length,0)})
await test('scope, question, cost and malformed responses fail closed',()=>{
  for(const mutate of [p=>p.tasks[0].data.keyword='Different question',p=>p.tasks[0].result[0].keyword='Different question',p=>p.tasks[0].data.force_web_search=false,p=>p.tasks[0].result[0].location_code=2826,p=>p.tasks[0].result[0].language_code='fr',p=>p.tasks[0].cost=.008,p=>p.cost=-1,p=>p.tasks_error=1,p=>p.tasks[0].status_code=40100,p=>p.tasks[0].result=[],p=>p.tasks[0].result[0].sources={}]){const value=fixture();mutate(value);assert.throws(()=>normalizeBuyerQuestionResult(value,planBuyerQuestion(input)))}
})
await test('timeout has one attempt and consumes uncertain reservation',async()=>{
  const options=setup();throws=true;await assert.rejects(fetchBuyerQuestion(input,options),{code:'UNAVAILABLE'});assert.equal(calls.length,1);assert.equal(settlements[0].outcome,'uncertain');assert.equal(settlements[0].chargedUsd,.004)
})
await test('known billing overage is settled, never hidden by estimate',async()=>{
  const options=setup();payload.cost=.008;payload.tasks[0].cost=.008;const evidence=await fetchBuyerQuestion(input,options);assert.equal(evidence.actualCostUsd,.008);assert.equal(settlements[0].chargedUsd,.008)
})
await test('settlement error does not retry provider',async()=>{
  const options=setup();options.ledger.settle=async()=>{throw Error('PRIVATE')};await assert.rejects(fetchBuyerQuestion(input,options),{code:'UNAVAILABLE'});assert.equal(calls.length,1)
})
await test('HTTP, content-type and oversized payload errors stay unavailable',async()=>{
  for(const response of [new Response('{}',{status:429}),new Response('{}',{headers:{'content-type':'text/html'}}),new Response(' '.repeat(2*1024*1024+1),{headers:{'content-type':'application/json'}})]){const options=setup();options.transport=async()=>{calls.push(1);return response};await assert.rejects(fetchBuyerQuestion(input,options));assert.equal(calls.length,1);assert.equal(settlements[0].outcome,'uncertain')}
})
console.log(`${count} buyer-question provider checks passed. No real credentials or network requests.`)
