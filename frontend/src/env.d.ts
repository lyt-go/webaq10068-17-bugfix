/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string
  readonly VITE_APP_NAME?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** 发布管线在构建时注入的版本号（见 vite.config.ts）。 */
declare const __APP_VERSION__: string
