import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const GAS_WORKER_STUB_ID = '\0gas-pdf-worker-stub';

function gasPdfWorkerStubPlugin(): Plugin {
  return {
    name: 'kilife-gas-pdf-worker-stub',
    enforce: 'pre',
    resolveId(source) {
      if (source === 'pdfjs-dist/build/pdf.worker.min.mjs?url') {
        return GAS_WORKER_STUB_ID;
      }
      return null;
    },
    load(id) {
      if (id === GAS_WORKER_STUB_ID) {
        return 'export default "";';
      }
      return null;
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isGas = mode === 'gas';
  // SECURITY: Never embed .env admin credentials in ANY compiled bundle (`dist/` or `dist-gas/`).
  // Only load them during local `vite` dev server (`command === 'serve'`); GAS verifies salted
  // 8,000-round SHA-256 hashes strictly server-side inside Code.gs.
  const isLocalDevServe = command === 'serve' && !isGas;
  const env = isLocalDevServe ? loadEnv(mode, process.cwd(), '') : {};
  const localAdminUser = isLocalDevServe ? (env.KILIFE_ADMIN_USER ?? '').trim() : '';
  const localAdminCode = isLocalDevServe ? (env.KILIFE_ADMIN_CODE ?? '').trim() : '';

  return {
    plugins: [react(), tailwindcss(), ...(isGas ? [gasPdfWorkerStubPlugin()] : [])],
    define: {
      __GAS_BUILD__: JSON.stringify(isGas),
      // Cloudflare build: login & admin are checked server-side by worker/ (D1 + secrets)
      __CF_BUILD__: JSON.stringify(mode === 'cloudflare'),
      __OPEN_BUILD__: JSON.stringify(false),
      __LOCAL_ADMIN_USER__: JSON.stringify(localAdminUser),
      __LOCAL_ADMIN_CODE__: JSON.stringify(localAdminCode),
    },
    server: {
      port: 5178,
      strictPort: false,
      watch: {
        ignored: ['**/dist/**', '**/dist-gas/**', '**/gas/**'],
      },
    },
    ...(isGas
      ? {
          build: {
            outDir: 'dist-gas',
            emptyOutDir: true,
            cssCodeSplit: false,
            assetsInlineLimit: 100_000,
            rollupOptions: {
              output: {
                format: 'iife',
                inlineDynamicImports: true,
                entryFileNames: 'app.js',
                assetFileNames: 'app.[ext]',
              },
            },
          },
        }
      : {}),
  };
});
