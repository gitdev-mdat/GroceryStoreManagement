import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Open the TLS connection to Supabase while the app script is still
// downloading: the first data request no longer pays the connection setup
// (measured ~1.0 s extra for the first request from Vietnam).
function preconnectSupabase(url) {
  return {
    name: 'hk-preconnect-supabase',
    transformIndexHtml() {
      if (!/^https:\/\//.test(url || '')) return []
      return [{ tag: 'link', attrs: { rel: 'preconnect', href: new URL(url).origin, crossorigin: '' }, injectTo: 'head-prepend' }]
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    preconnectSupabase(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'maskable-icon.png'],
      manifest: {
        name: 'Hải Kiều - Quản lý Sổ sách',
        short_name: 'Hải Kiều',
        description: 'Phần mềm Quản lý Doanh thu & Sổ sách Hộ Kinh Doanh',
        theme_color: '#1E3A5F',
        background_color: '#1E3A5F',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: 'icon-192.png',
            type: 'image/png',
            sizes: '192x192'
          },
          {
            src: 'icon-512.png',
            type: 'image/png',
            sizes: '512x512'
          }
        ]
      }
    })
  ]
}))
