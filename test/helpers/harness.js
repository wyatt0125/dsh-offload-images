/**
 * Mount the plugin against a session double and drive it like the command
 * registry does: one invocation in, one settled result out.
 *
 * @module dsh-offload-images/test/helpers/harness
 */

import { apply } from '../../index.js'

/**
 * Register the plugin's command against a minimal context double.
 * @param {object} session - session double.
 * @param {{ flushError?: unknown }} [options] - injected durability failure.
 * @returns {object} harness with the captured definition and a `run` driver.
 */
export function mountPlugin(session, options = {}) {
  let definition
  const flushCalls = []
  const ctx = {
    effect(callback) {
      return callback()
    },
    commands: {
      register(candidate) {
        definition = candidate
        return () => { definition = undefined }
      },
    },
    sessions: {
      async flush(target) {
        flushCalls.push(target)
        if (options.flushError !== undefined) throw options.flushError
        return true
      },
    },
  }
  apply(ctx)
  if (definition === undefined) throw new Error('plugin registered no command')

  /**
   * Invoke the registered command.
   * @param {string} rawInput - text after the command name.
   * @param {{ agent?: object, signal?: AbortSignal }} [overrides] - substitution seams.
   * @returns {Promise<object>} the settled command result.
   */
  const run = (rawInput, overrides = {}) => definition.handler({
    commandId: 'cmd-test',
    agent: overrides.agent ?? {
      session,
      runMaintenance: task => task(new AbortController().signal),
    },
    rawInput,
    attachments: [],
    signal: overrides.signal ?? new AbortController().signal,
  })

  return { definition, flushCalls, run }
}
