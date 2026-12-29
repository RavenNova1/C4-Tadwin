import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { transformSync } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Drops unused optional jspdf dynamic dependencies (canvg/dompurify) since pdfExport
 * rasterizes via html2canvas -> JPEG, and minifies copied public/sahabah JS/CSS assets
 * inside dist/ without modifying public/ source files.
 */
function aljamiSizeOptimizerPlugin(): Plugin {
  const STUB_PREFIX = '\0aljami-empty-stub:';
  return {
    name: 'aljami-size-optimizer',
    enforce: 'pre',
    resolveId(id, importer) {
      if ((id === 'canvg' || id === 'dompurify') && (!importer || importer.includes('jspdf'))) {
        return STUB_PREFIX + id;
      }
      return null;
    },
    load(id) {
      if (id.startsWith(STUB_PREFIX)) {
        return 'export default {}; export const Canvg = {}; export const DOMPurify = { sanitize: (x) => x };';
      }
      return null;
    },
    closeBundle() {
      const sahabahDir = path.resolve(import.meta.dirname, 'dist', 'sahabah');
      const targets: Array<{ file: string; loader: 'js' | 'css' }> = [
        { file: 'renderer.js', loader: 'js' },
        { file: 'bridge.js', loader: 'js' },
        { file: 'style.css', loader: 'css' },
      ];
      for (const { file, loader } of targets) {
        const filePath = path.join(sahabahDir, file);
        if (!fs.existsSync(filePath)) continue;
        const src = fs.readFileSync(filePath, 'utf8');
        const out = transformSync(src, {
          loader,
          minify: true,
          target: loader === 'js' ? 'es2022' : undefined,
        });
        fs.writeFileSync(filePath, out.code, 'utf8');
      }
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss(), aljamiSizeOptimizerPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      target: 'es2022',
      minify: 'oxc',
      cssMinify: 'lightningcss',
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('vite/preload-helper') || id.includes('rolldown-runtime')) {
              return 'rolldown-runtime';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/@tiptap') || id.includes('node_modules/prosemirror')) {
              return 'vendor-tiptap';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('node_modules/docx') || id.includes('node_modules/jszip') || id.includes('node_modules/xml')) {
              return 'vendor-docx';
            }
            if (id.includes('node_modules/jspdf') || id.includes('node_modules/html2canvas')) {
              return 'vendor-pdf';
            }
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
