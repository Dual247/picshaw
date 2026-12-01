import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {NextRequest,NextResponse} from 'next/server.js'

const exports={};let submitted=0,reads=0,closed=0,auth=true,revoked=false,admission='allow',workspaceExists=true,permission=null,gatewayMode='normal'
const actor={id:'actor',sessionId:'session',expiresAt:9999999999},jobId='11111111-1111-4111-8111-111111111111',question='Which AEO agencies help small businesses in Los Angeles?'
class BuyerQuestionNotStartedError extends Error {}
const makeJob=()=>({jobId,domain:'example.com',question,state:'completed',createdAt:'2026-11-30',privateJob:'HIDDEN',result:{source:'dataforseo-chatgpt-scraper',providerTaskId:'PRIVATE_TASK',actualCostUsd:.004,domain:'example.com',question,platform:'chat_gpt',locationCode:2840,languageCode:'en',model:'test-model',observedAt:null,retrievedAt:'2026-11-30',answerText:'Observed answer',citations:[{url:'https://example.com/',title:'Example',privateCitation:'HIDDEN'}],brands:['Example'],cited:true,limitations:['One observation'],privateResult:'HIDDEN'}})
const modules={
  'server-only':{},'next/server':{NextRequest,NextResponse},
  '../supabase/server':{AUTH_RESPONSE_HEADERS:{'Cache-Control':'private, no-store'},createRequestSupabaseClient:()=>({})},
  '../supabase/portal-config':{readPortalConfig:()=>({origin:'https://app.picshaw.com',url:'https://example.supabase.co',sessionEnabled:true,accessMode:'pilot'})},
  '../supabase/workspace-runtime':{requireWorkspaceActor:async()=>{if(!auth){const error=new Error('PRIVATE');error.code='AUTHENTICATION_REQUIRED';throw error}return actor},deploymentWorkspaceStore:()=>async()=>{if(permission){const error=new Error(permission);error.code='42501';throw error}return workspaceExists?{id:'org',site:'example.com'}:null}},
  '../supabase/auth-admission':{checkDeploymentAuthAdmission:async()=>({status:admission})},
  './buyer-question-provider':{normalizeBuyerQuestion:value=>{if(typeof value!=='string'||/[\u0000-\u001f\u007f-\u009f]/.test(value))throw Error();const normalized=value.replace(/\s+/g,' ').trim();if(Array.from(normalized).length<20||Array.from(normalized).length>500)throw Error();return normalized}},
  './buyer-question-runtime':{BuyerQuestionNotStartedError,createBuyerQuestionGateway:(a,w)=>{assert.equal(a,actor);assert.equal(w.id,'org');return {submit:async input=>{assert.deepEqual(Object.keys(input).sort(),['jobId','question']);assert.equal(input.question,question);if(gatewayMode==='not_started')throw new BuyerQuestionNotStartedError();submitted++;if(gatewayMode==='ambiguous')throw Error('PRIVATE');if(revoked)auth=false;return makeJob()},read:async id=>{assert.equal(id,jobId);reads++;return makeJob()},latest:async()=>{reads++;return null},close:async()=>{closed++}}}},
}
vm.runInNewContext(ts.transpileModule(readFileSync('lib/platform/buyer-question-handlers.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,module:{exports},Error,URL,Headers,TextDecoder,setTimeout,clearTimeout,process:{env:{}},require:name=>{assert.ok(name in modules,name);return modules[name]}})
const deps={env:{PIC_SHAW_DATAFORSEO_ENABLED:'true'}},submit={question,jobId,consent:'dataforseo-buyer-question-v1'}
function req(body,headers={}){return new NextRequest('https://app.picshaw.com/api/platform/buyer-questions/submit',{method:'POST',headers:{host:'app.picshaw.com',origin:'https://app.picshaw.com','content-type':'application/json',...headers},body:JSON.stringify(body)})}
async function checkNotStarted(response,status){assert.equal(response.status,status);assert.equal((await response.json()).submission,'not_started')}
await checkNotStarted(await exports.handleBuyerQuestion(req(submit),'submit'),503)
for(const headers of [{host:'evil.example'},{origin:'https://evil.example'},{'sec-fetch-site':'cross-site'}])await checkNotStarted(await exports.handleBuyerQuestion(req(submit,headers),'submit',deps),403)
for(const body of [{...submit,domain:'attacker.com'},{...submit,workspaceId:'other'},{...submit,consent:false},{...submit,platform:'chat_gpt'},{...submit,question:'short'},{...submit,question:question+'\n'},{...submit,question:'a'.repeat(4097)}])await checkNotStarted(await exports.handleBuyerQuestion(req(body),'submit',deps),400)
assert.equal(submitted,0)
admission='limited';await checkNotStarted(await exports.handleBuyerQuestion(req(submit),'submit',deps),429);admission='allow'
auth=false;await checkNotStarted(await exports.handleBuyerQuestion(req(submit),'submit',deps),401);auth=true
workspaceExists=false;await checkNotStarted(await exports.handleBuyerQuestion(req(submit),'submit',deps),409);workspaceExists=true
gatewayMode='not_started';await checkNotStarted(await exports.handleBuyerQuestion(req(submit),'submit',deps),503);gatewayMode='normal'
assert.equal(submitted,0);assert.equal(closed,1)
const response=await exports.handleBuyerQuestion(req({...submit,question:`  ${question}  `}),'submit',deps)
assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(submitted,1);assert.equal(closed,2)
const value=await response.json();assert.equal(value.job.result.answerText,'Observed answer');assert.equal(value.job.result.cited,true);assert.doesNotMatch(JSON.stringify(value),/providerTaskId|actualCostUsd|dataforseo-chatgpt-scraper|PRIVATE_TASK|HIDDEN|privateResult|privateCitation/)
for(const [action,body] of [['read',{jobId}],['latest',{}]]){const read=await exports.handleBuyerQuestion(req(body),action,deps);assert.equal(read.status,200);assert.doesNotMatch(await read.text(),/providerTaskId|actualCostUsd|PRIVATE_TASK|HIDDEN/)}
assert.equal(submitted,1);assert.equal(reads,2);assert.equal(closed,4)
assert.equal((await exports.handleBuyerQuestion(req(submit),'read',deps)).status,400)
assert.equal((await exports.handleBuyerQuestion(req({platform:'chat_gpt'}),'latest',deps)).status,400)
permission='Workspace access denied';assert.equal((await exports.handleBuyerQuestion(req({jobId}),'read',deps)).status,403)
permission='permission denied for private schema';const denied=await exports.handleBuyerQuestion(req({jobId}),'read',deps);assert.equal(denied.status,503);assert.doesNotMatch(await denied.text(),/private schema/);permission=null
gatewayMode='ambiguous';const uncertain=await exports.handleBuyerQuestion(req(submit),'submit',deps);assert.equal(uncertain.status,503);assert.equal(Object.hasOwn(await uncertain.json(),'submission'),false);gatewayMode='normal'
revoked=true;const lost=await exports.handleBuyerQuestion(req(submit),'submit',deps);assert.equal(lost.status,401);const lostBody=await lost.text();assert.doesNotMatch(lostBody,/example.com|Observed answer|PRIVATE/);assert.doesNotMatch(lostBody,/not_started/)
assert.equal(closed,6)
console.log('PASS buyer-question handlers: exact origin, consent, body/auth/tenant gates; safe not-started errors; ambiguous dispatch preserved; fresh access recheck; read-only saved recovery; public evidence allowlist; pools closed. Mock-only, no provider calls.')
