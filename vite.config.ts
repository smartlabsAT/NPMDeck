import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { config as readEnvFile } from 'dotenv'

const DEFAULT_SERVER_PORT = '3000'

// Read the same .env file as the Express server, without changing Vite's own environment
const { parsed: envFile = {} } = readEnvFile({ processEnv: {}, quiet: true })
const env = { ...envFile, ...process.env }
const proxyTarget = env.VITE_PROXY_TARGET || `http://localhost:${env.PORT || DEFAULT_SERVER_PORT}`

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  publicDir: 'public',
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, '/api')
      }
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: true
  }
})