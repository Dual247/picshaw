import 'server-only'
import type { SpendLedger } from './dataforseo-provider'
import type { BuyerQuestionCitation, BuyerQuestionEvidence } from './buyer-question-types'

const ENDPOINT = 'https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced'
const MAX_BYTES = 2 * 1024 * 1024
export const BUYER_QUESTION_ESTIMATE_USD = 0.004
export const BUYER_QUESTION_LIMITATIONS = [
  'One observed ChatGPT response for the submitted question in United States / English; answers can vary by time, location and session.',
  'Only source links returned with the answer are counted as citations; retrieved search results are excluded.',
  'No citation in this response does not establish zero AI visibility. This is not a ranking, visibility score or traffic forecast.',
  'Stored answers are limited to 20,000 characters, 100 distinct source links and 50 reported brand names.',
] as const

export class BuyerQuestionError extends Error {
  constructor(public readonly code: 'INVALID_INPUT' | 'NOT_CONFIGURED' | 'BUDGET_OR_DUPLICATE' | 'UNAVAILABLE' | 'INVALID_RESPONSE') {
    super('The buyer-question check is unavailable. No automatic retry was attempted.')
  }
}
function fail(code: ConstructorParameters<typeof BuyerQuestionError>[0]): never { throw new BuyerQuestionError(code) }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_RESPONSE')
  return value as Record<string, unknown>
}
function short(value: unknown, max: number): string | null {
  return typeof value === 'string' ? Array.from(value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')).slice(0, max).join('') : null
}
function publicDomain(value: string): boolean {
  return value.length <= 253 && /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(value) &&
    value.split('.').every(label => label.length <= 63) &&
    !/(^|\.)(localhost|local|internal|test|invalid|onion|home|lan)$/.test(value)
}
export function normalizeBuyerQuestion(value: unknown): string {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value)) fail('INVALID_INPUT')
  const question = value.replace(/\s+/g, ' ').trim()
  const length = Array.from(question).length
  if (length < 20 || length > 500) fail('INVALID_INPUT')
  return question
}
export function planBuyerQuestion(input: { domain: string; question: string }) {
  if (!input || typeof input.domain !== 'string') fail('INVALID_INPUT')
  const domain = input.domain.toLowerCase().replace(/^www\./, '')
  if (domain.length > 63 || !publicDomain(domain)) fail('INVALID_INPUT')
  const question = normalizeBuyerQuestion(input.question)
  // The provider decodes percent escapes and '+' in keywords. Escape these two
  // literal characters so the answer remains attributable to the exact question.
  const task = { keyword: question.replaceAll('%', '%25').replaceAll('+', '%2B'), location_code: 2840, language_code: 'en', force_web_search: true }
  return { domain, question, task, estimatedMaxUsd: BUYER_QUESTION_ESTIMATE_USD,
    fingerprint: JSON.stringify({ endpoint: 'chat_gpt/llm_scraper/live/advanced', domain, task }) }
}
export type BuyerQuestionPlan = ReturnType<typeof planBuyerQuestion>
function citation(value: unknown): BuyerQuestionCitation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (typeof row.url !== 'string' || row.url.length > 2048) return null
  try {
    const url = new URL(row.url)
    if (url.protocol !== 'https:' || url.username || url.password || !publicDomain(url.hostname)) return null
    // Canonicalization can expand Unicode/space characters into percent escapes.
    // Apply the persistence bound to the exact URL we will store as well.
    if (url.href.length > 2048) return null
    return { url: url.href, title: short(row.title, 300) }
  } catch { return null }
}
export function citationMatchesDomain(url: string, domain: string): boolean {
  try { const host = new URL(url).hostname.toLowerCase(); return host === domain || host.endsWith(`.${domain}`) } catch { return false }
}
export function normalizeBuyerQuestionResult(value: unknown, plan: BuyerQuestionPlan): BuyerQuestionEvidence {
  const envelope = record(value)
  if (envelope.status_code !== 20000 || envelope.tasks_error !== 0 || envelope.tasks_count !== 1 || !Array.isArray(envelope.tasks) || envelope.tasks.length !== 1) fail('INVALID_RESPONSE')
  const task = record(envelope.tasks[0])
  if (task.status_code !== 20000 || typeof task.id !== 'string' || !task.id || task.id.length > 100 || !Array.isArray(task.result) || task.result.length !== 1) fail('INVALID_RESPONSE')
  const data = record(task.data)
  if (data.keyword !== plan.task.keyword || data.location_code !== 2840 || data.language_code !== 'en' || data.force_web_search !== true || (data.se !== undefined && data.se !== 'chat_gpt')) fail('INVALID_RESPONSE')
  const cost = envelope.cost
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > 1_000_000 || task.cost !== cost) fail('INVALID_RESPONSE')
  const result = record(task.result[0])
  if (result.keyword !== plan.question || result.location_code !== 2840 || result.language_code !== 'en') fail('INVALID_RESPONSE')
  const sourceMap = new Map<string, BuyerQuestionCitation>()
  const brandMap = new Map<string, string>()
  const answerParts: string[] = []
  let visited = 0
  function inspect(node: Record<string, unknown>, depth: number) {
    if (++visited > 5000 || depth > 10) fail('INVALID_RESPONSE')
    if (node.sources !== undefined && node.sources !== null && !Array.isArray(node.sources)) fail('INVALID_RESPONSE')
    for (const item of Array.isArray(node.sources) ? node.sources : []) {
      const source = citation(item)
      if (source && !sourceMap.has(source.url)) sourceMap.set(source.url, source)
    }
    if (node.brand_entities !== undefined && node.brand_entities !== null && !Array.isArray(node.brand_entities)) fail('INVALID_RESPONSE')
    for (const item of Array.isArray(node.brand_entities) ? node.brand_entities : []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const name = short((item as Record<string, unknown>).title, 200)?.trim()
      if (name && brandMap.size < 50 && !brandMap.has(name.toLowerCase())) brandMap.set(name.toLowerCase(), name)
    }
    if (depth > 0) { const text = short(node.markdown ?? node.text, 20000); if (text) answerParts.push(text) }
    // Only result/item structure is inspected. search_results, brand URLs and
    // links merely present in answer markdown are never counted as citations.
    if (Array.isArray(node.items)) for (const child of node.items) if (child && typeof child === 'object' && !Array.isArray(child)) inspect(child as Record<string, unknown>, depth + 1)
  }
  inspect(result, 0)
  const citations = [...sourceMap.values()].sort((a, b) => Number(citationMatchesDomain(b.url, plan.domain)) - Number(citationMatchesDomain(a.url, plan.domain))).slice(0, 100)
  const answerText = short(typeof result.markdown === 'string' && result.markdown.trim() ? result.markdown : answerParts.join('\n\n'), 20000) ?? ''
  const brands = [...brandMap.values()]
  if (!answerText.trim() && !citations.length && !brands.length) fail('INVALID_RESPONSE')
  return { source: 'dataforseo-chatgpt-scraper', domain: plan.domain, question: plan.question, platform: 'chat_gpt',
    locationCode: 2840, languageCode: 'en', model: short(result.model, 100), observedAt: short(result.datetime, 100),
    retrievedAt: new Date().toISOString(), providerTaskId: task.id, actualCostUsd: cost, answerText, citations, brands,
    cited: citations.some(source => citationMatchesDomain(source.url, plan.domain)), limitations: [...BUYER_QUESTION_LIMITATIONS] }
}
async function boundedJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body || !/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) fail('UNAVAILABLE')
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break
      bytes += part.value.byteLength
      if (bytes > MAX_BYTES) { void reader.cancel().catch(() => {}); fail('INVALID_RESPONSE') }
      chunks.push(part.value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } finally { reader.releaseLock() }
}
export async function fetchBuyerQuestion(input: { domain: string; question: string }, options: {
  enabled: boolean; consent: boolean; login?: string; password?: string; workspaceId: string; jobId: string;
  ledger: SpendLedger; transport?: typeof fetch;
}): Promise<BuyerQuestionEvidence> {
  if (options.enabled !== true || options.consent !== true) fail('NOT_CONFIGURED')
  const plan = planBuyerQuestion(input)
  if (!options.login || !options.password || /[:\r\n]/.test(options.login) || /[\r\n]/.test(options.password)) fail('NOT_CONFIGURED')
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(options.workspaceId) || !/^[a-zA-Z0-9_-]{1,100}$/.test(options.jobId)) fail('INVALID_INPUT')
  if (!await options.ledger.reserve({ workspaceId: options.workspaceId, jobId: options.jobId, estimatedMaxUsd: plan.estimatedMaxUsd, fingerprint: plan.fingerprint })) fail('BUDGET_OR_DUPLICATE')
  let evidence: BuyerQuestionEvidence
  try {
    const response = await (options.transport ?? fetch)(ENDPOINT, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(125_000),
      headers: { Authorization: `Basic ${Buffer.from(`${options.login}:${options.password}`).toString('base64')}`, 'Content-Type': 'application/json' }, body: JSON.stringify([plan.task]) })
    evidence = normalizeBuyerQuestionResult(await boundedJson(response), plan)
  } catch {
    try { await options.ledger.settle({ workspaceId: options.workspaceId, jobId: options.jobId, chargedUsd: plan.estimatedMaxUsd, outcome: 'uncertain' }) } catch { /* Durable reservation remains consumed. */ }
    fail('UNAVAILABLE')
  }
  try { await options.ledger.settle({ workspaceId: options.workspaceId, jobId: options.jobId, chargedUsd: evidence.actualCostUsd, outcome: 'confirmed' }) } catch { fail('UNAVAILABLE') }
  return evidence
}
