import 'server-only'
import postgres from 'postgres'
import { createSupabasePoolerTls } from '../supabase/database-tls'
import type { WorkspaceActor } from '../supabase/workspace-runtime'
import { dataForSeoMicros } from './dataforseo-runtime'
import type { SpendLedger } from './dataforseo-provider'
import { fetchBuyerQuestion, planBuyerQuestion } from './buyer-question-provider'
import type { BuyerQuestionJob } from './buyer-question-types'

type Environment = Record<string, string | undefined>
export type BuyerQuestionGateway = {
  submit(input: { question: string; jobId: string }): Promise<BuyerQuestionJob>
  read(jobId: string): Promise<BuyerQuestionJob>
  latest(): Promise<BuyerQuestionJob | null>
  close(): Promise<void>
}
export class BuyerQuestionNotStartedError extends Error {
  constructor() { super('The buyer-question check was not submitted.') }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function job(value: unknown, requireResult = true): BuyerQuestionJob {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Question unavailable')
  const row = value as BuyerQuestionJob
  if (!uuid.test(row.jobId) || typeof row.domain !== 'string' || typeof row.question !== 'string' || !['queued','running','completed','failed','uncertain'].includes(row.state) || typeof row.createdAt !== 'string') throw Error('Question unavailable')
  if (requireResult && row.state === 'completed' && (!row.result || row.result.source !== 'dataforseo-chatgpt-scraper' || row.result.domain !== row.domain || row.result.question !== row.question)) throw Error('Question unavailable')
  return { jobId: row.jobId, domain: row.domain, question: row.question, state: row.state, createdAt: row.createdAt, updatedAt: row.updatedAt,
    ...(row.state === 'completed' && row.result ? { result: row.result } : {}) }
}

export function createBuyerQuestionGateway(actor: WorkspaceActor, workspace: { id: string; site: string }, env: Environment = process.env): BuyerQuestionGateway | null {
  if (env.VERCEL !== '1' || env.VERCEL_ENV !== 'production' || env.PIC_SHAW_AUTH_ORIGIN !== 'https://app.picshaw.com' || env.PIC_SHAW_PORTAL_ACCESS_MODE !== 'pilot' || env.PIC_SHAW_DATAFORSEO_ENABLED !== 'true') return null
  if (![actor.id, actor.sessionId, workspace.id].every(id => uuid.test(id)) || !Number.isSafeInteger(actor.expiresAt) || actor.expiresAt <= Date.now()/1000) return null
  const ref = /^https:\/\/([a-z]{20})\.supabase\.co\/?$/.exec(env.NEXT_PUBLIC_SUPABASE_URL ?? '')?.[1]
  const host = env.PIC_SHAW_DATAFORSEO_DB_HOST ?? '', password = env.PIC_SHAW_DATAFORSEO_DB_PASSWORD ?? ''
  if (!ref || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.pooler\.supabase\.com$/.test(host) || password.length < 32 || password.length > 256) return null
  const sql = postgres({ host, port: 6543, database: 'postgres', username: `picshaw_dataforseo.${ref}`, password,
    ssl: createSupabasePoolerTls(host), prepare: false, max: 2, max_pipeline: 1, connect_timeout: 2, queue_timeout: 2,
    query_timeout: 3, cancel_timeout: 1, idle_timeout: 10, max_lifetime: 60, fetch_types: false, onnotice: () => {}, debug: false })
  const read = async (jobId: string) => {
    if (!uuid.test(jobId)) throw Error('Question unavailable')
    const rows = await sql`select picshaw_dataforseo_private.read_question(${actor.id}::uuid,${actor.sessionId}::uuid,${actor.expiresAt}::bigint,${workspace.id}::uuid,${jobId}::text) as value`.signal(AbortSignal.timeout(4000))
    if (rows.length !== 1) throw Error('Question unavailable')
    return job(rows[0].value)
  }
  return {
    submit: async ({question, jobId}) => {
      // Every check here is before enqueue. Nothing has been submitted if this
      // specific error is returned; later errors never make that claim.
      let plan: ReturnType<typeof planBuyerQuestion>
      const login = env.DATAFORSEO_LOGIN, apiPassword = env.DATAFORSEO_PASSWORD
      try {
        if (!uuid.test(jobId) || !login || !apiPassword || /[:\r\n]/.test(login) || /[\r\n]/.test(apiPassword)) throw Error()
        plan = planBuyerQuestion({ domain: workspace.site, question })
        const domains = (env.PIC_SHAW_DATAFORSEO_APPROVED_DOMAINS ?? '').split(',')
        if (!domains.length || domains.length > 20 || !domains.includes(plan.domain)) throw Error()
        for (const domain of domains) if (planBuyerQuestion({domain, question: plan.question}).domain !== domain) throw Error()
      } catch { throw new BuyerQuestionNotStartedError() }
      const enqueued = await sql`select picshaw_dataforseo_private.enqueue_question(${actor.id}::uuid,${actor.sessionId}::uuid,${actor.expiresAt}::bigint,${workspace.id}::uuid,${jobId}::text,${plan.domain}::text,${plan.question}::text) as value`.signal(AbortSignal.timeout(4000))
      if (enqueued.length !== 1) throw Error('Question unavailable')
      const queued = job(enqueued[0].value, false)
      if (queued.state !== 'queued') return read(queued.jobId)
      const started = await sql`select picshaw_dataforseo_private.start_question(${actor.id}::uuid,${actor.sessionId}::uuid,${actor.expiresAt}::bigint,${workspace.id}::uuid,${queued.jobId}::text) as value`.signal(AbortSignal.timeout(4000))
      if (started.length !== 1) throw Error('Question unavailable')
      if (started[0].value === null) return read(queued.jobId)
      const lease = started[0].value as { lease: string; domain: string; question: string }
      if (!uuid.test(lease.lease) || lease.domain !== plan.domain || lease.question !== plan.question) throw Error('Question unavailable')
      const ledger: SpendLedger = {
        reserve: async input => {
          if (input.workspaceId !== workspace.id || input.jobId !== queued.jobId) throw Error('Question unavailable')
          const rows = await sql`select picshaw_dataforseo_private.reserve_question(${actor.id}::uuid,${actor.sessionId}::uuid,${actor.expiresAt}::bigint,${workspace.id}::uuid,${queued.jobId}::text,${dataForSeoMicros(input.estimatedMaxUsd)}::bigint,${input.fingerprint}::text) as allowed`.signal(AbortSignal.timeout(4000))
          return rows.length === 1 && rows[0].allowed === true
        },
        settle: async input => {
          if (input.workspaceId !== workspace.id || input.jobId !== queued.jobId) throw Error('Question unavailable')
          await sql`select picshaw_dataforseo_private.settle(${actor.id}::uuid,${actor.sessionId}::uuid,${actor.expiresAt}::bigint,${workspace.id}::uuid,${queued.jobId}::text,${dataForSeoMicros(input.chargedUsd)}::bigint,${input.outcome}::text)`.signal(AbortSignal.timeout(4000))
        },
      }
      try {
        const evidence = await fetchBuyerQuestion({ domain: lease.domain, question: lease.question }, { enabled: true, consent: true,
          login, password: apiPassword, workspaceId: workspace.id, jobId: queued.jobId, ledger })
        // Text binding avoids postgres.js encoding serialized JSON a second time.
        await sql`select picshaw_dataforseo_private.complete_question(${actor.id}::uuid,${actor.sessionId}::uuid,${workspace.id}::uuid,${queued.jobId}::text,${lease.lease}::uuid,${JSON.stringify(evidence)}::text::jsonb)`.signal(AbortSignal.timeout(4000))
      } catch {
        // A timed-out completion may have committed. Read only; never re-dispatch.
        try { const current = await read(queued.jobId); if (current.state === 'completed') return current } catch { /* No in-memory fallback evidence. */ }
        try { await sql`select picshaw_dataforseo_private.fail_question(${actor.id}::uuid,${actor.sessionId}::uuid,${workspace.id}::uuid,${queued.jobId}::text,${lease.lease}::uuid,${'unavailable'}::text)`.signal(AbortSignal.timeout(4000)) } catch { /* Durable running jobs cannot be automatically reclaimed. */ }
        throw Error('Question unavailable')
      }
      return read(queued.jobId)
    },
    read,
    latest: async () => {
      const rows = await sql`select picshaw_dataforseo_private.latest_question(${actor.id}::uuid,${actor.sessionId}::uuid,${actor.expiresAt}::bigint,${workspace.id}::uuid) as value`.signal(AbortSignal.timeout(4000))
      if (rows.length !== 1) throw Error('Question unavailable')
      return rows[0].value === null ? null : job(rows[0].value)
    },
    close: async () => { await sql.end({timeout: 1}) },
  }
}
