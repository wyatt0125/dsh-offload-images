/**
 * Command-line grammar for `/offload-images`.
 *
 * The grammar is closed: unknown tokens are an error, never ignored, so a typo
 * cannot silently degrade a confirmed offload into a preview.
 *
 * @module dsh-offload-images/lib/args
 */

/** Accepted spellings of one flag. */
const FLAGS = new Map([
  ['--confirm', 'confirm'],
  ['-y', 'confirm'],
  ['--yes', 'confirm'],
  ['--dry-run', 'dryRun'],
  ['--preview', 'dryRun'],
  ['--all', 'all'],
])

/** Text returned for every malformed invocation. */
export const USAGE = [
  '用法：',
  '/offload-images                          查看图片状态',
  '/offload-images <数量>                   预览最早出现的 N 张，并等待确认',
  '/offload-images --all                    预览全部可卸载图片，并等待确认',
  '/offload-images --dry-run [--all|<数量>] 只预览，不做任何修改',
  '',
  '确认执行：在上面任意卸载命令后追加 --confirm（或 -y）。',
].join('\n')

/**
 * Parse the text following the command name.
 * @param {string} rawInput - verbatim text after `/offload-images`.
 * @returns {object} either `{ ok: false, message }` or an accepted invocation.
 */
export function parseCommandLine(rawInput) {
  const tokens = typeof rawInput === 'string' ? rawInput.trim().split(/\s+/u).filter(token => token.length > 0) : []
  let confirmed = false
  let dryRun = false
  let all = false
  let count
  for (const token of tokens) {
    const flag = FLAGS.get(token.toLowerCase())
    if (flag === 'confirm') confirmed = true
    else if (flag === 'dryRun') dryRun = true
    else if (flag === 'all') all = true
    else if (token.toLowerCase() === 'all') all = true
    else if (/^\d+$/u.test(token)) {
      if (count !== undefined) return { ok: false, message: `只接受一个数量参数。\n\n${USAGE}` }
      count = Number(token)
    } else return { ok: false, message: `无法识别的参数：${token}\n\n${USAGE}` }
  }
  if (all && count !== undefined) return { ok: false, message: `数量与 --all 只能二选一。\n\n${USAGE}` }
  if (count !== undefined && (!Number.isSafeInteger(count) || count <= 0)) {
    return { ok: false, message: `数量必须是大于 0 的整数。\n\n${USAGE}` }
  }
  if (count === undefined && !all && dryRun) all = true
  if (count === undefined && !all) {
    if (confirmed) return { ok: false, message: `--confirm 需要搭配数量或 --all。\n\n${USAGE}` }
    return { ok: true, mode: 'status' }
  }
  return {
    ok: true,
    mode: 'offload',
    requested: count === undefined ? { kind: 'all' } : { kind: 'count', value: count },
    dryRun,
    confirmed,
  }
}
