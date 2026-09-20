import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  base: '/',
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../shared')
    }
  },
  build: {
    // Vendor code changes far less often than app code. Splitting it means a content edit or a
    // component tweak only invalidates the small app chunk, leaving ~300kB of libraries cached.
    // It also lets the browser fetch the chunks in parallel instead of one long file.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('framer-motion') || id.includes('motion-dom') || id.includes('motion-utils')) return 'animation'
          // Measured both ways: the admin panel's icons overlap almost entirely with the public
          // site's, so a shared chunk costs ~0.6kB gzipped over per-entry splitting and buys a
          // stable, independently cached chunk. Shared wins.
          if (id.includes('react-icons') || id.includes('lucide-react')) return 'icons'
          if (id.includes('react-router') || id.includes('@remix-run')) return 'router'
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) return 'react'
          return 'vendor'
        }
      }
    },
    // Default is 500kB; with vendors split no single chunk should approach it.
    chunkSizeWarningLimit: 300
  },
  server: {
    watch: {
      ignored: ['**/dist/**']
    }
  }
})
