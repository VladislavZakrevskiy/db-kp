import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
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
    assetsInlineLimit: (path) => (/\.woff2?$/.test(path) ? false : undefined),
    chunkSizeWarningLimit: 600,
  },
});
