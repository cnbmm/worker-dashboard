import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@types': r('./types'),
      '@app-types': r('./types'),
      '@components': r('./src/components'),
      '@services': r('./src/services'),
      '@stores': r('./src/stores'),
      '@pages': r('./src/pages'),
      '@hooks': r('./src/hooks'),
      '@utils': r('./src/utils'),
      '@config': r('./src/config'),
    },
  },
  server: {
    // 本地开发代理：编排引擎走云托管；
    // /worker-dashboard 供本地 dev/preview 代理云函数（生产 API 的 CORS 只放行
    // 线上域名，本地跨域直连会被拒；把设置里 apiBase 配成 /worker-dashboard 即可）。
    // 仅本地服务器行为，不影响生产构建产物。
    proxy: {
      '/worker-dashboard': {
        target: 'https://mochi-d7givmyljc62b4c53.service.tcloudbase.com',
        changeOrigin: true,
      },
      '/orchestrator-api': {
        target: 'https://worker-orchestrator-1440181407.ap-shanghai.run.tcloudbase.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/orchestrator-api/, ''),
      },
    },
  },
  build: {
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          tdesign: ['tdesign-react', 'tdesign-icons-react'],
          data: ['axios', 'zustand', 'immer', '@tanstack/react-query'],
        },
      },
    },
  },
});
