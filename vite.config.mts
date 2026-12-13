import { defineConfig } from 'vite';
import { resolve } from 'path';

/**
 * Vite configuration for serving webview test pages
 *
 * This serves the webview HTML files in a standalone browser for Playwright testing.
 * The VS Code API is mocked by e2e/fixtures/vscode-mock.ts.
 *
 * Reference: Nx Console uses a similar pattern
 * https://github.com/nrwl/nx-console/tree/master/apps/generate-ui-v2-e2e
 */
export default defineConfig({
  root: 'e2e/webview-fixtures',
  publicDir: resolve(import.meta.dirname, 'e2e/fixtures'),
  server: {
    port: 5173,
    strictPort: true,
    // Allow serving files from dist/webview for compiled Svelte components
    fs: {
      allow: ['.', resolve(import.meta.dirname, 'dist')],
    },
  },
  resolve: {
    alias: {
      // Allow /dist/* imports to resolve to the workspace dist folder
      '/dist': resolve(import.meta.dirname, 'dist'),
    },
  },
  build: {
    outDir: resolve(import.meta.dirname, 'dist/webview-test'),
  },
});
