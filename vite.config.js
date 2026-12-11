import { defineConfig } from 'vite';
import { digitalTwinAssets } from './scripts/digital-twin-assets.mjs';
import { visionAssets } from './scripts/vision-assets.mjs';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/carrito-iot-control/' : '/',
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    host: 'localhost',
    port: 5500,
    strictPort: true,
  },
  preview: {
    host: 'localhost',
    port: 4173,
    strictPort: true,
  },
  plugins: [digitalTwinAssets(), visionAssets()],
}));
