import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 各页面从本地数据服务读取记录，入口位于 src/api/local-service.ts。
//
// 发布边界约定：
// - RELEASE_VERSION：发布管线注入的版本号，构建时写进页面，故障上报按它归档。
// - INTERNAL_DEBUG=1：生成 hidden sourcemap（不带 sourceMappingURL 注释）。
//   这些 .map 只属于内部调试资料，发布时由 ops/release.mjs 拆走，
//   绝不进入公开目录；普通构建则完全不产生 .map。
const releaseVersion = process.env.RELEASE_VERSION || 'dev'

export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify(releaseVersion),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // 关掉自动打开页面：起服务时只打印地址，不拉起浏览器
    open: false,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    rollupOptions: { input: { app: 'index.html', desk: 'desk.html' } },
    sourcemap: process.env.INTERNAL_DEBUG === '1' ? 'hidden' : false,
  },
})
