/**
 * 故障上报客户端：看板与现场简报两个页面共用。
 *
 * 上报只带版本号、页面标识和错误栈，POST 到本站同源入口 /api/fault-intake；
 * sourcemap 等调试资料不随页面下发，定位发生在内部值班台。
 */

export type FaultPage = 'dashboard' | 'briefing'

export type FaultReport = {
  version: string
  page: FaultPage
  message: string
  stack: string
  href: string
  time: string
}

const INTAKE_URL = '/api/fault-intake'

export function currentVersion(): string {
  try {
    return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev'
  } catch {
    return 'dev'
  }
}

export async function reportFault(
  page: FaultPage,
  error: { message?: unknown; stack?: unknown },
): Promise<void> {
  const payload: FaultReport = {
    version: currentVersion(),
    page,
    message: String(error?.message ?? '未知故障'),
    stack: String(error?.stack ?? ''),
    href: window.location.href,
    time: new Date().toISOString(),
  }
  // 普通 POST 即可；页面卸载途中的上报走 sendBeacon 兜底。
  const body = JSON.stringify(payload)
  try {
    await fetch(INTAKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    })
  } catch {
    if (navigator.sendBeacon) navigator.sendBeacon(INTAKE_URL, body)
  }
}

/** 自动捕获未处理异常与未兑现的 Promise 拒绝。 */
export function initFaultReporter(page: FaultPage): void {
  window.addEventListener('error', (event) => {
    const err = (event as ErrorEvent).error
    void reportFault(page, err ?? { message: (event as ErrorEvent).message })
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason = (event as PromiseRejectionEvent).reason
    void reportFault(
      page,
      reason instanceof Error ? reason : { message: String(reason) },
    )
  })
}
