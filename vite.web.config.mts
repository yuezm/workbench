import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { workspaceAliases } from './scripts/build/workspace-aliases.mjs'

/** Web 产物由服务端同源托管：鉴权走 HttpOnly cookie，避免前端持有 token 或跨域。 */
export default defineConfig({
  root: resolve('apps/web'),
  base: '/',
  resolve: {
    alias: [...workspaceAliases],
  },
  plugins: [react(), tailwindcss()],
  build: {
    outDir: resolve('out/web'),
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: process.env['WORKBENCH_DEV_API'] ?? 'http://127.0.0.1:9001',
        changeOrigin: false,
      },
    },
  },
})
