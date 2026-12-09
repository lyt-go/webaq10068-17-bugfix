import { createApp } from 'vue'

import App from './App.vue'
import router from './router'
import { initFaultReporter } from './fault/reporter'
import { submitDashboardTestFault } from './fault/test-fault'
import './styles/global.css'

initFaultReporter('dashboard')
// 值班验证入口：控制台或巡检脚本调用 window.__submitTestFault() 提交一条测试故障。
;(window as unknown as Record<string, unknown>).__submitTestFault = submitDashboardTestFault

const app = createApp(App)
app.use(router)
app.mount('#app')
