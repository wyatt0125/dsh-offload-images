/**
 * A session double built on the real surface fold and the real image-offload
 * projection, so a test exercises the exact validation a live append performs.
 *
 * `append()` re-folds the whole log with the installed projection: an invalid
 * target, a duplicate sequence, an out-of-order index, an already-offloaded
 * occurrence, or a non-surface sequence throws before the event is stored —
 * the same all-or-nothing behaviour as `Session.append`.
 *
 * @module dsh-offload-images/test/helpers/session
 */

/** Event types that must declare how they join the surface. */
const SURFACE_INPUT_TYPES = new Set(['user/message', 'tool/result'])

/**
 * Turn one seed record into a committed event.
 * @param {{ type: string, data: unknown, time?: number }} seed - seed record.
 * @param {number} seq - assigned sequence.
 * @returns {object} event.
 */
function seedEvent(seed, seq) {
  const event = { type: seed.type, seq, time: seed.time ?? 1_700_000_000_000 + seq * 1000, data: seed.data }
  if (SURFACE_INPUT_TYPES.has(seed.type)) event.surfaceOp = 'append'
  return event
}

/**
 * Create a session double.
 * @param {object} real - module table from `loadRealModules`.
 * @param {readonly object[]} seed - initial log records in sequence order.
 * @returns {object} session double with `surface`, `eventAt`, `deriveEventMessage`, `append`.
 */
export function createSession(real, seed) {
  let events = seed.map(seedEvent)
  let fold = real.foldSurface(events, [real.imageOffloadProjection])

  const session = {
    get events() {
      return events
    },
    get surface() {
      return { nodes: fold.nodes, contentGeneration: 0, replaceGeneration: 0 }
    },
    eventAt(seq) {
      return events[seq]
    },
    deriveEventMessage(event) {
      return real.deriveEventMessage(event, fold.projectedMessages)
    },
    append(type, data) {
      const event = { type, seq: events.length, time: 1_700_000_000_000 + events.length * 1000, data: structuredClone(data) }
      const next = [...events, event]
      // Throws before committing, exactly like the live surface fold.
      const nextFold = real.foldSurface(next, [real.imageOffloadProjection])
      events = next
      fold = nextFold
      return event
    },
    /** Reload the same log through a fresh fold, as a resumed session does. */
    restart() {
      fold = real.foldSurface(events, [real.imageOffloadProjection])
      return session
    },
    /** Every message content block currently derived for this session. */
    messages() {
      return fold.nodes.map(seq => real.deriveEventMessage(events[seq], fold.projectedMessages))
    },
  }
  return session
}

/**
 * Build one user message event payload carrying image blocks.
 * @param {string} text - leading text block.
 * @param {readonly object[]} images - attachment references.
 * @returns {object} `user/message` payload.
 */
export function userMessage(text, images) {
  return { id: `msg-${text}`, role: 'user', content: [{ type: 'text', text }, ...images.map(imageBlock)] }
}

/**
 * Build one tool-result event payload carrying image blocks.
 * @param {string} id - tool call id.
 * @param {readonly object[]} images - attachment references.
 * @returns {object} `tool/result` payload.
 */
export function toolResult(id, images) {
  return { toolCallId: id, message: { role: 'tool', content: images.map(imageBlock) } }
}

/**
 * Build one image content block.
 * @param {object} attachment - durable image reference (or a fragment of one).
 * @returns {{ type: 'image', attachment: object }} block.
 */
export function imageBlock(attachment) {
  return { type: 'image', attachment }
}

/**
 * Build a durable image reference.
 * @param {string} digest - eight hex characters identifying the attachment.
 * @param {number} bytes - encoded byte length.
 * @returns {object} attachment reference.
 */
export function attachment(digest, bytes = 1024) {
  return {
    attachmentId: `sha256:${digest.repeat(64).slice(0, 64)}`,
    mediaType: 'image/png',
    bytes,
    width: 100,
    height: 100,
  }
}
