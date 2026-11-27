import { resolve } from 'path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

// Packaged pages only load their own bundled files. KaTeX needs inline styles; images are
// local captures (data URLs), so remote images in recognized Markdown are not fetched.
// Development builds skip the policy because the Vite dev server injects inline scripts.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'openmathpix-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      },
    ],
  };
}

// Linux support is compiled into Linux builds only (see src/main/linux-desktop.ts). Builds made
// on Windows replace the flag with false, which removes all of it: the Windows app is unchanged.
// OPENMATHPIX_TARGET_PLATFORM=linux builds the Linux variant elsewhere (packaging checks).
const LINUX_BUILD = (process.env.OPENMATHPIX_TARGET_PLATFORM ?? process.platform) === 'linux';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    define: { 'globalThis.__OPENMATHPIX_LINUX__': JSON.stringify(LINUX_BUILD) },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'mfr-worker': resolve(__dirname, 'src/main/mfr-worker.ts'),
          'uninstall-data': resolve(__dirname, 'src/main/uninstall-data.ts'),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    plugins: [react(), contentSecurityPolicy()],
    css: {
      postcss: './postcss.config.js',
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          overlay: resolve(__dirname, 'src/renderer/overlay.html'),
          popup: resolve(__dirname, 'src/renderer/popup.html'),
        },
      },
    },
  },
});
