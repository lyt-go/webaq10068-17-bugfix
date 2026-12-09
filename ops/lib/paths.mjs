import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url))

export const ROOT = path.resolve(LIB_DIR, '..', '..')
export const FRONTEND_DIR = path.join(ROOT, 'frontend')
export const VAR_DIR = path.join(ROOT, 'var')
export const RELEASES_DIR = path.join(VAR_DIR, 'releases')
export const CURRENT_LINK = path.join(RELEASES_DIR, 'current')
export const BUILD_OUTPUT_DIR = path.join(VAR_DIR, 'build-output')
export const MATERIALS_DIR = path.join(VAR_DIR, 'materials')
export const FAULTS_FILE = path.join(VAR_DIR, 'faults.jsonl')

export const PUBLIC_HOST = process.env.PUBLIC_HOST || '127.0.0.1'
export const PUBLIC_PORT = Number(process.env.PUBLIC_PORT || 5173)
export const INTERNAL_HOST = process.env.INTERNAL_HOST || '127.0.0.1'
export const INTERNAL_PORT = Number(process.env.INTERNAL_PORT || 5174)
export const PROD_ORIGIN = `http://${PUBLIC_HOST}:${PUBLIC_PORT}`
