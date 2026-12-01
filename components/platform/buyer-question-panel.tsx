'use client'

import { useEffect, useRef, useState } from 'react'
import type {
  PublicBuyerQuestionEvidence as BuyerQuestionEvidence,
  PublicBuyerQuestionJob as BuyerQuestionJob,
} from '../../lib/platform/buyer-question-types'

export type BuyerQuestionTransport = {
  submit(input: { jobId: string; question: string; consent: 'dataforseo-buyer-question-v1' }): Promise<BuyerQuestionJob>
  read(jobId: string): Promise<BuyerQuestionJob>
  latest(): Promise<BuyerQuestionJob | null>
}

type BuyerQuestionPanelProps = {
  domain: string
  sessionScope: string | null
  transport: BuyerQuestionTransport
}

const statuses = {
  queued: 'Queued',
  running: 'Checking ChatGPT',
  completed: 'Saved',
  failed: 'Check failed',
  uncertain: 'Outcome unconfirmed',
}
const suggestedQuestion = 'Which agencies help small businesses in Los Angeles appear in ChatGPT and Google AI search?'
const normalizeQuestion = (value: string) => value.trim().replace(/\s+/g, ' ')
const validQuestion = (value: string) => value.length >= 20 && value.length <= 500
const validJobId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

export function BuyerQuestionPanel(props: BuyerQuestionPanelProps) {
  if (!props.sessionScope) return <p role="status">Sign in to view your saved buyer-question checks.</p>
  const domain = props.domain.toLowerCase().replace(/^www\./, '')
  return <BuyerQuestionPanelSession key={JSON.stringify([props.sessionScope, domain])} {...props} domain={domain} />
}

function validEvidence(value: BuyerQuestionEvidence, domain: string, question: string) {
  return value.domain === domain && normalizeQuestion(value.question) === question &&
    value.platform === 'chat_gpt' && value.locationCode === 2840 && value.languageCode === 'en' &&
    typeof value.answerText === 'string' && typeof value.cited === 'boolean' &&
    (value.model === null || typeof value.model === 'string') &&
    (value.observedAt === null || typeof value.observedAt === 'string') && typeof value.retrievedAt === 'string' &&
    Array.isArray(value.citations) && value.citations.every(item => item && typeof item.url === 'string' && (item.title === null || typeof item.title === 'string')) &&
    Array.isArray(value.brands) && value.brands.every(item => typeof item === 'string') &&
    Array.isArray(value.limitations) && value.limitations.every(item => typeof item === 'string')
}

export function BuyerQuestionPanelSession({ domain, transport }: BuyerQuestionPanelProps) {
  const [question, setQuestion] = useState(domain === 'picshaw.com' ? suggestedQuestion : '')
  const [consent, setConsent] = useState(false)
  const [job, setJob] = useState<BuyerQuestionJob | null>(null)
  const [evidence, setEvidence] = useState<BuyerQuestionEvidence | null>(null)
  const [busy, setBusy] = useState(false)
  const [revoked, setRevoked] = useState(false)
  const [message, setMessage] = useState('Choose one realistic customer question to establish your first observation.')
  const guard = useRef({ alive: true, epoch: 0, busy: false, revoked: false, jobId: null as string | null, question: '' })
  const normalized = normalizeQuestion(question)
  const canSubmit = validQuestion(normalized) && consent && !busy && !job && !revoked

  function stopWaiting() {
    guard.current.epoch++
    guard.current.busy = false
    setBusy(false)
    setEvidence(null)
  }

  useEffect(() => {
    const lifecycle = guard.current
    lifecycle.alive = true
    const revoke = () => {
      lifecycle.epoch++; lifecycle.busy = false; lifecycle.revoked = true
      lifecycle.jobId = null; lifecycle.question = ''
      setBusy(false); setRevoked(true); setQuestion(''); setConsent(false); setJob(null); setEvidence(null)
      setMessage('Private details cleared. Check workspace access or sign in again to continue.')
    }
    const hide = () => {
      if (document.visibilityState !== 'hidden') return
      stopWaiting()
      setMessage(lifecycle.jobId ? 'Waiting paused. Refresh check to read the saved status; the existing check may still finish.' : 'Choose a question or load your most recent saved check.')
    }
    let channel: BroadcastChannel | null = null
    try { if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel('picshaw-portal-auth') } catch { /* Server access checks still apply. */ }
    if (channel) channel.onmessage = event => { if (event.data === 'signed-out') revoke() }
    window.addEventListener('pagehide', revoke)
    window.addEventListener('picshaw:session-cleared', revoke)
    document.addEventListener('visibilitychange', hide)
    return () => {
      lifecycle.alive = false; lifecycle.epoch++; lifecycle.busy = false
      channel?.close()
      window.removeEventListener('pagehide', revoke)
      window.removeEventListener('picshaw:session-cleared', revoke)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])

  async function request(mode: 'submit' | 'read' | 'latest') {
    const state = guard.current
    const create = mode === 'submit', latest = mode === 'latest'
    if (!state.alive || state.busy || state.revoked ||
      (create && (!consent || !validQuestion(normalized) || state.jobId)) ||
      (mode === 'read' && !state.jobId) || (latest && state.jobId)) return

    if (create) { state.jobId = crypto.randomUUID(); state.question = normalized }
    const jobId = state.jobId
    const expectedQuestion = state.question
    const epoch = ++state.epoch
    state.busy = true; setBusy(true); setEvidence(null)
    if (create) {
      const now = new Date().toISOString()
      setJob({ jobId: jobId!, domain, question: normalized, state: 'queued', createdAt: now, updatedAt: now })
    }
    setMessage(create ? 'Submitting one check. Your answer may take up to two minutes to become available.' : 'Reading your saved check. This does not start another paid request.')
    try {
      const value = await (latest ? transport.latest() : create ? transport.submit({ jobId: jobId!, question: expectedQuestion, consent: 'dataforseo-buyer-question-v1' }) : transport.read(jobId!))
      if (!state.alive || state.epoch !== epoch || state.revoked) return
      if (latest && value === null) {
        setMessage('No saved buyer-question check yet. Add a service and location above, then run your first check.')
        return
      }
      if (!value || typeof value.jobId !== 'string' || !validJobId(value.jobId) || value.domain !== domain ||
        typeof value.question !== 'string' || !validQuestion(normalizeQuestion(value.question)) || !Object.hasOwn(statuses, value.state) ||
        (mode === 'read' && value.jobId !== jobId) || (!latest && normalizeQuestion(value.question) !== expectedQuestion)) throw Error('Unexpected check')
      if (value.result && !validEvidence(value.result, domain, normalizeQuestion(value.question))) throw Error('Unexpected evidence')
      // A submit can return an existing canonical job for the same question. A read cannot switch jobs.
      state.jobId = value.jobId; state.question = normalizeQuestion(value.question)
      setJob(value); setQuestion(value.question); setConsent(false)
      setEvidence(value.state === 'completed' ? value.result ?? null : null)
      setMessage(value.state === 'completed' ? value.result ? 'Your saved answer and cited sources are ready below.' : 'The check completed, but no answer is available. No visibility conclusion can be drawn.' :
        value.state === 'uncertain' ? 'The outcome could not be confirmed. Refresh check to read the saved status; do not submit this check again.' :
        value.state === 'failed' ? 'This check failed. It does not tell us whether your business would be cited.' :
        'Your check is in progress. Choose Refresh check to read its status. Refreshing does not start another check.')
    } catch (error) {
      if (!state.alive || state.epoch !== epoch || state.revoked) return
      setEvidence(null)
      const detail = error && typeof error === 'object' ? error as { status?: number; submission?: string } : {}
      if (detail.status === 401 || detail.status === 403) {
        state.revoked = true; state.jobId = null; state.question = ''
        setRevoked(true); setConsent(false); setQuestion(''); setJob(null)
        setMessage('Your session needs to be renewed. Private details have been cleared; sign in again to continue.')
      } else if (create && detail.submission === 'not_started') {
        state.jobId = null; state.question = ''; setJob(null); setConsent(false)
        setMessage(detail.status === 429 ? 'Your check allowance is currently reached. This check did not start. Try again when your allowance resets.' :
          detail.status === 400 ? 'This check did not start. Use a public business question of 20–500 characters, then confirm and try again.' :
          'This check did not start. The service is temporarily unavailable; you can try again later.')
      } else if (latest) {
        setMessage('Your saved check could not be loaded. Try Load saved check again; it does not start a paid request.')
      } else {
        setJob(previous => previous ? { ...previous, state: 'uncertain', result: undefined } : null)
        setMessage('We could not confirm the outcome or charge. No retry was sent. Use Refresh check to read the same saved check.')
      }
    } finally {
      if (state.alive && state.epoch === epoch) { state.busy = false; setBusy(false) }
    }
  }

  function newQuestion() {
    const state = guard.current
    if (!state.alive || state.busy || state.revoked || !job || !['completed', 'failed'].includes(job.state)) return
    stopWaiting(); state.jobId = null; state.question = ''
    setJob(null); setQuestion(''); setConsent(false)
    setMessage('Enter another buyer question. A new check starts only when you confirm and submit it.')
  }

  return <section className="portal-card buyer-question-panel" aria-labelledby="buyer-question-title">
    <header className="buyer-question-heading">
      <div><p className="buyer-question-eyebrow">LIVE BUYER QUESTION</p><h2 id="buyer-question-title">Would ChatGPT cite your business?</h2><p>Ask a question a prospective customer would ask. See the answer, the sources it cites and whether <strong>{domain}</strong> appears.</p></div>
      <span className="portal-badge green">ChatGPT · US English</span>
    </header>
    <form onSubmit={event => { event.preventDefault(); void request('submit') }} className="buyer-question-form" aria-busy={busy}>
      <label htmlFor="buyer-question-input">Your customer’s question</label>
      <textarea id="buyer-question-input" className="portal-input" rows={3} minLength={20} maxLength={500} value={question} disabled={busy || !!job || revoked} aria-describedby="buyer-question-help" placeholder="Which [service] providers in [city] would you recommend, and why?" onChange={event => { setQuestion(event.target.value); setConsent(false) }} />
      <div id="buyer-question-help" className="buyer-question-help"><span>Include your service and location. Use public business information only.</span><span>{normalized.length}/500</span></div>
      <label className="buyer-question-consent"><input type="checkbox" checked={consent} disabled={busy || !!job || revoked} onChange={event => setConsent(event.target.checked)} /><span>I authorise sending <strong>{domain}</strong> and this question to <strong>DataForSEO</strong> for one ChatGPT check.</span></label>
      <div className="buyer-question-actions">
        <button type="submit" className="portal-button" disabled={!canSubmit}>Run buyer-question check</button>
        <button type="button" className="portal-button secondary" disabled={busy || !!job || revoked} onClick={() => void request('latest')}>Load saved check</button>
        {job && <button type="button" className="portal-button secondary" disabled={busy || revoked} onClick={() => void request('read')}>Refresh check</button>}
        {busy && <button type="button" className="portal-button secondary" onClick={() => { stopWaiting(); setMessage('Waiting stopped on this page. This does not cancel the check or its charge. Refresh check to read its saved status.') }}>Stop waiting</button>}
      </div>
      <p className="buyer-question-cost">Estimated provider cost: $0.004 per new check. Identical questions reuse the saved check for 24 hours. No recurring checks.</p>
    </form>
    <div className="buyer-question-status" role="status" aria-live="polite">{job && <strong>{statuses[job.state]}</strong>}<span>{message}</span></div>
    {evidence && <BuyerQuestionResult evidence={evidence} />}
    {job && ['completed', 'failed'].includes(job.state) && <button type="button" className="portal-button secondary" disabled={busy || revoked} onClick={newQuestion}>Check another question</button>}
  </section>
}

export function safeBuyerQuestionSource(value: string): { href: string; host: string } | null {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal)$/.test(url.hostname) || /^[\d.]+$/.test(url.hostname)) return null
    return { href: url.href, host: url.hostname.toLowerCase().replace(/^www\./, '') }
  } catch { return null }
}

function displayTime(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not reported'
  return `${new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC`
}

export function BuyerQuestionResult({ evidence }: { evidence: BuyerQuestionEvidence }) {
  const sources = evidence.citations.flatMap(item => {
    const source = safeBuyerQuestionSource(item.url)
    return source ? [{ ...source, title: item.title }] : []
  }).filter((item, index, all) => all.findIndex(other => other.href === item.href) === index)
  const brands = [...new Set(evidence.brands)]
  return <div className="buyer-question-result">
    <div className={`buyer-question-verdict${evidence.cited ? ' cited' : ''}`}>
      <span className={`portal-badge${evidence.cited ? ' green' : ''}`}>One observed answer</span>
      <h3>{evidence.cited ? 'Your domain was cited' : 'Your domain was not cited in this answer'}</h3>
      <p>{evidence.cited ? `${evidence.domain} appears in the sources returned with this answer.` : `No citation to ${evidence.domain} was returned for this question.`} Answers can vary with wording, location and time.</p>
    </div>
    <dl className="buyer-question-metadata"><div><dt>Platform and scope</dt><dd>ChatGPT · United States · English</dd></div><div><dt>Reported model</dt><dd>{evidence.model ?? 'Not reported'}</dd></div><div><dt>Answer observed</dt><dd>{displayTime(evidence.observedAt)}</dd></div><div><dt>Result retrieved</dt><dd>{displayTime(evidence.retrievedAt)}</dd></div></dl>
    <section className="buyer-question-answer" aria-label="Saved ChatGPT answer"><h3>The question</h3><p className="buyer-question-prompt">{evidence.question}</p><h3>ChatGPT’s answer</h3><div className="buyer-question-answer-text">{evidence.answerText || 'No answer text was returned.'}</div></section>
    <section className="buyer-question-sources" aria-label="Cited sources"><h3>Sources cited in this answer <span>({sources.length})</span></h3>{sources.length ? <ul>{sources.map(source => <li key={source.href}><a href={source.href} target="_blank" rel="noopener noreferrer"><strong>{source.title || source.host}</strong><span>{source.href}</span></a>{(source.host === evidence.domain || source.host.endsWith(`.${evidence.domain}`)) && <span className="portal-badge green">Your domain</span>}</li>)}</ul> : <p>No public source links were returned. An answer without source links cannot establish a citation.</p>}</section>
    {brands.length > 0 && <section className="buyer-question-brands" aria-label="Named brands"><h3>Brands named in this answer</h3><p>Their relationship to your business has not been verified.</p><ul>{brands.map(brand => <li key={brand}>{brand}</li>)}</ul></section>}
    <details className="buyer-question-method"><summary>About this observation</summary><p>This is one captured answer to the question shown above. It is a point of reference for your content work, rather than a score or a guarantee of future answers.</p>{evidence.limitations.length > 0 && <ul>{evidence.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul>}</details>
  </div>
}
