import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 開発時は API・フォント・WebSocket を mzslide のサーバ（127.0.0.1:5174）へ転送する
export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api/events": { target: "ws://127.0.0.1:5174", ws: true },
      "/api": "http://127.0.0.1:5174",
      "/fonts": "http://127.0.0.1:5174",
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
