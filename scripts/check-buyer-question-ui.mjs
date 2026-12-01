import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const filename = 'components/platform/buyer-question-panel.tsx'
const source = readFileSync(filename, 'utf8')
function load(react, jsx, globals = {}, file = filename, dependencies = {}) {
  const exports = {}
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  vm.runInNewContext(code, { exports, URL, ...globals, require(name) {
    if (name === 'react') return react
    if (name === 'react/jsx-runtime') return jsx
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    throw Error(`Unexpected dependency ${name}`)
  } })
  return exports
}
const element = (type, props, key) => ({ type, props, key })
const flatten = node => Array.isArray(node) ? node.flatMap(flatten) : node && typeof node === 'object' ? [node, ...flatten(node.props?.children)] : []
const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.props?.children) : String(node ?? '')
const flush = () => new Promise(resolve => setImmediate(resolve))
const firstId = '11111111-1111-4111-8111-111111111111'
const canonicalId = '22222222-2222-4222-8222-222222222222'
const question = 'Which building contractors in Los Angeles offer home renovations?'
const makeEvidence = (overrides = {}) => ({ domain: 'example.com', question, platform: 'chat_gpt', locationCode: 2840, languageCode: 'en', model: 'Example model', observedAt: '2026-11-30T10:00:00Z', retrievedAt: '2026-11-30T10:01:00Z', answerText: 'An observed public answer.', citations: [{ url: 'https://example.com/services', title: 'Services' }], brands: ['Example'], cited: true, limitations: ['One prompt observation.'], ...overrides })
const makeJob = (state, overrides = {}) => ({ jobId: firstId, domain: 'example.com', question, state, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:01:00Z', ...overrides })

function harness(domain = 'example.com') {
  const values = [], refs = [], calls = [], listeners = new Map(), channels = []
  let index = 0, refIndex = 0, effect
  const react = {
    useState(initial) { const i = index++; if (!(i in values)) values[i] = initial; return [values[i], value => { values[i] = typeof value === 'function' ? value(values[i]) : value }] },
    useRef(initial) { return refs[refIndex++] ??= { current: initial } },
    useEffect(fn) { effect = fn },
  }
  const events = { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) }
  const document = { ...events, visibilityState: 'visible' }
  class BroadcastChannel { constructor() { channels.push(this) } close() { this.closed = true } }
  const components = load(react, { jsx: element, jsxs: element }, { window: events, document, BroadcastChannel, crypto: { randomUUID: () => firstId } })
  const props = { domain, sessionScope: 'session-1', transport: Object.fromEntries(['submit', 'read', 'latest'].map(method => [method, input => new Promise((resolve, reject) => calls.push({ method, input, resolve, reject }))])) }
  const render = () => { index = 0; refIndex = 0; return components.BuyerQuestionPanelSession(props) }
  const button = label => flatten(render()).find(node => node.type === 'button' && node.props.children === label)
  const input = () => flatten(render()).find(node => node.type === 'textarea')
  const setQuestion = value => input().props.onChange({ target: { value } })
  const consent = () => flatten(render()).find(node => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } })
  const submit = () => flatten(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  const evidence = () => flatten(render()).find(node => node.type === components.BuyerQuestionResult)?.props.evidence ?? null
  const status = () => text(flatten(render()).find(node => node.props?.role === 'status'))
  render(); const cleanup = effect()
  return { render, button, input, setQuestion, consent, submit, evidence, status, calls, listeners, channels, document, components, props, values, unmount: cleanup }
}

// No request occurs on mount, even when Picshaw has a suggested question.
for (const domain of ['example.com', 'picshaw.com']) {
  const h = harness(domain)
  assert.equal(h.calls.length, 0)
  assert.equal(h.button('Run buyer-question check').props.disabled, true)
  h.submit(); assert.equal(h.calls.length, 0)
  for (const invalid of ['too short', 'x'.repeat(501)]) {
    h.setQuestion(invalid); h.consent(); h.submit(); assert.equal(h.calls.length, 0)
  }
  h.setQuestion(question); h.consent(); h.setQuestion(`${question} Please explain.`)
  assert.equal(h.button('Run buyer-question check').props.disabled, true, 'Edited question needs renewed consent')
  h.unmount()
}

const h = harness()
h.setQuestion(question); h.consent(); h.submit(); h.submit()
assert.equal(h.calls.length, 1, 'Duplicate submit cannot create a second charge')
assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0].input)), { jobId: firstId, question, consent: 'dataforseo-buyer-question-v1' })
h.calls[0].resolve(makeJob('queued', { jobId: canonicalId })); await flush()
assert.match(h.status(), /in progress/)
assert.equal(h.calls.length, 1, 'No automatic polling')
h.button('Refresh check').props.onClick()
assert.equal(h.calls[1].method, 'read'); assert.equal(h.calls[1].input, canonicalId)
h.calls[1].resolve(makeJob('running', { jobId: canonicalId })); await flush()
assert.equal(h.evidence(), null)
h.button('Refresh check').props.onClick()
const evidence = makeEvidence()
h.calls[2].resolve(makeJob('completed', { jobId: canonicalId, result: evidence })); await flush()
assert.equal(h.evidence(), evidence)
h.button('Check another question').props.onClick()
assert.equal(h.evidence(), null); assert.equal(h.input().props.value, '')
assert.equal(h.button('Run buyer-question check').props.disabled, true)
assert.equal(h.calls.length, 3, 'New-question action is local only')
h.unmount(); assert.equal(h.channels[0].closed, true); assert.equal(h.listeners.size, 0)

// Safe-to-retry means the server explicitly confirms it never started.
const notStarted = harness()
notStarted.setQuestion(question); notStarted.consent(); notStarted.submit()
notStarted.calls[0].reject({ status: 429, submission: 'not_started', message: 'secret debug data' }); await flush()
assert.match(notStarted.status(), /did not start/)
assert.equal(notStarted.input().props.disabled, false)
assert.equal(notStarted.button('Run buyer-question check').props.disabled, true)
assert.equal(notStarted.button('Refresh check'), undefined)
assert.ok(!notStarted.status().includes('secret'))
notStarted.consent(); notStarted.submit(); assert.equal(notStarted.calls.length, 2)
notStarted.unmount()

// Ambiguous outcomes, including malformed replies, retain a read-only recovery path.
for (const failure of ['network', 'domain', 'question', 'evidence', 'missing-result', 'uncertain', 'failed']) {
  const t = harness(); t.setQuestion(question); t.consent(); t.submit()
  if (failure === 'network') t.calls[0].reject(Error('raw upstream details'))
  else t.calls[0].resolve(makeJob(failure === 'failed' ? 'failed' : failure === 'uncertain' ? 'uncertain' : 'completed', {
    domain: failure === 'domain' ? 'someone-else.com' : 'example.com',
    question: failure === 'question' ? 'Which unrelated vendors can help another business?' : question,
    result: ['missing-result', 'uncertain', 'failed'].includes(failure) ? undefined : makeEvidence(failure === 'evidence' ? { domain: 'someone-else.com' } : {}),
  }))
  await flush()
  assert.equal(t.evidence(), null, failure)
  assert.equal(t.button('Run buyer-question check').props.disabled, true, failure)
  assert.equal(t.calls.length, 1)
  if (!['failed', 'missing-result'].includes(failure)) assert.equal(t.button('Check another question'), undefined, failure)
  t.button('Refresh check').props.onClick(); assert.equal(t.calls[1].method, 'read')
  t.calls[1].resolve(makeJob('completed', { jobId: canonicalId, result: makeEvidence() })); await flush()
  assert.equal(t.evidence(), null, 'Read may not switch to a different job')
  assert.match(t.status(), /could not confirm/)
  t.unmount()
}

// Privacy lifecycle events invalidate late replies and erase rendered evidence.
for (const event of ['pagehide', 'logout', 'broadcast', 'hidden', 'unmount', '401', '403', 'stop']) {
  const t = harness(); t.setQuestion(question); t.consent(); t.submit()
  if (event === 'pagehide') t.listeners.get('pagehide')()
  if (event === 'logout') t.listeners.get('picshaw:session-cleared')()
  if (event === 'broadcast') t.channels[0].onmessage({ data: 'signed-out' })
  if (event === 'hidden') { t.document.visibilityState = 'hidden'; t.listeners.get('visibilitychange')() }
  if (event === 'unmount') t.unmount()
  if (event === 'stop') t.button('Stop waiting').props.onClick()
  if (event === '401' || event === '403') t.calls[0].reject({ status: Number(event) })
  else t.calls[0].resolve(makeJob('completed', { result: makeEvidence() }))
  await flush()
  assert.equal(t.evidence(), null, event)
  if (['pagehide', 'logout', 'broadcast', '401', '403'].includes(event)) {
    assert.equal(t.input().props.value, '', `${event} clears private question`)
    assert.equal(t.button('Refresh check'), undefined, `${event} clears private job`)
    assert.equal(t.button('Run buyer-question check').props.disabled, true)
  }
  assert.equal(t.calls.length, 1)
  if (event !== 'unmount') t.unmount()
}

const saved = harness()
saved.button('Load saved check').props.onClick(); saved.button('Load saved check').props.onClick()
assert.equal(saved.calls.length, 1); assert.equal(saved.calls[0].method, 'latest')
saved.calls[0].resolve(null); await flush(); assert.match(saved.status(), /No saved buyer-question check/)
saved.button('Load saved check').props.onClick()
saved.calls[1].resolve(makeJob('completed', { jobId: canonicalId, result: makeEvidence() })); await flush()
assert.ok(saved.evidence()); assert.equal(saved.input().props.value, question)
assert.equal(saved.calls.filter(call => call.method === 'submit').length, 0)
saved.listeners.get('pagehide')(); assert.equal(saved.evidence(), null)
saved.unmount()

const savedError = harness()
savedError.button('Load saved check').props.onClick()
savedError.calls[0].reject(Error('secret')); await flush()
assert.match(savedError.status(), /could not be loaded/)
assert.equal(savedError.button('Load saved check').props.disabled, false)
assert.equal(savedError.calls.filter(call => call.method === 'submit').length, 0)
savedError.unmount()

const scope = harness()
const original = scope.components.BuyerQuestionPanel(scope.props)
assert.notEqual(original.key, scope.components.BuyerQuestionPanel({ ...scope.props, domain: 'other.com' }).key)
assert.notEqual(original.key, scope.components.BuyerQuestionPanel({ ...scope.props, sessionScope: 'other-session' }).key)
assert.equal(scope.components.BuyerQuestionPanel({ ...scope.props, sessionScope: null }).type, 'p')
assert.equal(scope.components.BuyerQuestionPanel({ ...scope.props, domain: 'WWW.Example.COM' }).key, original.key)
scope.unmount()

const real = load(React, await import('react/jsx-runtime'))
const render = result => renderToStaticMarkup(React.createElement(real.BuyerQuestionResult, { evidence: result }))
const markup = render(makeEvidence({ answerText: '<script>bad()</script>\n**Plain text only**', citations: [
  { title: '<img src=x onerror=bad()>', url: 'javascript:alert(1)' },
  { title: 'Bad credentials', url: 'https://user:pass@example.com/' },
  { title: 'Local URL', url: 'http://127.0.0.1/private' },
  { title: 'Valid source', url: 'https://example.com/source' },
  { title: 'Duplicate source', url: 'https://example.com/source' },
] }))
assert.ok(!markup.includes('<script>')); assert.ok(!markup.includes('<img'))
assert.ok(markup.includes('&lt;script&gt;')); assert.ok(markup.includes('**Plain text only**'))
assert.ok(markup.includes('href="https://example.com/source"'))
assert.ok(markup.includes('target="_blank" rel="noopener noreferrer"'))
assert.equal((markup.match(/href=/g) ?? []).length, 1)
assert.ok(!markup.includes('javascript:')); assert.ok(!markup.includes('user:pass')); assert.ok(!markup.includes('127.0.0.1'))
const absent = render(makeEvidence({ cited: false, citations: [], brands: [], model: null, observedAt: null }))
assert.match(absent, /not cited in this answer/)
assert.match(absent, /One observed answer/)
assert.match(absent, /Not reported/)
assert.ok(!source.includes('localStorage')); assert.ok(!source.includes('sessionStorage')); assert.ok(!source.includes('dangerouslySetInnerHTML'))

// Exercise the actual dashboard adapter: no paid work on mount and pre-submit
// classifications survive the HTTP boundary without leaking upstream messages.
{
  const values = [], refs = [], calls = []
  let index = 0, refIndex = 0, effect
  const react = { useState(initial) { const i = index++; if (!(i in values)) values[i] = initial; return [values[i], v => { values[i] = typeof v === 'function' ? v(values[i]) : v }] }, useRef(initial) { return refs[refIndex++] ??= { current: initial } }, useEffect(fn) { effect = fn } }
  const events = { addEventListener() {}, removeEventListener() {} }
  const components = load(react, { jsx: element, jsxs: element }, { window: events, AbortController, crypto: { randomUUID: () => firstId }, fetch(url, options) { return new Promise(resolve => calls.push({ url, options, resolve })) } }, 'components/platform/dataforseo-dashboard.tsx', { 'next/link': { default: 'a' }, './dataforseo-panel': { DataForSeoPanel: 'database-panel' }, './buyer-question-panel': { BuyerQuestionPanel: 'buyer-panel' } })
  const draw = () => { index = 0; refIndex = 0; return components.DataForSeoDashboard() }
  draw(); const cleanup = effect(); await flush()
  assert.equal(calls.length, 1); assert.equal(calls[0].url, '/api/platform/workspaces/current')
  calls[0].resolve({ ok: true, json: async () => ({ workspace: { id: 'workspace', site: 'example.com' } }) }); await flush()
  const nodes = flatten(draw()), buyer = nodes.find(node => node.type === 'buyer-panel')
  assert.ok(nodes.indexOf(buyer) < nodes.findIndex(node => node.type === 'database-panel'))
  const response = buyer.props.transport.submit({ jobId: firstId, question, consent: 'dataforseo-buyer-question-v1' }).catch(error => error)
  assert.equal(calls[1].url, '/api/platform/buyer-questions/submit')
  assert.equal(calls[1].options.credentials, 'same-origin'); assert.equal(calls[1].options.cache, 'no-store')
  calls[1].resolve({ ok: false, status: 429, json: async () => ({ error: 'private upstream info', submission: 'not_started' }) })
  const error = await response
  assert.equal(error.status, 429); assert.equal(error.submission, 'not_started'); assert.ok(!error.message.includes('private'))
  cleanup()
}

console.log('PASS buyer-question UI: explicit consent, query bounds, no automatic paid work, duplicate clicks, saved-result reads, canonical job reuse, all job states, safe retries versus ambiguous outcomes, and no automatic resubmission.')
console.log('PASS privacy lifecycle: cleared question/evidence/jobs on pagehide or sign-out, late-response guards, session/domain keys, stopped waits, and safe text/source rendering.')
console.log('PASS dashboard HTTP adapter: private no-store requests, live check before database research, and known pre-submit failures preserved. Mocked UI checks; not live provider or browser verification.')
