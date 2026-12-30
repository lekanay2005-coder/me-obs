import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Extra preview hostnames are passed per process in __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS.
  // Vite only applies that variable when allowedHosts is an array.
  server: { host: '0.0.0.0', port: 3000, strictPort: true, allowedHosts: [] },
  preview: { host: '0.0.0.0', port: 3000, strictPort: true, allowedHosts: [] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
