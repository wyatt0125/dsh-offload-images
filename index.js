/**
 * `/offload-images` — manual control over the durable image-offload decision.
 *
 * The plugin adds no offload machinery of its own. It surveys the current
 * request-visible images, plans the oldest-first prefix a user asks for, and
 * commits it as the same `image/offload` event that
 * `@deepseek-ai/dsh-compaction-image-offload` writes when a route reports
 * `IMAGE_OFFLOAD_REQUIRED`. That plugin's pure projection therefore renders the
 * manual and automatic decisions identically: the message keeps its identity,
 * each selected occurrence becomes placeholder text naming the attachment and
 * its read-only path, and no attachment, history message, or attachment id is
 * deleted or rewritten.
 *
 * @module dsh-offload-images
 */

import { parseCommandLine } from './lib/args.js'
import { appendOffloadDecision, runWhileIdle } from './lib/offload.js'
import { planOffload } from './lib/plan.js'
import {
  appendFailedText,
  busyText,
  doneText,
  inconsistentText,
  internalFailureText,
  nothingToOffloadText,
  persistFailedText,
  previewText,
  statusText,
} from './lib/messages.js'
import { summarizeOccurrences, surveyImages } from './lib/survey.js'

export const name = 'offload-images'
export const inject = ['commands', 'sessions']

const COMMAND_NAME = 'offload-images'
const CANCELLED = '已取消：命令被中断，未做任何修改。'

/**
 * Survey the session's current request-visible images.
 * @param {object} session - live session whose surface is read.
 * @returns {object} survey output plus its aggregate summary.
 */
function readSurvey(session) {
  const survey = surveyImages(session.surface.nodes, {
    event: seq => session.eventAt(seq),
    message: event => session.deriveEventMessage(event),
  })
  return { ...survey, summary: summarizeOccurrences(survey.occurrences) }
}

/**
 * Run one read-only step, reporting a session that cannot be surveyed instead of throwing.
 * @param {object} session - session to survey.
 * @param {(survey: object) => object} render - builds the command result.
 * @returns {object} the command result.
 */
function readOnlyResult(session, render) {
  try {
    return render(readSurvey(session))
  } catch (error) {
    return { kind: 'error', text: internalFailureText(error) }
  }
}

/**
 * Build the confirm-command line shown in a preview.
 * @param {{ kind: 'all' } | { kind: 'count', value: number }} requested - requested amount.
 * @returns {string} the exact line a user re-runs to execute.
 */
function confirmHint(requested) {
  const target = requested.kind === 'all' ? '--all' : String(requested.value)
  return `/${COMMAND_NAME} ${target} --confirm`
}

/**
 * Commit one confirmed offload inside the agent's idle phase.
 * @param {object} ctx - plugin context carrying the session store.
 * @param {object} invocation - the command invocation.
 * @param {{ requested: object }} parsed - accepted invocation.
 * @returns {Promise<object>} the command result.
 */
async function executeOffload(ctx, invocation, parsed) {
  const session = invocation.agent.session
  const claim = runWhileIdle(invocation.agent, async (signal) => {
    if (signal?.aborted === true || invocation.signal?.aborted === true) return { kind: 'error', text: CANCELLED }
    const before = readSurvey(session)
    const plan = planOffload(before.occurrences, parsed.requested)
    if (plan.selected.length === 0) {
      return { kind: 'error', text: nothingToOffloadText(before.summary) }
    }
    let event
    try {
      event = appendOffloadDecision(session, plan.targets)
    } catch (error) {
      return { kind: 'error', text: appendFailedText(error) }
    }
    let after
    try {
      after = readSurvey(session)
    } catch (error) {
      return { kind: 'error', text: internalFailureText(error) }
    }
    const expected = before.summary.offloaded + plan.selected.length
    if (after.summary.offloaded !== expected) {
      return { kind: 'error', text: inconsistentText(expected, after.summary.offloaded) }
    }
    try {
      await ctx.sessions.flush(session)
    } catch (error) {
      return { kind: 'error', text: persistFailedText(event.seq, error) }
    }
    return {
      kind: 'success',
      text: doneText({
        offloaded: plan.selected.length,
        retained: after.summary.retained,
        seq: event.seq,
        durable: true,
      }),
    }
  })
  if (!claim.ok) return { kind: 'error', text: busyText(claim.error) }
  try {
    return await claim.promise
  } catch (error) {
    return { kind: 'error', text: internalFailureText(error) }
  }
}

/**
 * Execute one `/offload-images` invocation.
 * @param {object} ctx - plugin context.
 * @param {object} invocation - the command invocation.
 * @returns {Promise<object>} the command result.
 */
async function handle(ctx, invocation) {
  let parsed
  try {
    parsed = parseCommandLine(invocation.rawInput)
  } catch (error) {
    return { kind: 'error', text: internalFailureText(error) }
  }
  if (!parsed.ok) return { kind: 'error', text: parsed.message }
  const session = invocation.agent.session
  if (parsed.mode === 'status') {
    return readOnlyResult(session, survey => ({ kind: 'success', text: statusText(survey.summary, survey) }))
  }
  if (parsed.dryRun || !parsed.confirmed) {
    return readOnlyResult(session, survey => ({
      kind: 'success',
      text: previewText(survey.summary, planOffload(survey.occurrences, parsed.requested), {
        dryRun: parsed.dryRun,
        confirmHint: confirmHint(parsed.requested),
      }),
    }))
  }
  return executeOffload(ctx, invocation, parsed)
}

/**
 * Register `/offload-images` for every composed human-command adapter.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 */
export function apply(ctx) {
  ctx.effect(() => {
    const dispose = ctx.commands.register({
      definitionId: 'dsh-offload-images',
      name: COMMAND_NAME,
      description: '查看并手动卸载本会话较早的图片引用（复用 image/offload 事件）',
      input: { hint: '[<数量> | --all] [--dry-run] [--confirm]' },
      handler: invocation => handle(ctx, invocation),
    })
    return () => { dispose() }
  }, 'offload-images: /offload-images command')
}
