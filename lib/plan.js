/**
 * Pure selection of the oldest retained occurrences for one manual decision.
 *
 * The result is the exact payload of one durable `image/offload` event:
 * `{ targets: [{ seq, imageIndexes }] }` with unique target sequences and
 * strictly increasing indexes per target. Nothing here touches a session.
 *
 * @module dsh-offload-images/lib/plan
 */

/**
 * Group selected occurrences into the target records the event payload expects.
 * @param {readonly object[]} selected - occurrences in request order.
 * @returns {{ seq: number, imageIndexes: number[] }[]} one record per message event, request order.
 */
function groupTargets(selected) {
  /** @type {Map<number, number[]>} */
  const bySequence = new Map()
  for (const occurrence of selected) {
    const indexes = bySequence.get(occurrence.seq)
    if (indexes === undefined) bySequence.set(occurrence.seq, [occurrence.imageIndex])
    else indexes.push(occurrence.imageIndex)
  }
  return [...bySequence].map(([seq, imageIndexes]) => ({ seq, imageIndexes }))
}

/**
 * Plan one manual offload without mutating anything.
 * @param {readonly object[]} occurrences - survey output in request order.
 * @param {{ kind: 'all' } | { kind: 'count', value: number }} requested - how much to remove.
 * @returns {object} the plan: eligible/selected occurrences, the event targets, and plan totals.
 */
export function planOffload(occurrences, requested) {
  const eligible = occurrences.filter(occurrence => !occurrence.offloaded && occurrence.attachmentId !== undefined)
  const requestedCount = requested.kind === 'all' ? eligible.length : requested.value
  const take = Math.min(Math.max(0, Math.trunc(requestedCount)), eligible.length)
  const selected = eligible.slice(0, take)
  const attachments = new Set(selected.map(occurrence => occurrence.attachmentId))
  let bytes = 0
  let unknownBytes = 0
  let earliest
  let latest
  for (const occurrence of selected) {
    if (occurrence.bytes === undefined) unknownBytes += 1
    else bytes += occurrence.bytes
    if (occurrence.time !== undefined) {
      if (earliest === undefined || occurrence.time < earliest) earliest = occurrence.time
      if (latest === undefined || occurrence.time > latest) latest = occurrence.time
    }
  }
  return {
    targets: groupTargets(selected),
    selected,
    eligibleCount: eligible.length,
    requestedCount,
    attachments: attachments.size,
    bytes,
    unknownBytes,
    earliest,
    latest,
    clamped: requested.kind === 'count' && requested.value > eligible.length,
  }
}
