/** 解析 Chrome 风格错误栈里的帧：URL + 行 + 列。 */

const FRAME_RE = /at\s+(?:.*?\s+\()?((?:https?|file):\/\/[^\s)]+):(\d+):(\d+)\)?/g

export function parseStackFrames(stack) {
  const frames = []
  for (const match of String(stack ?? '').matchAll(FRAME_RE)) {
    frames.push({ url: match[1], line: Number(match[2]), column: Number(match[3]) })
  }
  return frames
}

/** 取出帧 URL 的路径部分（如 /assets/desk-abc123.js），解析失败返回 null。 */
export function frameUrlPath(url) {
  try {
    return new URL(url).pathname
  } catch {
    return null
  }
}
