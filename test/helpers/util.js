/**
 * Read one session double through the plugin's own survey code.
 *
 * Tests assert on this reader so a wrong reading cannot pass by agreeing with a
 * second, test-only walk.
 *
 * @module dsh-offload-images/test/helpers/util
 */

import { summarizeOccurrences, surveyImages } from '../../lib/survey.js'

/**
 * Survey a session double.
 * @param {object} session - session double.
 * @returns {{ occurrences: object[], unreadable: object[], summary: object }} survey and its totals.
 */
export function summarise(session) {
  const survey = surveyImages(session.surface.nodes, {
    event: seq => session.eventAt(seq),
    message: event => session.deriveEventMessage(event),
  })
  return { ...survey, summary: summarizeOccurrences(survey.occurrences) }
}
