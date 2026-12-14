// Panel de Administración (/admin). El código fuente vive en src/ y el build
// se escribe en esta misma carpeta (admin/index.html + admin/assets/), que es
// lo que publica GitHub Pages desde main. Tras cambiar src/ (o tesoreria.js /
// facturas-recibidas.js / supabase-client.js, que se empaquetan): npm run build.
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src',
  base: '/admin/',
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  server: { fs: { allow: ['..', '../..'] } },
  build: { outDir: '..', emptyOutDir: false, assetsDir: 'assets' },
});
