/**
 * Plain-text command results for `/offload-images`.
 *
 * Every string names a fact the plugin actually observed: counts come from one
 * survey, byte totals sum only occurrences that carry an encoded length, and no
 * line claims a durable write the append did not perform.
 *
 * @module dsh-offload-images/lib/messages
 */

import { formatBytes, formatTime } from './format.js'

/**
 * Render the image-context status block.
 * @param {object} summary - `summarizeOccurrences` output.
 * @param {{ unreadable: readonly object[] }} survey - survey output for unreadable nodes.
 * @returns {string} status text.
 */
export function statusText(summary, survey) {
  if (summary.total === 0) {
    return ['图片上下文状态', '当前会话没有图片。'].join('\n')
  }
  const lines = [
    '图片上下文状态',
    `图片总数：${summary.total}`,
    `已卸载：${summary.offloaded}`,
    `当前保留：${summary.retained}`,
    `可卸载：${summary.offloadable}`,
    `累计大小：${formatBytes(summary.totalBytes)}（保留 ${formatBytes(summary.retainedBytes)} / 已卸载 ${formatBytes(summary.offloadedBytes)}）`,
    `最早图片：${formatTime(summary.earliest)}`,
  ]
  if (summary.unknownIdentity > 0) {
    lines.push(`无法确认附件身份：${summary.unknownIdentity}（不会自动卸载）`)
  }
  if (summary.unknownBytes > 0) {
    lines.push(`缺少字节信息：${summary.unknownBytes}（未计入累计大小）`)
  }
  if (survey.unreadable.length > 0) {
    lines.push(`无法读取的消息节点：${survey.unreadable.length}（其中的图片不计入统计）`)
  }
  lines.push('计数口径：按当前请求可见的图片 occurrence（user/message 与 tool/result 节点）。')
  return lines.join('\n')
}

/**
 * Render the offload preview block.
 * @param {object} summary - `summarizeOccurrences` output.
 * @param {object} plan - `planOffload` output.
 * @param {{ dryRun: boolean, confirmHint: string }} options - rendering options.
 * @returns {string} preview text.
 */
export function previewText(summary, plan, options) {
  const count = plan.selected.length
  if (count === 0) {
    const lines = ['图片卸载预览', '没有可卸载的图片。', `已卸载：${summary.offloaded} / 图片总数：${summary.total}`]
    return lines.join('\n')
  }
  const lines = [
    options.dryRun ? '图片卸载预览（仅预览，未做任何修改）' : '图片卸载预览',
    `计划卸载：${count} 张`,
    `剩余图片：${summary.retained - count} 张`,
    '卸载策略：最早出现优先',
    `涉及附件：${plan.attachments} 个（同一附件重复引用按 occurrence 分别计数）`,
  ]
  if (plan.unknownBytes > 0) {
    lines.push(`请求图片减少：${formatBytes(plan.bytes)}（另有 ${plan.unknownBytes} 张缺少字节信息）`)
  } else {
    lines.push(`请求图片减少：${formatBytes(plan.bytes)}（${formatBytes(summary.retainedBytes)} → ${formatBytes(summary.retainedBytes - plan.bytes)}）`)
  }
  lines.push(`时间范围：${formatTime(plan.earliest)} → ${formatTime(plan.latest)}`)
  if (plan.clamped) {
    lines.push(`注意：可卸载只有 ${plan.eligibleCount} 张，少于请求的 ${plan.requestedCount} 张，按 ${plan.eligibleCount} 张执行。`)
  }
  if (options.dryRun) {
    lines.push('', '预览模式不做任何修改；去掉 --dry-run 重新执行会给出确认命令。')
  } else {
    lines.push('', '是否执行？', `确认执行：${options.confirmHint}`)
  }
  return lines.join('\n')
}

/**
 * Render the completion block.
 * @param {object} result - committed counts.
 * @param {number} result.offloaded - occurrences this command offloaded.
 * @param {number} result.retained - occurrences still retained afterwards.
 * @param {number} result.seq - sequence of the appended `image/offload` event.
 * @param {boolean} result.durable - whether the session flush completed.
 * @returns {string} completion text.
 */
export function doneText(result) {
  const lines = [
    '图片卸载完成',
    `成功卸载：${result.offloaded} 张`,
    `当前保留：${result.retained} 张`,
    '原始附件：全部保留（未删除附件文件，未改动历史消息）',
    `事件：image/offload @ seq ${result.seq}`,
    '占位信息里保留了附件标识与只读路径，需要时可按该路径重新读取原图。',
  ]
  if (!result.durable) {
    lines.push('落盘：本次写入尚未确认持久化（见上方错误详情），不要重复累计卸载。')
  }
  return lines.join('\n')
}

/**
 * Render the reason an offload request had nothing to do.
 * @param {object} summary - `summarizeOccurrences` output.
 * @returns {string} explanation.
 */
export function nothingToOffloadText(summary) {
  if (summary.total === 0) return '当前会话没有图片，无需卸载。'
  return `没有可卸载的图片：图片总数 ${summary.total}，其中已卸载 ${summary.offloaded}`
    + `${summary.unknownIdentity > 0 ? `，无法确认附件身份 ${summary.unknownIdentity}` : ''}。`
}

/**
 * Render the failure of the durable write.
 * @param {unknown} error - the rejection value from `session.append`.
 * @returns {string} explanation.
 */
export function appendFailedText(error) {
  return '卸载事件写入失败，未做任何修改：会话在提交前拒绝了这次 image/offload。\n'
    + `原因：${describeError(error)}`
}

/**
 * Render a persistence failure after a committed append.
 * @param {number} seq - sequence of the committed event.
 * @param {unknown} error - the rejection value from the flush.
 * @returns {string} explanation.
 */
export function persistFailedText(seq, error) {
  return `卸载已应用到当前会话（image/offload @ seq ${seq}），但落盘失败：${describeError(error)}\n`
    + '内存中的会话状态是完整的；重复执行会跳过已卸载的图片，不会叠加计数。'
}

/**
 * Render the invariant violation guard.
 * @param {number} expected - offloaded count the command expected.
 * @param {number} actual - offloaded count observed afterwards.
 * @returns {string} explanation.
 */
export function inconsistentText(expected, actual) {
  return `卸载结果与预期不一致：预期已卸载 ${expected} 张，实际 ${actual} 张。`
    + '请用 /offload-images 重新查看状态，不要继续批量卸载。'
}

/**
 * Text for an offload request rejected because the agent is busy.
 * @param {unknown} error - the synchronous claim failure.
 * @returns {string} explanation.
 */
export function busyText(error) {
  return '当前会话正在执行一轮请求，无法安全改写它的消息表面。\n'
    + `请在当前回合结束后重试。\n原因：${describeError(error)}`
}

/**
 * Text for an unexpected failure inside the command.
 * @param {unknown} error - the rejection value.
 * @returns {string} explanation.
 */
export function internalFailureText(error) {
  return `图片卸载失败：${describeError(error)}`
}

/**
 * Describe an arbitrary rejection value without assuming it is an Error.
 * @param {unknown} error - the rejection value.
 * @returns {string} one-line description.
 */
export function describeError(error) {
  if (error instanceof Error) return error.message.length > 0 ? error.message : error.name
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error) ?? String(error)
  } catch {
    return String(error)
  }
}
