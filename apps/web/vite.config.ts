import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const { VITE_DEV_GATEWAY_PORT: port = '8080' } = loadEnv(mode, process.cwd());
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('VITE_DEV_GATEWAY_PORT must be a TCP port between 1 and 65535.');
  }
  const gateway = `http://127.0.0.1:${port}`;
  return {
    plugins: [react()],
    server: { proxy: { '/api': gateway, '/health': gateway, '/go/': gateway } },
    test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'], clearMocks: true },
  };
});
