/**
 * Value formatting for the command's plain-text results.
 * @module dsh-offload-images/lib/format
 */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/**
 * Format an exact byte count with binary units.
 * @param {number | undefined} bytes - byte count, or undefined when unknown.
 * @returns {string} human-readable size.
 */
export function formatBytes(bytes) {
  if (bytes === undefined) return '未知'
  if (bytes < 1024) return `${bytes} B`
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = value >= 100 ? 0 : 1
  return `${value.toFixed(digits)} ${UNITS[unit]}`
}

/** Pad a number to two digits. */
function two(value) {
  return String(value).padStart(2, '0')
}

/**
 * Format an epoch-millisecond timestamp in the Host's local time.
 * @param {number | undefined} time - Unix epoch milliseconds.
 * @returns {string} `YYYY-MM-DD HH:mm`, or `未知`.
 */
export function formatTime(time) {
  if (time === undefined) return '未知'
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return '未知'
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} `
    + `${two(date.getHours())}:${two(date.getMinutes())}`
}
