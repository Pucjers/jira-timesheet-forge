import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: ''` makes asset URLs relative, which Forge requires because Custom UI
// is served from a nested, signed CDN path.
export default defineConfig({
  plugins: [react()],
  base: '',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
