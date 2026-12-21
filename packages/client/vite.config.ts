import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'node',
    setupFiles: ['./test/setup.ts'],
    testTimeout: 90_000,
    hookTimeout: 30_000,
  },
}));
