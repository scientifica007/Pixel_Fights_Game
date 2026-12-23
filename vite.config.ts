import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig(() => {
  const isPages = process.env.VITE_DEPLOY_TARGET === 'pages';

  const input: Record<string, string> = {
    main: resolve(__dirname, 'index.html'),
  };

  // Never include the Administration Center in the GitHub Pages public build.
  if (!isPages) {
    input.admin = resolve(__dirname, 'admin/index.html');
  }

  return {
    root: '.',
    publicDir: 'public',
    define: {
      __DEPLOY_TARGET__: JSON.stringify(isPages ? 'pages' : 'lan'),
      __APP_VERSION__: JSON.stringify('1.0.0'),
      __BUILD_ID__: JSON.stringify(`pf-1.0.0-${new Date().toISOString().slice(0, 10)}`),
    },
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'shared'),
        '@client': resolve(__dirname, 'client'),
        '@admin': resolve(__dirname, 'admin'),
      },
    },
    build: {
      outDir: isPages ? 'dist-pages' : 'dist-client',
      emptyOutDir: true,
      target: 'es2020',
      sourcemap: false,
      rollupOptions: {
        input,
      },
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
    },
  };
});
