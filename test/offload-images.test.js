/**
 * Behavioural tests for `/offload-images`.
 *
 * Every assertion runs against the installed `dsh-session` surface fold, the
 * installed `image/offload` projection, and the installed `dsh-llm` request
 * helpers — the same code that reads what this plugin writes.
 *
 * Run with the DSH runtime so the Electron ASAR is readable:
 *   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test test/offload-images.test.js
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { loadRealModules } from './helpers/real.js'
import { mountPlugin } from './helpers/harness.js'
import { attachment, createSession, imageBlock, toolResult, userMessage } from './helpers/session.js'
import { parseCommandLine } from '../lib/args.js'
import { planOffload } from '../lib/plan.js'
import { summarise } from './helpers/util.js'

const real = await loadRealModules()
const unavailable = real.error === undefined ? undefined : `installed modules unavailable: ${real.error.message}`

/**
 * Five images across three input nodes, as one conversation would produce.
 * @returns {{ session: object, notes: object[] }} fixture.
 */
function fiveImages() {
  const a = attachment('a1', 1000)
  const b = attachment('b2', 2000)
  const c = attachment('c3', 3000)
  const d = attachment('d4', 4000)
  const e = attachment('e5', 5000)
  const session = createSession(real, [
    { type: 'user/message', data: userMessage('one', [a, b]) },
    { type: 'user/message', data: userMessage('two', [c, d]) },
    { type: 'user/message', data: userMessage('three', [e]) },
  ])
  return { session, notes: [a, b, c, d, e] }
}

/** Every committed offload event's targets, flattened. */
function offloadTargets(session) {
  return session.events
    .filter(event => event.type === 'image/offload')
    .flatMap(event => event.data.targets.map(target => ({ seq: target.seq, indexes: [...target.imageIndexes] })))
}

/** Offloaded image count observed through a fresh survey of the plugin's own reader. */
function offloadedCount(session) {
  return summarise(session).summary.offloaded
}

test('registers one scoped command definition', { skip: unavailable }, () => {
  const { session } = fiveImages()
  const { definition } = mountPlugin(session)
  assert.equal(definition.name, 'offload-images')
  assert.equal(definition.definitionId, 'dsh-offload-images')
  assert.ok(definition.description.length > 0)
  assert.equal(typeof definition.handler, 'function')
  assert.match(definition.input.hint, /--confirm/u)
})

test('1. offloads an explicit count from the oldest occurrence', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const result = await run('2 --confirm')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /成功卸载：2 张/u)
  assert.match(result.text, /当前保留：3 张/u)
  assert.match(result.text, /原始附件：全部保留/u)
  assert.deepEqual(offloadTargets(session), [{ seq: 0, indexes: [0, 1] }])
  assert.equal(offloadedCount(session), 2)
})

test('2. offloads every eligible occurrence with --all', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const result = await run('--all --confirm')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /成功卸载：5 张/u)
  assert.match(result.text, /当前保留：0 张/u)
  assert.deepEqual(offloadTargets(session), [
    { seq: 0, indexes: [0, 1] },
    { seq: 1, indexes: [0, 1] },
    { seq: 2, indexes: [0] },
  ])
})

test('3. preview modes write nothing', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const before = session.events.length

  const dry = await run('--dry-run')
  assert.equal(dry.kind, 'success')
  assert.match(dry.text, /仅预览，未做任何修改/u)
  assert.match(dry.text, /计划卸载：5 张/u)
  assert.equal(session.events.length, before)

  const two = await run('2')
  assert.match(two.text, /是否执行？/u)
  assert.match(two.text, /确认执行：\/offload-images 2 --confirm/u)
  assert.equal(session.events.length, before)

  const all = await run('--all')
  assert.match(all.text, /确认执行：\/offload-images --all --confirm/u)
  assert.equal(session.events.length, before)
  assert.equal(offloadedCount(session), 0)
})

test('4. repeated execution never re-offloads and drains the remainder', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  assert.equal((await run('2 --confirm')).kind, 'success')
  assert.equal((await run('2 --confirm')).kind, 'success')
  const last = await run('2 --confirm')
  assert.equal(last.kind, 'success')
  assert.match(last.text, /成功卸载：1 张/u)
  assert.equal(offloadedCount(session), 5)
  const pairs = offloadTargets(session).flatMap(target => target.indexes.map(index => `${target.seq}:${index}`))
  assert.equal(pairs.length, 5)
  assert.equal(new Set(pairs).size, 5)
  const again = await run('2 --confirm')
  assert.equal(again.kind, 'error')
  assert.match(again.text, /没有可卸载的图片/u)
})

test('5. one attachment referenced by several messages counts per occurrence', { skip: unavailable }, async () => {
  const shared = attachment('ab', 700)
  const session = createSession(real, [
    { type: 'user/message', data: userMessage('one', [shared]) },
    { type: 'user/message', data: userMessage('two', [shared]) },
    { type: 'tool/result', data: toolResult('call-1', [shared]) },
  ])
  const { run } = mountPlugin(session)
  const status = await run('')
  assert.match(status.text, /图片总数：3/u)
  assert.match(status.text, /可卸载：3/u)
  const preview = await run('2')
  assert.match(preview.text, /涉及附件：1 个/u)
  const result = await run('2 --confirm')
  assert.equal(result.kind, 'success')

  const survey = summarise(session)
  assert.equal(survey.occurrences.filter(entry => entry.offloaded).length, 2)
  // The third occurrence of the same attachment stays in the request.
  const remaining = survey.occurrences.filter(entry => !entry.offloaded)
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].attachmentId, shared.attachmentId)
  assert.equal(remaining[0].seq, 2)
})

test('6. a count larger than what is available clamps to the available set', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const preview = await run('10')
  assert.match(preview.text, /可卸载只有 5 张/u)
  const result = await run('10 --confirm')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /成功卸载：5 张/u)
})

test('7. already offloaded occurrences are skipped, their index space is kept', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  session.append('image/offload', { targets: [{ seq: 1, imageIndexes: [0] }] })
  const { run } = mountPlugin(session)
  const status = await run('')
  assert.match(status.text, /已卸载：1/u)
  assert.match(status.text, /可卸载：4/u)
  // seq 1 index 0 is already omitted, so the oldest *retained* occurrence is
  // seq 0 index 0; the omitted slot still occupies index space.
  assert.equal((await run('1 --confirm')).kind, 'success')
  assert.deepEqual(offloadTargets(session).at(-1), { seq: 0, indexes: [0] })
  assert.equal((await run('1 --confirm')).kind, 'success')
  assert.deepEqual(offloadTargets(session).at(-1), { seq: 0, indexes: [1] })
  assert.equal((await run('1 --confirm')).kind, 'success')
  assert.deepEqual(offloadTargets(session).at(-1), { seq: 1, indexes: [1] })
  assert.deepEqual(offloadTargets(session), [
    { seq: 1, indexes: [0] },
    { seq: 0, indexes: [0] },
    { seq: 0, indexes: [1] },
    { seq: 1, indexes: [1] },
  ])
})

test('8. the durable log keeps its attachments, messages, and identities', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const before = structuredClone(session.events)
  const { run } = mountPlugin(session)
  await run('3 --confirm')
  assert.equal(session.events.length, before.length + 1)
  assert.deepEqual(session.events.slice(0, before.length), before)
  const committed = session.events.at(-1)
  assert.equal(committed.type, 'image/offload')
  assert.deepEqual(Object.keys(committed.data), ['targets'])
  // Original messages still carry their image blocks untouched.
  const first = session.eventAt(0)
  assert.equal(first.data.content.filter(block => block.type === 'image').length, 2)
  assert.equal(first.data.content.every(block => block.offloaded === undefined), true)
})

test('9. offload state survives a reload of the same log', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  await run('2 --confirm')
  session.restart()
  const summary = summarise(session).summary
  assert.equal(summary.offloaded, 2)
  assert.equal(summary.offloadable, 3)
})

test('10. the route image budget is satisfied after a manual offload', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const budget = { representation: 'base64', maxImages: 3 }
  const versionBytes = () => 4096
  const neededBefore = real.requiredImageOffload(session.messages(), budget, versionBytes)
  assert.equal(neededBefore, 2)
  const { run } = mountPlugin(session)
  await run('2 --confirm')
  const neededAfter = real.requiredImageOffload(session.messages(), budget, versionBytes)
  assert.equal(neededAfter, 0)
})

test('11. an offloaded occurrence keeps its attachment id and read path', { skip: unavailable }, async () => {
  const { session, notes } = fiveImages()
  const { run } = mountPlugin(session)
  await run('2 --confirm')
  const projected = real.projectOffloadedImages(session.messages(), ref => real.offloadedImageText(ref))
  const placeholders = projected.flatMap(message => message.content
    .filter(block => block.type === 'text' && block.text.includes('image omitted')))
  assert.equal(placeholders.length, 2)
  assert.match(placeholders[0].text, new RegExp(notes[0].attachmentId, 'u'))
  assert.match(placeholders[1].text, new RegExp(notes[1].attachmentId, 'u'))
})

test('12. automatic and manual offloads compose without overlapping', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  assert.equal(real.offloadOldestImages(session, session.surface.nodes, 2), true)
  const { run } = mountPlugin(session)
  const manual = await run('2 --confirm')
  assert.equal(manual.kind, 'success')
  assert.equal(offloadedCount(session), 4)
  assert.equal(real.offloadOldestImages(session, session.surface.nodes, 1), true)
  assert.equal(offloadedCount(session), 5)
  assert.equal(real.offloadOldestImages(session, session.surface.nodes, 1), false)
})

test('13. malformed invocations fail without touching the session', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const before = session.events.length
  for (const line of ['0', 'abc', '2 --all', '--confirm', '1 2', '--unknown']) {
    const result = await run(line)
    assert.equal(result.kind, 'error', `line ${line}`)
    assert.match(result.text, /用法：/u, `line ${line}`)
  }
  assert.equal(session.events.length, before)
  assert.equal(parseCommandLine('  ').mode, 'status')
})

test('14. an occurrence without attachment identity is counted but never selected', { skip: unavailable }, async () => {
  const identifiable = attachment('f6', 800)
  const session = createSession(real, [
    { type: 'user/message', data: { id: 'msg-x', role: 'user', content: [imageBlock({ mediaType: 'image/png' })] } },
    { type: 'user/message', data: userMessage('two', [identifiable]) },
  ])
  const { run } = mountPlugin(session)
  const status = await run('')
  assert.match(status.text, /图片总数：2/u)
  assert.match(status.text, /可卸载：1/u)
  assert.match(status.text, /无法确认附件身份：1/u)
  const result = await run('--all --confirm')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /成功卸载：1 张/u)
  const content = session.messages()[0].content
  assert.equal(content.filter(block => block.type === 'image').length, 1)
  assert.equal(content[0].offloaded, undefined)
})

test('15. a busy agent is reported, and nothing is written', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const before = session.events.length
  const result = await run('1 --confirm', {
    agent: {
      session,
      runMaintenance() {
        throw new Error('agent is running a turn')
      },
    },
  })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /正在执行一轮请求/u)
  assert.match(result.text, /agent is running a turn/u)
  assert.equal(session.events.length, before)
})

test('16. a rejected append leaves the log byte-identical', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const before = structuredClone(session.events)
  const rejecting = {
    ...session,
    append() {
      throw new Error('image/offload: target seq 0 is not a current surface node')
    },
  }
  const result = await run('1 --confirm', {
    agent: { session: rejecting, runMaintenance: task => task(new AbortController().signal) },
  })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /未做任何修改/u)
  assert.deepEqual(session.events, before)
})

test('17. a persistence failure is reported after the committed append', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session, { flushError: new Error('disk full') })
  const result = await run('1 --confirm')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /落盘失败/u)
  assert.match(result.text, /disk full/u)
  assert.equal(offloadedCount(session), 1)
})

test('18. cancellation settles without writing', { skip: unavailable }, async () => {
  const { session } = fiveImages()
  const { run } = mountPlugin(session)
  const before = session.events.length
  const controller = new AbortController()
  controller.abort()
  const result = await run('1 --confirm', { signal: controller.signal })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /已取消/u)
  assert.equal(session.events.length, before)
})

test('19. the plan groups occurrences per message in request order', () => {
  const occurrences = [
    { seq: 4, imageIndex: 0, offloaded: false, attachmentId: 'a', bytes: 10, time: 2 },
    { seq: 4, imageIndex: 1, offloaded: false, attachmentId: 'b', bytes: 10, time: 3 },
    { seq: 9, imageIndex: 0, offloaded: false, attachmentId: 'c', bytes: 10, time: 4 },
    { seq: 9, imageIndex: 1, offloaded: true, attachmentId: 'd', bytes: 10, time: 5 },
    { seq: 9, imageIndex: 2, offloaded: false, attachmentId: undefined, bytes: 10, time: 6 },
  ]
  const plan = planOffload(occurrences, { kind: 'all' })
  assert.deepEqual(plan.targets, [{ seq: 4, imageIndexes: [0, 1] }, { seq: 9, imageIndexes: [0] }])
  assert.equal(plan.eligibleCount, 3)
  assert.equal(plan.attachments, 3)
  assert.equal(plan.bytes, 30)
  assert.equal(plan.earliest, 2)
  assert.equal(plan.latest, 4)
})
