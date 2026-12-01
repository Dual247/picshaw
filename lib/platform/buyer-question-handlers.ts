import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import type { CookieOptions } from '@supabase/ssr'
import { AUTH_RESPONSE_HEADERS, createRequestSupabaseClient } from '../supabase/server'
import { readPortalConfig, type PortalEnvironment } from '../supabase/portal-config'
import { requireWorkspaceActor, deploymentWorkspaceStore, type WorkspaceActor } from '../supabase/workspace-runtime'
import { checkDeploymentAuthAdmission, type AuthAdmission } from '../supabase/auth-admission'
import { createBuyerQuestionGateway, BuyerQuestionNotStartedError, type BuyerQuestionGateway } from './buyer-question-runtime'
import { normalizeBuyerQuestion } from './buyer-question-provider'
import type { BuyerQuestionJob, PublicBuyerQuestionJob } from './buyer-question-types'

function publicJob(job: BuyerQuestionJob | null): PublicBuyerQuestionJob | null {
  if (!job) return null
  const result = job.result
  return { jobId: job.jobId, domain: job.domain, question: job.question, state: job.state, createdAt: job.createdAt, updatedAt: job.updatedAt,
    ...(result ? { result: { domain: result.domain, question: result.question, platform: result.platform, locationCode: result.locationCode,
      languageCode: result.languageCode, model: result.model, observedAt: result.observedAt, retrievedAt: result.retrievedAt,
      answerText: result.answerText, citations: result.citations.map(source => ({url: source.url, title: source.title})),
      brands: [...result.brands], cited: result.cited, limitations: [...result.limitations] } } : {}) }
}
type Environment = PortalEnvironment & { PIC_SHAW_DATAFORSEO_ENABLED?: string }
type Dependencies = {
  env?: Environment
  createClient?: typeof createRequestSupabaseClient
  workspace?: ReturnType<typeof deploymentWorkspaceStore>
  gateway?: (actor: WorkspaceActor, workspace: {id: string; site: string}) => BuyerQuestionGateway | null
  admit?: AuthAdmission
}
async function smallBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw Error()
  const reader = request.body?.getReader()
  if (!reader) throw Error()
  let bytes = 0, text = '', timer: ReturnType<typeof setTimeout> | undefined
  const decoder = new TextDecoder('utf-8', {fatal: true})
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(Error()); void reader.cancel().catch(() => {}) }, 3000) })
  try {
    while (true) { const part = await Promise.race([reader.read(), deadline]); if (part.done) break
      bytes += part.value.byteLength
      if (bytes > 4096) { void reader.cancel().catch(() => {}); throw Error() }
      text += decoder.decode(part.value, {stream: true}) }
    text += decoder.decode()
  } finally { clearTimeout(timer); reader.releaseLock() }
  const value: unknown = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error()
  return value as Record<string, unknown>
}

export async function handleBuyerQuestion(request: NextRequest, action: 'submit' | 'read' | 'latest', deps: Dependencies = {}) {
  const writes = new Map<string, {name: string; value: string; options: CookieOptions}>()
  const current = new Map(request.cookies.getAll().map(({name, value}) => [name, value]))
  const headers = new Headers({...AUTH_RESPONSE_HEADERS, 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff'})
  let mayHaveStarted = false, gateway: BuyerQuestionGateway | null = null
  const finish = (body: unknown, status = 200) => {
    const response = NextResponse.json(body, {status, headers})
    for (const cookie of writes.values()) response.cookies.set(cookie.name, cookie.value, cookie.options)
    return response
  }
  const unavailable = (error: string, status: number, definitelyNotStarted = false) => finish({error,
    ...(action === 'submit' && (!mayHaveStarted || definitelyNotStarted) ? {submission: 'not_started'} : {})}, status)
  let config
  try { config = readPortalConfig(deps.env) } catch { return unavailable('Buyer-question checks are not configured yet.', 503) }
  if (request.headers.get('host') !== 'app.picshaw.com' || new URL(request.url).origin !== config.origin || request.method !== 'POST' || request.headers.get('origin') !== config.origin || (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') || request.nextUrl.search) return unavailable('Open the portal to continue.', 403)
  const workspace = deps.workspace === undefined ? deploymentWorkspaceStore() : deps.workspace
  if (config.accessMode !== 'pilot' || !config.sessionEnabled || (deps.env ?? process.env).PIC_SHAW_DATAFORSEO_ENABLED !== 'true' || !workspace) return unavailable('Buyer-question checks are not enabled for this deployment.', 503)
  let body: Record<string, unknown>, question = ''
  try {
    body = await smallBody(request)
    if (action === 'latest') { if (Object.keys(body).length) throw Error() }
    else {
      if (typeof body.jobId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.jobId)) throw Error()
      if (action === 'submit') {
        if (Object.keys(body).some(key => !['question','jobId','consent'].includes(key)) || body.consent !== 'dataforseo-buyer-question-v1') throw Error()
        question = normalizeBuyerQuestion(body.question)
      } else if (Object.keys(body).some(key => key !== 'jobId')) throw Error()
    }
  } catch { return unavailable('Enter one question of 20–500 characters and confirm the check.', 400) }
  try {
    const admission = await (deps.admit ?? checkDeploymentAuthAdmission)({request, action: 'workspace-read'})
    if (admission.status !== 'allow') return unavailable('Checks are temporarily unavailable. Try again later.', admission.status === 'limited' ? 429 : 503)
    const client = (deps.createClient ?? createRequestSupabaseClient)({getAll: () => Array.from(current, ([name, value]) => ({name, value})),
      setAll: (cookies, extra) => { for (const cookie of cookies) { writes.set(cookie.name, cookie); current.set(cookie.name, cookie.value) }
        Object.entries(extra).forEach(([key, value]) => headers.set(key, value)) }}, deps.env)
    let actor
    try { actor = await requireWorkspaceActor(client, config.url, deps.env) } catch { return unavailable('Sign in again to check a buyer question.', 401) }
    const selected = await workspace(actor, null)
    if (!selected) return unavailable('Create your workspace first.', 409)
    gateway = deps.gateway ? deps.gateway(actor, selected) : createBuyerQuestionGateway(actor, selected, deps.env as Record<string, string | undefined> | undefined)
    if (!gateway) return unavailable('Buyer-question checks are unavailable.', 503)
    let job: BuyerQuestionJob | null
    if (action === 'submit') { mayHaveStarted = true; job = await gateway.submit({question, jobId: body.jobId as string}) }
    else job = action === 'read' ? await gateway.read(body.jobId as string) : await gateway.latest()
    const currentActor = await requireWorkspaceActor(client, config.url, deps.env)
    const currentWorkspace = await workspace(currentActor, null)
    if (currentActor.id !== actor.id || currentActor.sessionId !== actor.sessionId || currentWorkspace?.id !== selected.id) return unavailable('Access changed. Sign in again to continue.', 401)
    return finish({enabled: true, job: publicJob(job)})
  } catch (error) {
    if (error instanceof BuyerQuestionNotStartedError) return unavailable('This question was not submitted. Check that this workspace is enabled.', 503, true)
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null
    if (code === '42501' && error instanceof Error && error.message === 'Workspace access denied') return unavailable('Workspace access is no longer available.', 403)
    if (code === 'AUTHENTICATION_REQUIRED') return unavailable('Sign in again to continue.', 401)
    return unavailable('The check is unavailable. Load its saved status before starting another check.', 503)
  } finally { try { await gateway?.close() } catch { /* Closing a pool never changes the durable result. */ } }
}
