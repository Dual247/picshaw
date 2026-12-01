import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// A disposable WASM database only. No credentials, network or hosted DB access.
const { PGlite } = await import(pathToFileURL(resolve(process.argv[2] ?? 'validation/tenant-database-tooling/node_modules/@electric-sql/pglite/dist/index.js')).href)
const db = new PGlite()
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const A='10000000-0000-4000-8000-000000000001', B='20000000-0000-4000-8000-000000000001'
const SA='10000000-0000-4000-8000-000000000002', SB='20000000-0000-4000-8000-000000000002', SA2='10000000-0000-4000-8000-000000000004'
const OA='10000000-0000-4000-8000-000000000003', OB='20000000-0000-4000-8000-000000000003'
const exp = Math.floor(Date.now()/1000)+3600
const Q = 'Which local agencies help businesses appear in AI search?'
const query = (sql,params) => db.query(sql,params).then(result=>result.rows[0]?.value)
const enqueue = (id,question=Q,domain='example.com',u=A,s=SA,o=OA,e=exp) => query('select picshaw_dataforseo_private.enqueue_question($1,$2,$3,$4,$5,$6,$7) as value',[u,s,e,o,id,domain,question])
const start = (id,u=A,s=SA,o=OA,e=exp) => query('select picshaw_dataforseo_private.start_question($1,$2,$3,$4,$5) as value',[u,s,e,o,id])
const get = (id,u=A,s=SA,o=OA,e=exp) => query('select picshaw_dataforseo_private.read_question($1,$2,$3,$4,$5) as value',[u,s,e,o,id])
const latest = (u=A,s=SA,o=OA,e=exp) => query('select picshaw_dataforseo_private.latest_question($1,$2,$3,$4) as value',[u,s,e,o])
const fingerprint = (question=Q,domain='example.com') => JSON.stringify({endpoint:'chat_gpt/llm_scraper/live/advanced',domain,task:{keyword:question.replaceAll('%','%25').replaceAll('+','%2B'),location_code:2840,language_code:'en',force_web_search:true}})
const reserve = (id,fp=fingerprint(),micros=4000,u=A,s=SA,o=OA,e=exp) => query('select picshaw_dataforseo_private.reserve_question($1,$2,$3,$4,$5,$6,$7) as value',[u,s,e,o,id,micros,fp])
const settle = (id,micros=4000,outcome='confirmed',u=A,s=SA,o=OA,e=exp) => query('select picshaw_dataforseo_private.settle($1,$2,$3,$4,$5,$6,$7) as value',[u,s,e,o,id,micros,outcome])
const complete = (id,lease,value,u=A,s=SA,o=OA) => query('select picshaw_dataforseo_private.complete_question($1,$2,$3,$4,$5,$6::text::jsonb) as value',[u,s,o,id,lease,JSON.stringify(value)])
const fail = (id,lease,reason='unavailable',u=A,s=SA,o=OA) => query('select picshaw_dataforseo_private.fail_question($1,$2,$3,$4,$5,$6) as value',[u,s,o,id,lease,reason])
const oldReserve = (id,u=A,s=SA,o=OA) => query('select picshaw_dataforseo_private.reserve($1,$2,$3,$4,$5,$6,$7) as value',[u,s,exp,o,id,120000,JSON.stringify({limit:20,domain:id+'.example.com'})])
const evidence = (question=Q,domain='example.com') => ({source:'dataforseo-chatgpt-scraper',domain,question,platform:'chat_gpt',locationCode:2840,languageCode:'en',model:'Synthetic model',observedAt:'2026-11-30 22:00:00 +00:00',retrievedAt:'2026-11-30T22:00:01.000Z',providerTaskId:'synthetic-provider-task',actualCostUsd:.004,answerText:'Synthetic response for testing only.',citations:[{url:`https://${domain}/services`,title:'Synthetic business'}],brands:['Example'],cited:true,limitations:['One synthetic observation. No visibility score or traffic forecast.']})
const role = name => db.exec(`set role ${name}`)
const rejects = (fn,code) => assert.rejects(fn,{code})
async function admin(fn) { await role('postgres');try { return await fn() } finally { await role('picshaw_dataforseo') } }
const consumed = () => admin(async()=>Number((await db.query('select consumed_micros from picshaw_dataforseo_private.account_budget')).rows[0].consumed_micros))
let passed=0
async function test(name,fn) { await fn();passed++;console.log(`PASS ${name}`) }

try {
 await db.exec(read('../supabase/tests/bootstrap.sql'))
 for(const name of readdirSync(new URL('../supabase/migrations/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort()) await db.exec(read('../supabase/migrations/'+name))
 await db.query('insert into auth.users(id,email_confirmed_at) values($1,now()),($2,now())',[A,B])
 await db.query('insert into auth.sessions(id,user_id) values($1,$2),($3,$4),($5,$2)',[SA,A,SB,B,SA2])
 await db.query("insert into public.organizations(id,name) values($1,'Synthetic A'),($2,'Synthetic B')",[OA,OB])
 await db.query("insert into public.organization_memberships(organization_id,user_id,role) values($1,$2,'owner'),($3,$4,'owner'),($1,$4,'admin')",[OA,A,OB,B])
 await db.exec('update picshaw_dataforseo_private.account_budget set enabled=true,cap_micros=10000000')
 await db.query('insert into picshaw_dataforseo_private.workspace_budgets(organization_id,enabled,cap_micros) values($1,true,10000000),($2,true,10000000)',[OA,OB])
 await role('picshaw_dataforseo')

 await test('browser and service roles cannot execute question RPCs',async()=>{
  for(const r of ['anon','authenticated','service_role']) {
   await role(r)
   for(const operation of [()=>enqueue('denied'),()=>start('denied'),()=>get('denied'),()=>latest(),()=>reserve('denied'),()=>complete('denied',SA,evidence()),()=>fail('denied',SA)]) await rejects(operation,'42501')
  }
  await role('picshaw_dataforseo')
 })
 await test('runtime cannot directly access records budgets or validation helpers',async()=>{
  await rejects(()=>db.query('select * from picshaw_dataforseo_private.buyer_question_jobs'),'42501')
  await rejects(()=>db.query('delete from picshaw_dataforseo_private.buyer_question_jobs'),'42501')
  await rejects(()=>db.query('update picshaw_dataforseo_private.account_budget set cap_micros=999999999'),'42501')
  await rejects(()=>db.query('select picshaw_dataforseo_private.question_metadata(null)'),'42501')
 })
 await test('table forces RLS and only existing private owner has a policy',async()=>admin(async()=>{
  const table=(await db.query("select relrowsecurity,relforcerowsecurity from pg_class where oid='picshaw_dataforseo_private.buyer_question_jobs'::regclass")).rows[0]
  assert.deepEqual(table,{relrowsecurity:true,relforcerowsecurity:true})
  const policies=(await db.query("select policyname,roles from pg_policies where schemaname='picshaw_dataforseo_private' and tablename='buyer_question_jobs'")).rows
  assert.equal(policies.length,1);assert.equal(policies[0].policyname,'private_owner');assert.deepEqual(policies[0].roles,['picshaw_dataforseo_owner'])
 }))
 await test('expired mismatched and cross-workspace actors are rejected',async()=>{
  await rejects(()=>enqueue('bad',Q,'example.com',A,SB),'28000')
  await rejects(()=>enqueue('bad',Q,'example.com',A,SA,OA,1),'28000')
  await rejects(()=>enqueue('bad',Q,'example.com',A,SA,OB),'42501')
  assert.equal(await latest(),null)
 })
 await test('domain and normalized public-question input is bounded',async()=>{
  for(const domain of ['www.example.com','https://example.com','EXAMPLE.COM','127.0.0.1','a.internal','a:b@example.com']) await rejects(()=>enqueue('bad',Q,domain),'22023')
  for(const question of ['too short','x'.repeat(501),' '+Q,Q+' ',Q.replace(' ','  '),Q+'\n',Q+'\t',Q+'\u0085']) await rejects(()=>enqueue('bad',question),'22023')
  await rejects(()=>enqueue('bad!job'),'22023')
 })
 await test('durable enqueue is idempotent and same question deduplicates for 24 hours',async()=>{
  const first=await enqueue('question-1');assert.equal(first.state,'queued');assert.equal(first.result,undefined)
  assert.equal((await enqueue('question-1')).jobId,'question-1')
  assert.equal((await enqueue('duplicate-id')).jobId,'question-1')
  await rejects(()=>enqueue('question-1',Q+' More?'),'23505')
  await rejects(()=>enqueue('question-1',Q,'other.com'),'23505')
 })
 await test('another user cannot read or deduplicate private results in same workspace',async()=>{
  await rejects(()=>get('question-1',B,SB,OA),'42501')
  await rejects(()=>enqueue('another-user',Q,'example.com',B,SB,OA),'42501')
  await rejects(()=>get('question-1',B,SB,OB),'42501')
  assert.equal(await latest(B,SB,OA),null)
 })
 await test('new session may recover own job but cannot dispatch original session job',async()=>{
  assert.equal((await get('question-1',A,SA2)).state,'queued')
  await rejects(()=>start('question-1',A,SA2),'42501')
  await rejects(()=>reserve('question-1'),'42501')
  await rejects(()=>enqueue('another-question',Q+' Next?'),'55000')
 })
 let lease
 await test('exactly one lease starts the question',async()=>{
  const started=await start('question-1');lease=started.lease
  assert.equal(started.domain,'example.com');assert.equal(started.question,Q);assert.match(lease,/^[a-f0-9-]{36}$/)
  assert.equal(await start('question-1'),null)
 })
 await test('reservation validates fixed price and exact persisted task',async()=>{
  for(const price of [0,1,3999,4001,120000]) await rejects(()=>reserve('question-1',fingerprint(),price),'22023')
  for(const fp of [fingerprint(Q+' changed'),fingerprint(Q,'other.com'),JSON.stringify({endpoint:'different'}),JSON.stringify({...JSON.parse(fingerprint()),extra:true})]) await rejects(()=>reserve('question-1',fp),'22023')
  assert.equal(await consumed(),0)
  assert.equal(await reserve('question-1'),true);assert.equal(await consumed(),4000)
  assert.equal(await reserve('question-1'),false)
 })
 await test('shared unresolved claim freezes mentions and every question workspace',async()=>{
  assert.equal(await oldReserve('blocked-mentions'),false)
  await enqueue('question-b',Q,'other.com',B,SB,OB);const b=await start('question-b',B,SB,OB)
  assert.equal(await reserve('question-b',fingerprint(Q,'other.com'),4000,B,SB,OB),false)
  await fail('question-b',b.lease,'unavailable',B,SB,OB)
  assert.equal((await get('question-b',B,SB,OB)).state,'failed')
 })
 await test('completion needs exact lease and confirmed accounting',async()=>{
  await rejects(()=>complete('question-1',SA,evidence()),'42501')
  await rejects(()=>complete('question-1',lease,evidence()),'55000')
  await settle('question-1')
  await rejects(()=>complete('question-1',lease,{...evidence(),actualCostUsd:.005}),'55000')
 })
 await test('malformed evidence unsafe links and invented citation flags are rejected',async()=>{
  const mutations=[r=>r.extra='unexpected',r=>delete r.model,r=>r.domain='other.com',r=>r.question+='changed',r=>r.source='other',r=>r.platform='google',r=>r.locationCode=2826,r=>r.answerText='x'.repeat(20001),r=>r.model='x'.repeat(101),r=>r.observedAt={},r=>r.actualCostUsd=-1,r=>r.cited=false,r=>r.brands=['x'.repeat(201)],r=>r.brands=Array(51).fill('x'),r=>r.limitations=[],r=>r.limitations=['x'.repeat(501)],r=>r.citations[0].extra=true,r=>r.citations[0].title='x'.repeat(301)]
  for(const url of ['javascript:alert(1)','http://example.com/','https://user:pass@example.com/','https://127.0.0.1/','https://local.internal/','https://example.com\\@other.com/','https://example.com/ white','https://example.com.evil.org/']) mutations.push(r=>r.citations[0].url=url)
  for(const mutate of mutations) { const value=evidence();mutate(value);await rejects(()=>complete('question-1',lease,value),'22023') }
  await rejects(()=>complete('question-1',lease,JSON.stringify(evidence())),'22023')
 })
 await test('complete persists one normalized object and exact replay is idempotent',async()=>{
  await complete('question-1',lease,evidence());await complete('question-1',lease,evidence())
  assert.deepEqual((await get('question-1')).result,evidence())
  assert.equal((await latest()).jobId,'question-1')
  await rejects(()=>complete('question-1',lease,{...evidence(),answerText:'changed'}),'23505')
  await rejects(()=>fail('question-1',lease),'23505');assert.equal(await start('question-1'),null)
  assert.equal(await consumed(),4000)
 })
 await test('saved recovery and same-day reuse never reserve again',async()=>{
  assert.equal((await enqueue('new-click')).jobId,'question-1')
  assert.deepEqual((await get('question-1',A,SA2)).result,evidence())
  for(let i=0;i<3;i++){await latest();await get('question-1')}
  assert.equal(await consumed(),4000)
 })
 await test('fresh membership and session checks protect saved evidence',async()=>{
  await admin(()=>db.query('update public.organization_memberships set revoked_at=clock_timestamp() where user_id=$1 and organization_id=$2',[A,OA]))
  await rejects(()=>get('question-1'),'42501');await rejects(()=>latest(),'42501')
  await admin(()=>db.query('update public.organization_memberships set revoked_at=null where user_id=$1 and organization_id=$2',[A,OA]))
  await rejects(()=>get('question-1',A,SA,OA,1),'28000')
 })
 await test('literal percent and plus are encoded only in provider fingerprint',async()=>{
  const question='Which agencies support 100% local growth and 50+ staff?'
  await enqueue('question-encoded',question);const job=await start('question-encoded')
  const wrong=JSON.parse(fingerprint(question));wrong.task.keyword=question
  await rejects(()=>reserve('question-encoded',JSON.stringify(wrong)),'22023')
  assert.equal(await reserve('question-encoded',fingerprint(question)),true);await settle('question-encoded')
  const value=evidence(question);value.citations=[{url:'https://help.example.com/advice',title:null}];value.model=null;value.observedAt=null
  await complete('question-encoded',job.lease,value)
  assert.equal((await get('question-encoded')).result.question,question)
 })
 await test('valid result without source citations is saved without a visibility conclusion',async()=>{
  const question='Which agencies support local search in a new town?'
  await enqueue('question-empty',question);const job=await start('question-empty')
  assert.equal(await reserve('question-empty',fingerprint(question)),true);await settle('question-empty')
  const value={...evidence(question),citations:[],cited:false,brands:[]}
  await complete('question-empty',job.lease,value);assert.equal((await get('question-empty')).result.cited,false)
 })
 await test('unknown result freezes new spend and never becomes a zero-result success',async()=>{
  const question='Which agencies support local business visibility this month?'
  await enqueue('question-uncertain',question);const job=await start('question-uncertain')
  assert.equal(await reserve('question-uncertain',fingerprint(question)),true)
  await settle('question-uncertain',4000,'uncertain');await fail('question-uncertain',job.lease)
  assert.equal((await get('question-uncertain')).state,'uncertain');assert.equal((await get('question-uncertain')).result,null)
  assert.equal(await start('question-uncertain'),null);assert.equal(await oldReserve('frozen'),false)
  await rejects(()=>enqueue('blocked-question',Q+' New?'),'55000')
  await rejects(()=>complete('question-uncertain',job.lease,evidence(question)),'55000')
  // Reconciliation stores the original answer; it never submits another request.
  await settle('question-uncertain');await complete('question-uncertain',job.lease,evidence(question))
 })
 await test('incurred charges and result can finalize after logout while reads fail',async()=>{
  const question='Which agencies support companies that provide dental care?'
  await enqueue('question-logout',question);const job=await start('question-logout');assert.equal(await reserve('question-logout',fingerprint(question)),true)
  await admin(()=>db.query('delete from auth.sessions where id=$1',[SA]))
  await settle('question-logout');await complete('question-logout',job.lease,evidence(question))
  await rejects(()=>get('question-logout'),'28000')
  assert.deepEqual((await get('question-logout',A,SA2)).result,evidence(question))
  await admin(()=>db.query('insert into auth.sessions(id,user_id) values($1,$2)',[SA,A]))
 })
 await test('fixed-price new checks respect existing account and workspace caps',async()=>{
  const question='Which agencies help local plumbing companies get found online?'
  await enqueue('question-cap',question);const job=await start('question-cap')
  await admin(()=>db.exec('update picshaw_dataforseo_private.account_budget set cap_micros=consumed_micros'))
  assert.equal(await reserve('question-cap',fingerprint(question)),false)
  await admin(()=>db.exec('update picshaw_dataforseo_private.account_budget set cap_micros=10000000;update picshaw_dataforseo_private.workspace_budgets set cap_micros=consumed_micros'))
  assert.equal(await reserve('question-cap',fingerprint(question)),false)
  await fail('question-cap',job.lease);assert.equal((await get('question-cap')).state,'failed')
  await admin(()=>db.exec('update picshaw_dataforseo_private.workspace_budgets set cap_micros=10000000'))
 })
 await test('24-hour reuse expires while original job ID remains permanently idempotent',async()=>{
  await admin(()=>db.exec("update picshaw_dataforseo_private.buyer_question_jobs set created_at=clock_timestamp()-interval '25 hours' where job_id='question-1';update picshaw_dataforseo_private.claims set created_at=clock_timestamp()-interval '25 hours' where job_id='question-1'"))
  assert.equal((await enqueue('question-1')).jobId,'question-1')
  assert.equal((await enqueue('question-fresh')).jobId,'question-fresh')
  const job=await start('question-fresh');assert.equal(await reserve('question-fresh'),true);await settle('question-fresh');await complete('question-fresh',job.lease,evidence())
 })
 await test('existing mentions reservations still work after the new migration',async()=>{
  assert.equal(await oldReserve('old-mentions-success'),true)
  await settle('old-mentions-success',100000)
  assert.equal(await oldReserve('old-mentions-success'),false)
 })
 await test('workspace daily job bound prevents unbounded prompt creation',async()=>{
  await admin(()=>db.query("insert into picshaw_dataforseo_private.buyer_question_jobs(job_id,organization_id,user_id,session_id,domain,question,state,lease) select 'rate-'||n,$1,$2,$3,'other.com','Synthetic buyer question number '||n,'failed',$3 from generate_series(1,99) as n",[OB,B,SB]))
  await rejects(()=>enqueue('over-daily-limit','Which local companies can support the next campaign?','other.com',B,SB,OB),'55000')
 })
 await test('non-read-committed transactions cannot create or read checks',async()=>{
  await db.exec('begin isolation level repeatable read');await rejects(()=>latest(),'25001');await db.exec('rollback')
  await db.exec('begin isolation level repeatable read');await rejects(()=>enqueue('isolation'),'25001');await db.exec('rollback')
 })
 console.log(`${passed} buyer-question database scenarios passed. Mock Auth / isolated WASM; no hosted requests or true concurrent-connection claim.`)
} finally { await db.close() }
