/**
 * 极简 sourcemap 解码：把「构建产物 行:列」映射回「源码 文件:行:列」。
 * 只实现定位所需的 VLQ 解码与二分查找，不依赖外部包。
 */

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_VALUE = new Map([...B64_CHARS].map((ch, i) => [ch, i]))

function decodeVlq(segment, state) {
  let result = 0
  let shift = 0
  let continuation = true
  while (continuation) {
    if (state.pos >= segment.length) throw new Error('VLQ 段不完整')
    const digit = B64_VALUE.get(segment[state.pos++])
    if (digit === undefined) throw new Error('VLQ 非法字符')
    continuation = (digit & 32) !== 0
    result += (digit & 31) << shift
    shift += 5
  }
  const negative = (result & 1) === 1
  result >>= 1
  return negative ? -result : result
}

/** 把 mappings 字符串解析成「按生成行组织的段数组」。段: [genCol, srcIdx, srcLine, srcCol, nameIdx] */
function parseMappings(mappings) {
  const lines = []
  let srcIdx = 0
  let srcLine = 0
  let srcCol = 0
  let nameIdx = 0
  for (const lineStr of mappings.split(';')) {
    const segments = []
    let genCol = 0
    if (lineStr.length > 0) {
      for (const segStr of lineStr.split(',')) {
        const state = { pos: 0 }
        genCol += decodeVlq(segStr, state)
        if (state.pos >= segStr.length) {
          segments.push([genCol, -1, -1, -1, -1])
          continue
        }
        srcIdx += decodeVlq(segStr, state)
        srcLine += decodeVlq(segStr, state)
        srcCol += decodeVlq(segStr, state)
        let name = -1
        if (state.pos < segStr.length) {
          nameIdx += decodeVlq(segStr, state)
          name = nameIdx
        }
        segments.push([genCol, srcIdx, srcLine, srcCol, name])
      }
    }
    lines.push(segments)
  }
  return lines
}

const parsedCache = new WeakMap()

/**
 * 在 sourcemap 里查生成位置对应的源码位置。
 * @param map 解析后的 .map JSON（含 sources/names/mappings）
 * @param line 生成代码行号（1 起，与调用栈一致）
 * @param column 生成代码列号（1 起，与 Chrome 调用栈一致）
 */
export function lookupOriginalPosition(map, line, column) {
  let lines = parsedCache.get(map)
  if (!lines) {
    lines = parseMappings(map.mappings)
    parsedCache.set(map, lines)
  }
  const segments = lines[line - 1]
  if (!segments || segments.length === 0) return null
  const target = Math.max(0, column - 1)
  // 二分：找 genCol <= target 的最后一段
  let lo = 0
  let hi = segments.length - 1
  let best = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (segments[mid][0] <= target) {
      best = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  if (best < 0) return null
  const [, srcIdx, srcLine, srcCol, nameIdx] = segments[best]
  if (srcIdx < 0) return null
  return {
    source: map.sources[srcIdx] ?? '(未知源码)',
    line: srcLine + 1,
    column: srcCol + 1,
    name: nameIdx >= 0 ? map.names?.[nameIdx] ?? null : null,
  }
}
