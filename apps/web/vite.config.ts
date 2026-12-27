import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  const { VITE_DEV_GATEWAY_PORT: port = '8080' } = loadEnv(mode, process.cwd());
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('VITE_DEV_GATEWAY_PORT must be a TCP port between 1 and 65535.');
  }
  const gateway = `http://127.0.0.1:${port}`;
  return {
    plugins: [react(), {
      name: 'cookist-react-site-runtime',
      resolveId(id) {
        return id === 'virtual:react-site-runtime' ? '\0' + id : undefined;
      },
      async load(id) {
        if (id !== '\0virtual:react-site-runtime') return;
        const { outputFiles } = await build({
          absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
          stdin: { contents: "export { default as React } from 'react'; export { createRoot } from 'react-dom/client';", resolveDir: fileURLToPath(new URL('.', import.meta.url)) },
          bundle: true, minify: true, write: false, format: 'iife', globalName: 'CookistSite',
          define: { 'process.env.NODE_ENV': '"production"' },
        });
        return `export default ${JSON.stringify(outputFiles[0].text)};`;
      },
    }],
    server: { proxy: { '/api': gateway, '/health': gateway, '/go/': gateway } },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
      clearMocks: true,
      testTimeout: 10_000,
      hookTimeout: 10_000,
    },
  };
});
