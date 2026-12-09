import { reportFault } from './reporter'

/**
 * 看板测试故障：从真实源码位置抛出并捕获，走与线上故障相同的上报链路，
 * 供值班流程验证「版本 → 调试资料 → 源码位置」的对应关系。
 */
function explodeForTest(): never {
  throw new Error('看板测试故障')
}

export async function submitDashboardTestFault(): Promise<void> {
  try {
    explodeForTest()
  } catch (error) {
    await reportFault('dashboard', error as Error)
  }
}
