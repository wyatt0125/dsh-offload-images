/**
 * Read-only survey of the image occurrences a model request would carry.
 *
 * The walk mirrors the contract of the durable `image/offload` decision: only
 * `user/message` and `tool/result` surface nodes produce input images, and the
 * index of an occurrence is its zero-based position among the image blocks of
 * one message, counting occurrences that are already offloaded. Selection is a
 * separate step (`./plan.js`); this module never mutates anything.
 *
 * @module dsh-offload-images/lib/survey
 */

/** Event types whose derived message can carry input images (mirrors the offload executor). */
const INPUT_NODE_TYPES = new Set(['user/message', 'tool/result'])

/**
 * Classify one image block into the facts a plan needs.
 * @param {number} seq - sequence of the containing message event.
 * @param {number} imageIndex - zero-based position among that message's image blocks.
 * @param {{ time?: unknown }} event - containing event, for its append timestamp.
 * @param {unknown} block - the image content block.
 * @returns {object} one occurrence record.
 */
function readOccurrence(seq, imageIndex, event, block) {
  const attachment = block !== null && typeof block === 'object' ? block.attachment : undefined
  const attachmentId = typeof attachment?.attachmentId === 'string' && attachment.attachmentId.length > 0
    ? attachment.attachmentId
    : undefined
  const bytes = typeof attachment?.bytes === 'number' && Number.isSafeInteger(attachment.bytes) && attachment.bytes >= 0
    ? attachment.bytes
    : undefined
  return {
    seq,
    imageIndex,
    time: typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : undefined,
    offloaded: block !== null && typeof block === 'object' && block.offloaded === true,
    attachmentId,
    bytes,
    name: typeof attachment?.name === 'string' && attachment.name.length > 0 ? attachment.name : undefined,
  }
}

/**
 * Walk the current surface in model-request order and list every image occurrence.
 * @param {readonly number[]} nodes - current surface node sequences, request order.
 * @param {{ event: (seq: number) => unknown, message: (event: unknown) => unknown }} read - accessors
 *   for one committed event and its projected message.
 * @returns {{ occurrences: object[], unreadable: { seq: number, reason: string }[] }} occurrences in
 *   request order plus nodes that could not be identified.
 */
export function surveyImages(nodes, read) {
  const occurrences = []
  const unreadable = []
  for (const seq of nodes) {
    let event
    try {
      event = read.event(seq)
    } catch {
      unreadable.push({ seq, reason: 'event read failed' })
      continue
    }
    if (event === undefined || event === null) {
      unreadable.push({ seq, reason: 'event missing from the log' })
      continue
    }
    if (event.seq !== seq) {
      unreadable.push({ seq, reason: 'event identity does not match its surface position' })
      continue
    }
    if (!INPUT_NODE_TYPES.has(event.type)) continue
    let message
    try {
      message = read.message(event)
    } catch {
      unreadable.push({ seq, reason: 'message derivation failed' })
      continue
    }
    if (message === null || message === undefined) continue
    const content = Array.isArray(message.content) ? message.content : []
    let imageIndex = 0
    for (const block of content) {
      if (block === null || typeof block !== 'object' || block.type !== 'image') continue
      occurrences.push(readOccurrence(seq, imageIndex, event, block))
      imageIndex += 1
    }
  }
  return { occurrences, unreadable }
}

/**
 * Aggregate one survey into the numbers the command reports.
 * @param {readonly object[]} occurrences - survey output.
 * @returns {object} totals, byte sums, and the earliest/latest image timestamps seen.
 */
export function summarizeOccurrences(occurrences) {
  let offloaded = 0
  let unknownIdentity = 0
  let unknownBytes = 0
  let totalBytes = 0
  let offloadedBytes = 0
  let offloadable = 0
  let offloadableBytes = 0
  let earliest
  let latest
  for (const occurrence of occurrences) {
    if (occurrence.offloaded) offloaded += 1
    if (occurrence.attachmentId === undefined) unknownIdentity += 1
    if (occurrence.bytes === undefined) unknownBytes += 1
    else {
      totalBytes += occurrence.bytes
      if (occurrence.offloaded) offloadedBytes += occurrence.bytes
      else offloadableBytes += occurrence.bytes
    }
    if (!occurrence.offloaded && occurrence.attachmentId !== undefined) offloadable += 1
    if (occurrence.time !== undefined) {
      if (earliest === undefined || occurrence.time < earliest) earliest = occurrence.time
      if (latest === undefined || occurrence.time > latest) latest = occurrence.time
    }
  }
  return {
    total: occurrences.length,
    offloaded,
    retained: occurrences.length - offloaded,
    offloadable,
    unknownIdentity,
    unknownBytes,
    totalBytes,
    offloadedBytes,
    retainedBytes: totalBytes - offloadedBytes,
    offloadableBytes,
    earliest,
    latest,
  }
}
