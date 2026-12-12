import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev-server proxy: SPA always calls /v1, nginx does the same in production.
// Override the target with VITE_API_PROXY when the backend runs elsewhere.
export default defineConfig({
  plugins: [react()],
  // Effector and React must be singletons: duplicate copies break store identity.
  resolve: {
    dedupe: ["react", "react-dom", "effector", "effector-react"],
  },
  server: {
    proxy: {
      "/v1": {
        target: process.env.VITE_API_PROXY ?? "http://127.0.0.1:8080",
        changeOrigin: true,
      },
    },
  },
  build: {
    manifest: true,
    // Keep font subsets cacheable and load only the ranges used by the page.
    assetsInlineLimit: (path) => (/\.woff2?$/.test(path) ? false : undefined),
    chunkSizeWarningLimit: 600,
  },
});
