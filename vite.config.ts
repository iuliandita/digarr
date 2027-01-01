import { copyFileSync, mkdirSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, gzip } from 'node:zlib'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The server serves this from dist/api-docs, outside the emptied web output.
function copyApiDocsViewer(): Plugin {
  return {
    name: 'copy-api-docs-viewer',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(__dirname, 'dist/api-docs')
      mkdirSync(outDir, { recursive: true })
      copyFileSync(
        path.resolve(__dirname, 'node_modules/redoc/bundles/redoc.standalone.js'),
        path.join(outDir, 'redoc.standalone.js'),
      )
    },
  }
}

// Writes .br and .gz copies that the server's static handler picks by Accept-Encoding.
function precompressWebOutput(): Plugin {
  let outDir = ''
  return {
    name: 'precompress-web-output',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    async closeBundle() {
      const files = await readdir(outDir, { recursive: true })
      await Promise.all(
        files
          .filter((file) => /\.(js|css|html|svg|json)$/.test(file))
          .map(async (file) => {
            const target = path.join(outDir, file)
            const source = await readFile(target)
            if (source.length < 1024) return
            const [br, gz] = await Promise.all([
              promisify(brotliCompress)(source),
              promisify(gzip)(source, { level: 9 }),
            ])
            await Promise.all([writeFile(`${target}.br`, br), writeFile(`${target}.gz`, gz)])
          }),
      )
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), copyApiDocsViewer(), precompressWebOutput()],
  // Fallbacks ('dev'/'local') must stay in sync with src/version.ts.
  define: {
    'process.env.DIGARR_GIT_SHA': JSON.stringify(process.env.DIGARR_GIT_SHA ?? 'dev'),
    'process.env.DIGARR_CHANNEL': JSON.stringify(process.env.DIGARR_CHANNEL ?? 'local'),
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  root: '.',
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        app: path.resolve(__dirname, 'index.html'),
        spotifyBridge: path.resolve(__dirname, 'spotify-embed-bridge.html'),
      },
      output: {
        // 10-char hashes (default 8) force new URLs once, so browsers drop immutable copies cached without CORS headers (#1119).
        entryFileNames: 'assets/[name]-[hash:10].js',
        chunkFileNames: 'assets/[name]-[hash:10].js',
        assetFileNames: 'assets/[name]-[hash:10][extname]',
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
    },
  },
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    alias: { '@': path.resolve(__dirname, './src') },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/web/**/*.tsx',
        'src/index.ts',
        'src/**/types.ts',
        'src/**/*.d.ts',
        'src/core/i18n/messages/**',
        'src/db/schema.ts',
        'src/server/openapi.ts',
        'drizzle/**',
      ],
      thresholds: {
        lines: 80,
        functions: 75,
        branches: 65,
        statements: 78,
      },
    },
  },
})
