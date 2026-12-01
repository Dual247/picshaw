-- One explicitly requested buyer question; shared account/workspace spend limits.
-- No budget increase, scheduling, credentials, or provider requests are made here.
begin;
grant create on schema picshaw_dataforseo_private to picshaw_dataforseo_owner;

-- Preserve every existing mentions reservation and permit the fixed $0.004 check.
alter table picshaw_dataforseo_private.claims drop constraint claims_reserved_micros_check;
alter table picshaw_dataforseo_private.claims add constraint claims_reserved_micros_check
 check(reserved_micros=4000 or reserved_micros between 101000 and 200000);

create table picshaw_dataforseo_private.buyer_question_jobs (
 job_id text primary key check(job_id ~ '^[a-zA-Z0-9_-]{1,100}$'),
 organization_id uuid not null references public.organizations(id),
 user_id uuid not null references auth.users(id), session_id uuid not null,
 domain text not null check(length(domain) between 3 and 63),
 question text not null check(length(question) between 20 and 500),
 state text not null default 'queued' check(state in('queued','running','completed','failed','uncertain')),
 lease uuid, result jsonb,
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 check((state='queued')=(lease is null)), check((state='completed')=(result is not null))
);
create index buyer_question_jobs_recent on picshaw_dataforseo_private.buyer_question_jobs(organization_id,created_at desc);
alter table picshaw_dataforseo_private.buyer_question_jobs owner to picshaw_dataforseo_owner;
alter table picshaw_dataforseo_private.buyer_question_jobs enable row level security;
alter table picshaw_dataforseo_private.buyer_question_jobs force row level security;
create policy private_owner on picshaw_dataforseo_private.buyer_question_jobs
 to picshaw_dataforseo_owner using(true) with check(true);
revoke all on picshaw_dataforseo_private.buyer_question_jobs from public,anon,authenticated,service_role,picshaw_dataforseo;

create function picshaw_dataforseo_private.question_metadata(j picshaw_dataforseo_private.buyer_question_jobs)
returns jsonb language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('jobId',j.job_id,'domain',j.domain,'question',j.question,'state',j.state,'createdAt',j.created_at,'updatedAt',j.updated_at)
$$;

create function picshaw_dataforseo_private.question_fingerprint(j picshaw_dataforseo_private.buyer_question_jobs)
returns jsonb language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('endpoint','chat_gpt/llm_scraper/live/advanced','domain',j.domain,
  'task',jsonb_build_object('keyword',replace(replace(j.question,'%','%25'),'+','%2B'),
   'location_code',2840,'language_code','en','force_web_search',true))
$$;

create function picshaw_dataforseo_private.enqueue_question(p_user uuid,p_session uuid,p_exp bigint,p_org uuid,p_job text,p_domain text,p_question text)
returns jsonb language plpgsql volatile security definer set search_path='' set statement_timeout='4s' set lock_timeout='2s' as $$
declare j picshaw_dataforseo_private.buyer_question_jobs%rowtype; deadline timestamptz:=clock_timestamp()+interval '4 seconds';
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25001'; end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 if p_job is null or p_job !~ '^[a-zA-Z0-9_-]{1,100}$'
 or p_domain is null or length(p_domain) not between 3 and 63
 or p_domain !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$'
 or p_domain ~ '(^|\.)(localhost|local|internal|test|invalid|onion|home|lan)$' or p_domain ~ '^www\.'
 or p_question is null or length(p_question) not between 20 and 500
 or p_question ~ '[[:cntrl:]]' or p_question ~ U&'[\0080-\009F]'
 or p_question<>btrim(regexp_replace(p_question,'[[:space:]]+',' ','g')) then raise exception 'Invalid question' using errcode='22023'; end if;
 perform 1 from picshaw_dataforseo_private.account_budget where singleton for update;
 select * into j from picshaw_dataforseo_private.buyer_question_jobs where job_id=p_job;
 if found then
  if j.organization_id<>p_org or j.user_id<>p_user then raise exception 'Question unavailable' using errcode='42501'; end if;
  if j.domain<>p_domain or j.question<>p_question then raise exception 'Question conflict' using errcode='23505'; end if;
 else
  if exists(select 1 from picshaw_dataforseo_private.jobs where job_id=p_job)
   or exists(select 1 from picshaw_dataforseo_private.claims where job_id=p_job) then raise exception 'Question conflict' using errcode='23505'; end if;
  select * into j from picshaw_dataforseo_private.buyer_question_jobs
   where organization_id=p_org and domain=p_domain and question=p_question
    and created_at>clock_timestamp()-interval '24 hours' order by created_at desc,job_id desc limit 1;
  if found then
   if j.user_id<>p_user then raise exception 'Question unavailable' using errcode='42501'; end if;
  else
   if (select count(*) from picshaw_dataforseo_private.buyer_question_jobs where organization_id=p_org and created_at>clock_timestamp()-interval '24 hours')>=100
    or exists(select 1 from picshaw_dataforseo_private.buyer_question_jobs where organization_id=p_org and state in('queued','running','uncertain'))
    or exists(select 1 from picshaw_dataforseo_private.jobs where organization_id=p_org and state in('queued','running','uncertain'))
    then raise exception 'Question unavailable' using errcode='55000'; end if;
   insert into picshaw_dataforseo_private.buyer_question_jobs(job_id,organization_id,user_id,session_id,domain,question)
    values(p_job,p_org,p_user,p_session,p_domain,p_question) returning * into j;
  end if;
 end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 if clock_timestamp()>=deadline then raise exception 'Question operation timed out' using errcode='57014'; end if;
 return picshaw_dataforseo_private.question_metadata(j);
end $$;

create function picshaw_dataforseo_private.start_question(p_user uuid,p_session uuid,p_exp bigint,p_org uuid,p_job text)
returns jsonb language plpgsql volatile security definer set search_path='' set statement_timeout='4s' set lock_timeout='2s' as $$
declare j picshaw_dataforseo_private.buyer_question_jobs%rowtype; value jsonb; deadline timestamptz:=clock_timestamp()+interval '4 seconds';
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25001'; end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 select * into j from picshaw_dataforseo_private.buyer_question_jobs
  where job_id=p_job and organization_id=p_org and user_id=p_user and session_id=p_session for update;
 if not found then raise exception 'Question unavailable' using errcode='42501'; end if;
 if j.state='queued' then
  update picshaw_dataforseo_private.buyer_question_jobs set state='running',lease=gen_random_uuid(),updated_at=clock_timestamp()
   where job_id=p_job returning * into j;
  value:=jsonb_build_object('lease',j.lease,'domain',j.domain,'question',j.question);
 else value:=null; end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 if clock_timestamp()>=deadline then raise exception 'Question operation timed out' using errcode='57014'; end if;
 return value;
end $$;

-- Reservation is bound to a durable running question and the exact provider task.
create function picshaw_dataforseo_private.reserve_question(p_user uuid,p_session uuid,p_exp bigint,p_org uuid,p_job text,p_estimate_micros bigint,p_fingerprint text)
returns boolean language plpgsql volatile security definer set search_path='' set statement_timeout='4s' set lock_timeout='2s' as $$
declare a picshaw_dataforseo_private.account_budget%rowtype; w picshaw_dataforseo_private.workspace_budgets%rowtype;
 j picshaw_dataforseo_private.buyer_question_jobs%rowtype; f jsonb;
 deadline timestamptz:=clock_timestamp()+interval '4 seconds'; allowed boolean:=false;
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25001'; end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 if p_job is null or p_estimate_micros is distinct from 4000 or p_fingerprint is null or octet_length(p_fingerprint) not between 1 and 4096
  then raise exception 'Invalid question reservation' using errcode='22023'; end if;
 select * into a from picshaw_dataforseo_private.account_budget where singleton for update;
 select * into w from picshaw_dataforseo_private.workspace_budgets where organization_id=p_org for update;
 select * into j from picshaw_dataforseo_private.buyer_question_jobs
  where job_id=p_job and organization_id=p_org and user_id=p_user and session_id=p_session and state='running' for update;
 if not found then raise exception 'Question unavailable' using errcode='42501'; end if;
 f:=p_fingerprint::jsonb;
 if f is distinct from picshaw_dataforseo_private.question_fingerprint(j) then raise exception 'Invalid question fingerprint' using errcode='22023'; end if;
 if a.enabled and w.enabled and a.consumed_micros+4000<=a.cap_micros and w.consumed_micros+4000<=w.cap_micros
 and not exists(select 1 from picshaw_dataforseo_private.claims where outcome in('reserved','uncertain'))
 and not exists(select 1 from picshaw_dataforseo_private.claims where job_id=p_job)
 and not exists(select 1 from picshaw_dataforseo_private.claims where organization_id=p_org and fingerprint=f::text and created_at>clock_timestamp()-interval '24 hours') then
  insert into picshaw_dataforseo_private.claims(job_id,organization_id,user_id,session_id,fingerprint,reserved_micros,consumed_micros)
   values(p_job,p_org,p_user,p_session,f::text,4000,4000);
  update picshaw_dataforseo_private.account_budget set consumed_micros=consumed_micros+4000 where singleton;
  update picshaw_dataforseo_private.workspace_budgets set consumed_micros=consumed_micros+4000 where organization_id=p_org;
  allowed:=true;
 end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 if clock_timestamp()>=deadline then raise exception 'Question reservation timed out' using errcode='57014'; end if;
 return allowed;
end $$;

create function picshaw_dataforseo_private.valid_question_evidence(r jsonb,j picshaw_dataforseo_private.buyer_question_jobs)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare c jsonb; value jsonb; key text; host text; has_citation boolean:=false;
begin
 if r is null or jsonb_typeof(r) is distinct from 'object' or octet_length(r::text)>524288
 or not(r?&array['source','domain','question','platform','locationCode','languageCode','model','observedAt','retrievedAt','providerTaskId','actualCostUsd','answerText','citations','brands','cited','limitations'])
 or r-array['source','domain','question','platform','locationCode','languageCode','model','observedAt','retrievedAt','providerTaskId','actualCostUsd','answerText','citations','brands','cited','limitations']<>'{}'::jsonb
 or r->>'source' is distinct from 'dataforseo-chatgpt-scraper' or r->>'domain' is distinct from j.domain or r->>'question' is distinct from j.question
 or r->>'platform' is distinct from 'chat_gpt' or r->'locationCode' is distinct from '2840'::jsonb or r->>'languageCode' is distinct from 'en'
 or jsonb_typeof(r->'retrievedAt') is distinct from 'string' or length(r->>'retrievedAt')>100
 or (r->>'retrievedAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$'
 or jsonb_typeof(r->'providerTaskId') is distinct from 'string' or length(r->>'providerTaskId') not between 1 and 100
 or jsonb_typeof(r->'actualCostUsd') is distinct from 'number' or (r->>'actualCostUsd')::numeric<0 or (r->>'actualCostUsd')::numeric>1000000
 or jsonb_typeof(r->'answerText') is distinct from 'string' or length(r->>'answerText')>20000
 or jsonb_typeof(r->'citations') is distinct from 'array' or jsonb_array_length(r->'citations')>100
 or jsonb_typeof(r->'brands') is distinct from 'array' or jsonb_array_length(r->'brands')>50
 or jsonb_typeof(r->'cited') is distinct from 'boolean'
 or jsonb_typeof(r->'limitations') is distinct from 'array' or jsonb_array_length(r->'limitations') not between 1 and 10 then return false; end if;
 foreach key in array array['model','observedAt'] loop
  if r->key<>'null'::jsonb and (jsonb_typeof(r->key) is distinct from 'string' or length(r->>key)>100) then return false; end if;
 end loop;
 for value in select jsonb_array_elements(r->'brands') loop
  if jsonb_typeof(value) is distinct from 'string' or length(value#>>'{}') not between 1 and 200 then return false; end if;
 end loop;
 for value in select jsonb_array_elements(r->'limitations') loop
  if jsonb_typeof(value) is distinct from 'string' or length(value#>>'{}') not between 1 and 500 then return false; end if;
 end loop;
 for c in select jsonb_array_elements(r->'citations') loop
  if jsonb_typeof(c) is distinct from 'object' or not(c?&array['url','title']) or c-array['url','title']<>'{}'::jsonb
  or jsonb_typeof(c->'url') is distinct from 'string' or length(c->>'url')>2048
  or (c->>'url') !~ '^https://[a-z0-9.-]+(:[0-9]{1,5})?(/|$)' or (c->>'url') ~ '[[:cntrl:][:space:]]' or position(chr(92) in c->>'url')>0
  or (c->'title'<>'null'::jsonb and (jsonb_typeof(c->'title') is distinct from 'string' or length(c->>'title')>300)) then return false; end if;
  host:=substring(c->>'url' from '^https://([^/:]+)');
  if length(host)>253 or host !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$'
   or host ~ '(^|\.)(localhost|local|internal|test|invalid|onion|home|lan)$' then return false; end if;
  if host=j.domain or right(host,length(j.domain)+1)='.'||j.domain then has_citation:=true; end if;
 end loop;
 if (r->>'cited')::boolean is distinct from has_citation then return false; end if;
 return true;
exception when others then return false;
end $$;

-- Storage/accounting finalization remains possible after logout; reads reauthorize.
create function picshaw_dataforseo_private.complete_question(p_user uuid,p_session uuid,p_org uuid,p_job text,p_lease uuid,p_evidence jsonb)
returns void language plpgsql volatile security definer set search_path='' set statement_timeout='4s' set lock_timeout='2s' as $$
declare j picshaw_dataforseo_private.buyer_question_jobs%rowtype; c picshaw_dataforseo_private.claims%rowtype;
begin
 select * into j from picshaw_dataforseo_private.buyer_question_jobs
  where job_id=p_job and organization_id=p_org and user_id=p_user and session_id=p_session and lease=p_lease for update;
 if not found then raise exception 'Question unavailable' using errcode='42501'; end if;
 if j.state='completed' then
  if j.result is distinct from p_evidence then raise exception 'Question completion conflict' using errcode='23505'; end if;
  return;
 end if;
 if not picshaw_dataforseo_private.valid_question_evidence(p_evidence,j) then raise exception 'Invalid question evidence' using errcode='22023'; end if;
 select * into c from picshaw_dataforseo_private.claims
  where job_id=p_job and organization_id=p_org and user_id=p_user and session_id=p_session and outcome='confirmed';
 if c.job_id is null or c.fingerprint::jsonb is distinct from picshaw_dataforseo_private.question_fingerprint(j)
  or c.reported_micros<>ceil((p_evidence->>'actualCostUsd')::numeric*1000000)::bigint then raise exception 'Question accounting unavailable' using errcode='55000'; end if;
 update picshaw_dataforseo_private.buyer_question_jobs set state='completed',result=p_evidence,updated_at=clock_timestamp() where job_id=p_job;
end $$;

create function picshaw_dataforseo_private.fail_question(p_user uuid,p_session uuid,p_org uuid,p_job text,p_lease uuid,p_reason text)
returns void language plpgsql volatile security definer set search_path='' set statement_timeout='4s' set lock_timeout='2s' as $$
declare j picshaw_dataforseo_private.buyer_question_jobs%rowtype;
begin
 if p_reason is distinct from 'unavailable' then raise exception 'Invalid failure' using errcode='22023'; end if;
 select * into j from picshaw_dataforseo_private.buyer_question_jobs
  where job_id=p_job and organization_id=p_org and user_id=p_user and session_id=p_session and lease=p_lease for update;
 if not found then raise exception 'Question unavailable' using errcode='42501'; end if;
 if j.state='completed' then raise exception 'Question completion conflict' using errcode='23505'; end if;
 update picshaw_dataforseo_private.buyer_question_jobs
  set state=case when exists(select 1 from picshaw_dataforseo_private.claims where job_id=p_job and outcome in('reserved','uncertain')) then 'uncertain' else 'failed' end,
   updated_at=clock_timestamp() where job_id=p_job;
end $$;

create function picshaw_dataforseo_private.read_question(p_user uuid,p_session uuid,p_exp bigint,p_org uuid,p_job text)
returns jsonb language plpgsql volatile security definer set search_path='' set statement_timeout='4s' set lock_timeout='2s' as $$
declare j picshaw_dataforseo_private.buyer_question_jobs%rowtype; deadline timestamptz:=clock_timestamp()+interval '4 seconds';
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25001'; end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 select * into j from picshaw_dataforseo_private.buyer_question_jobs where job_id=p_job and organization_id=p_org and user_id=p_user;
 if not found then raise exception 'Question unavailable' using errcode='42501'; end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 if clock_timestamp()>=deadline then raise exception 'Question operation timed out' using errcode='57014'; end if;
 return picshaw_dataforseo_private.question_metadata(j)||jsonb_build_object('result',j.result);
end $$;

create function picshaw_dataforseo_private.latest_question(p_user uuid,p_session uuid,p_exp bigint,p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set statement_timeout='4s' set lock_timeout='2s' as $$
declare j picshaw_dataforseo_private.buyer_question_jobs%rowtype; deadline timestamptz:=clock_timestamp()+interval '4 seconds';
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Read committed required' using errcode='25001'; end if;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 select * into j from picshaw_dataforseo_private.buyer_question_jobs where organization_id=p_org and user_id=p_user order by created_at desc,job_id desc limit 1;
 perform picshaw_dataforseo_private.authorize(p_user,p_session,p_exp,p_org);
 if clock_timestamp()>=deadline then raise exception 'Question operation timed out' using errcode='57014'; end if;
 if j.job_id is null then return null; end if;
 return picshaw_dataforseo_private.question_metadata(j)||jsonb_build_object('result',j.result);
end $$;

do $$ declare signature text; begin
 foreach signature in array array[
  'question_metadata(picshaw_dataforseo_private.buyer_question_jobs)',
  'question_fingerprint(picshaw_dataforseo_private.buyer_question_jobs)',
  'valid_question_evidence(jsonb,picshaw_dataforseo_private.buyer_question_jobs)'
 ] loop
  execute 'revoke all on function picshaw_dataforseo_private.'||signature||' from public,anon,authenticated,service_role,picshaw_dataforseo';
  execute 'alter function picshaw_dataforseo_private.'||signature||' owner to picshaw_dataforseo_owner';
 end loop;
 foreach signature in array array[
  'enqueue_question(uuid,uuid,bigint,uuid,text,text,text)',
  'start_question(uuid,uuid,bigint,uuid,text)',
  'reserve_question(uuid,uuid,bigint,uuid,text,bigint,text)',
  'complete_question(uuid,uuid,uuid,text,uuid,jsonb)',
  'fail_question(uuid,uuid,uuid,text,uuid,text)',
  'read_question(uuid,uuid,bigint,uuid,text)',
  'latest_question(uuid,uuid,bigint,uuid)'
 ] loop
  execute 'revoke all on function picshaw_dataforseo_private.'||signature||' from public,anon,authenticated,service_role';
  execute 'alter function picshaw_dataforseo_private.'||signature||' owner to picshaw_dataforseo_owner';
  execute 'grant execute on function picshaw_dataforseo_private.'||signature||' to picshaw_dataforseo';
 end loop;
end $$;
revoke create on schema picshaw_dataforseo_private from picshaw_dataforseo_owner;
commit;
