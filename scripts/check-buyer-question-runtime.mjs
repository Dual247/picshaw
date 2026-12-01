import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'

const {PGlite}=await import(pathToFileURL(resolve(process.argv[2]??'validation/tenant-database-tooling/node_modules/@electric-sql/pglite/dist/index.js')).href)
const db=new PGlite(),A='10000000-0000-4000-8000-000000000001',S='10000000-0000-4000-8000-000000000002',O='10000000-0000-4000-8000-000000000003',S2='10000000-0000-4000-8000-000000000004'
const J='30000000-0000-4000-8000-000000000001',J2='30000000-0000-4000-8000-000000000002',J3='30000000-0000-4000-8000-000000000003',J4='30000000-0000-4000-8000-000000000004',J5='30000000-0000-4000-8000-000000000005'
const exp=Math.floor(Date.now()/1000)+3600,question='Which SEO + AEO services offer 100% local support in Los Angeles?'
let paid=0,closed=0,revoke=false,unknown=false,withSources=true
const sql=(strings,...values)=>({signal:()=>db.query(strings.reduce((text,part,index)=>text+(index?'$'+index:'')+part,''),values.map((value,index)=>strings[index+1].trimStart().startsWith('::jsonb')?JSON.stringify(value):value)).then(result=>result.rows)})
sql.end=async()=>{closed++}
async function provider(url,init){
  paid++;assert.equal(url,'https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced');assert.equal(init.method,'POST')
  const data=JSON.parse(init.body)[0];assert.equal(data.force_web_search,true)
  if(unknown)throw Error('Synthetic network outcome unknown')
  if(revoke){await db.exec('set role postgres');await db.query('update public.organization_memberships set revoked_at=clock_timestamp() where user_id=$1',[A]);await db.exec('set role picshaw_dataforseo')}
  return new Response(JSON.stringify({status_code:20000,tasks_error:0,tasks_count:1,cost:.004,tasks:[{status_code:20000,id:'synthetic-provider-task-'+paid,cost:.004,data,result:[{keyword:decodeURIComponent(data.keyword.replaceAll('+',' ')),location_code:2840,language_code:'en',model:'Synthetic model',datetime:'2026-11-30 00:00:00 +00:00',markdown:'One synthetic response for a runtime test.',sources:withSources?[{url:'https://www.example.com/services',title:'Example'}]:null,brand_entities:[],items:[],search_results:[{url:'https://example.com/not-a-citation'}]}]}]}),{headers:{'content-type':'application/json'}})
}
const cache={}
function load(name){
  if(name==='server-only')return {}
  if(name==='postgres')return {default:config=>{assert.equal(config.username,'picshaw_dataforseo.abcdefghijklmnopqrst');assert.equal(config.prepare,false);return sql}}
  if(name==='../supabase/database-tls')return {createSupabasePoolerTls:()=>({rejectUnauthorized:true})}
  assert.match(name,/^\.\/(buyer-question|dataforseo)-[a-z-]+$/)
  if(cache[name])return cache[name]
  const exports={};cache[name]=exports
  vm.runInNewContext(ts.transpileModule(readFileSync('lib/platform/'+name.slice(2)+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,module:{exports},Error,URL,Buffer,AbortSignal,Date,process:{env:{}},fetch:provider,require:load})
  return exports
}
const env={VERCEL:'1',VERCEL_ENV:'production',PIC_SHAW_AUTH_ORIGIN:'https://app.picshaw.com',PIC_SHAW_PORTAL_ACCESS_MODE:'pilot',PIC_SHAW_DATAFORSEO_ENABLED:'true',NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',PIC_SHAW_DATAFORSEO_DB_HOST:'aws-0-us-east-1.pooler.supabase.com',PIC_SHAW_DATAFORSEO_DB_PASSWORD:'x'.repeat(40),DATAFORSEO_LOGIN:'synthetic',DATAFORSEO_PASSWORD:'synthetic',PIC_SHAW_DATAFORSEO_APPROVED_DOMAINS:'example.com'}
try {
  await db.exec(readFileSync('supabase/tests/bootstrap.sql','utf8'))
  for(const name of readdirSync('supabase/migrations').filter(name=>name.endsWith('.sql')).sort())await db.exec(readFileSync('supabase/migrations/'+name,'utf8'))
  await db.query('insert into auth.users(id,email_confirmed_at) values($1,now())',[A]);await db.query('insert into auth.sessions(id,user_id) values($1,$2),($3,$2)',[S,A,S2])
  await db.query("insert into public.organizations(id,name) values($1,'Synthetic')",[O]);await db.query("insert into public.organization_memberships(organization_id,user_id,role) values($1,$2,'owner')",[O,A])
  await db.exec('update picshaw_dataforseo_private.account_budget set enabled=true,cap_micros=240000');await db.query('insert into picshaw_dataforseo_private.workspace_budgets(organization_id,enabled,cap_micros) values($1,true,240000)',[O]);await db.exec('set role picshaw_dataforseo')
  const {createBuyerQuestionGateway,BuyerQuestionNotStartedError}=load('./buyer-question-runtime'),actor={id:A,sessionId:S,expiresAt:exp},workspace={id:O,site:'example.com'}
  const gateway=createBuyerQuestionGateway(actor,workspace,env)
  assert.ok(gateway);assert.equal(await gateway.latest(),null);assert.equal(paid,0)
  assert.equal(createBuyerQuestionGateway(actor,workspace,{...env,VERCEL_ENV:'preview'}),null)
  const unconfigured=createBuyerQuestionGateway(actor,workspace,{...env,DATAFORSEO_PASSWORD:undefined})
  await assert.rejects(unconfigured.submit({question,jobId:J}),BuyerQuestionNotStartedError);await unconfigured.close()
  assert.equal(await gateway.latest(),null);assert.equal(paid,0)
  const first=await gateway.submit({question,jobId:J});assert.equal(first.state,'completed');assert.equal(first.result.question,question);assert.equal(first.result.cited,true);assert.equal(first.result.actualCostUsd,.004);assert.equal(paid,1)
  assert.equal((await gateway.submit({question,jobId:J})).jobId,J)
  assert.equal((await gateway.submit({question,jobId:J2})).jobId,J)
  assert.equal((await gateway.read(J)).result.answerText,'One synthetic response for a runtime test.');assert.equal((await gateway.latest()).jobId,J);assert.equal(paid,1)
  const relogged=createBuyerQuestionGateway({id:A,sessionId:S2,expiresAt:exp},workspace,env)
  assert.equal((await relogged.submit({question,jobId:J2})).jobId,J);assert.equal((await relogged.read(J)).state,'completed');assert.equal(paid,1)
  console.log('PASS real runtime/provider normalization + actual migrations: fixed task, escaped question, exact-cost settlement, JSON object persistence, permanent job idempotency, 24-hour dedupe and read-only new-session recovery')
  withSources=false;const uncited=await gateway.submit({question:'Which agencies help local plumbers answer customer questions?',jobId:J2});assert.equal(uncited.state,'completed');assert.equal(uncited.result.cited,false);assert.equal(uncited.result.citations.length,0);assert.equal(paid,2)
  console.log('PASS valid uncited answer persists with retrieval-only domain excluded from citations')
  revoke=true;await assert.rejects(gateway.submit({question:'Which agencies help local dentists improve their website visibility?',jobId:J3}),{code:'42501'});assert.equal(paid,3)
  await db.exec('set role postgres');const retained=(await db.query('select state,result from picshaw_dataforseo_private.buyer_question_jobs where job_id=$1',[J3])).rows[0];assert.equal(retained.state,'completed');assert.equal(retained.result.cited,false)
  const paidClaims=(await db.query('select outcome,reported_micros from picshaw_dataforseo_private.claims')).rows;assert.equal(paidClaims.length,3);for(const claim of paidClaims){assert.equal(claim.outcome,'confirmed');assert.equal(Number(claim.reported_micros),4000)}
  await db.query('update public.organization_memberships set revoked_at=null where user_id=$1',[A]);await db.exec('set role picshaw_dataforseo');revoke=false
  console.log('PASS in-flight membership revocation preserves charge and durable result while suppressing unauthorized evidence access')
  unknown=true;await assert.rejects(gateway.submit({question:'Which agencies help construction firms earn local customer enquiries?',jobId:J4}));assert.equal(paid,4)
  assert.equal((await gateway.read(J4)).state,'uncertain');assert.equal((await gateway.submit({question:'Which agencies help construction firms earn local customer enquiries?',jobId:J4})).state,'uncertain');assert.equal(paid,4)
  await assert.rejects(gateway.submit({question:'Which agencies help another local company appear in AI answers?',jobId:J5}),{code:'55000'});assert.equal(paid,4)
  await gateway.close();await relogged.close();assert.equal(closed,3)
  console.log('PASS uncertain provider outcome is retained, blocks another paid request and never automatically retries; pools close explicitly')
  console.log('No network or real credentials used. Isolated WASM verifies SQL contracts, not hosted connectivity or true multi-connection concurrency.')
} finally {await db.close()}
