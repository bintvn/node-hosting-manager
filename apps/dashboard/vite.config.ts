import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  devtools: {
    apply: 'serve',
  },
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  build: {
    emptyOutDir: true,
    outDir: '../node-hosting-manager/public/dashboard',
  },
  base: './',
});
