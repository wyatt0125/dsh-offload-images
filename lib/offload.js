/**
 * The one durable write this command performs.
 *
 * The payload is the contract owned by `@deepseek-ai/dsh-compaction-image-offload`:
 * one `image/offload` event carrying the selected input occurrences. Session
 * validates the payload with that plugin's registered projection *before*
 * committing, so a rejected selection leaves the log exactly as it was: this
 * append either happens completely or not at all.
 *
 * @module dsh-offload-images/lib/offload
 */

/**
 * Append one image-offload decision.
 * @param {{ append: (type: string, data: unknown) => object }} session - live session to update.
 * @param {{ seq: number, imageIndexes: number[] }[]} targets - nonempty selection, request order.
 * @returns {{ seq: number }} the committed event.
 */
export function appendOffloadDecision(session, targets) {
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new TypeError('image/offload requires at least one target')
  }
  return session.append('image/offload', { targets })
}

/**
 * Run one session-mutating task in the agent's idle phase.
 *
 * A synchronous claim failure means the agent is driving a turn or another
 * maintenance task owns it; that is reported as `ok: false` so the caller can
 * explain it instead of surfacing a stack trace. Profiles whose Agent has no
 * maintenance seam yet run the task directly.
 *
 * @param {{ runMaintenance?: unknown }} agent - live agent receiving the command.
 * @param {(signal: AbortSignal | undefined) => Promise<unknown>} task - the mutation to run.
 * @returns {{ ok: true, promise: Promise<unknown> } | { ok: false, error: unknown }} the claim result.
 */
export function runWhileIdle(agent, task) {
  if (typeof agent.runMaintenance !== 'function') {
    return { ok: true, promise: task(undefined) }
  }
  try {
    return { ok: true, promise: agent.runMaintenance(signal => task(signal)) }
  } catch (error) {
    return { ok: false, error }
  }
}
