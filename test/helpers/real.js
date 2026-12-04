/**
 * Loads the running installation's real session, projection, and llm modules.
 *
 * Tests assert against the installed packages rather than local copies, so a
 * payload this plugin writes is validated by the code that actually consumes it.
 * Reading an Electron ASAR needs the Electron runtime (`ELECTRON_RUN_AS_NODE=1`
 * with the app executable); under plain Node the load fails and the affected
 * tests are skipped instead of silently passing.
 *
 * @module dsh-offload-images/test/helpers/real
 */

import path from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Resolve one file inside the installed package scope.
 * @param {string} scope - `node_modules/@deepseek-ai` directory.
 * @param {string} specifier - path below the scope.
 * @returns {Promise<object>} the imported module.
 */
function load(scope, specifier) {
  return import(pathToFileURL(path.join(scope, specifier)).href)
}

/**
 * Import the real modules the tests compare against.
 * @returns {Promise<object>} module table, or `{ error }` when unavailable.
 */
export async function loadRealModules() {
  const installDir = process.env.DSH_INSTALL_DIR
  if (typeof installDir !== 'string' || installDir.length === 0) {
    return { error: new Error('DSH_INSTALL_DIR is not set; run the suite with the DSH runtime') }
  }
  const scope = path.dirname(installDir)
  try {
    const session = await load(scope, 'dsh-session/lib/index.js')
    const llm = await load(scope, 'dsh-llm/lib/index.js')
    const projection = await load(scope, 'dsh-compaction-image-offload/lib/types/projection.js')
    const imageOffload = await load(scope, 'dsh-compaction-image-offload/lib/types/image-offload.js')
    return {
      foldSurface: session.foldSurface,
      deriveEventMessage: session.deriveEventMessage,
      requiredImageOffload: llm.requiredImageOffload,
      projectOffloadedImages: llm.projectOffloadedImages,
      offloadedImageText: llm.offloadedImageText,
      imageOffloadProjection: projection.imageOffloadProjection,
      offloadOldestImages: imageOffload.offloadOldestImages,
    }
  } catch (error) {
    return { error }
  }
}
