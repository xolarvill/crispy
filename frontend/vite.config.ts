import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": "/src" } },
  build: {
    // @twick/* and tldraw ship pre-bundled lazy-loaded vendor chunks > 500 kB.
    chunkSizeWarningLimit: 3500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/scheduler/")
          )
            return "react-vendor";
          if (
            id.includes("/node_modules/motion/") ||
            id.includes("/node_modules/framer-motion/")
          )
            return "motion";
          if (
            id.includes("/node_modules/tldraw/") ||
            id.includes("/node_modules/@tldraw/") ||
            id.includes("/node_modules/@tiptap/") ||
            id.includes("/node_modules/prosemirror-")
          )
            return "tldraw";
          if (
            id.includes("/node_modules/konva/") ||
            id.includes("/node_modules/react-konva/") ||
            id.includes("/node_modules/react-reconciler/")
          )
            return "konva";
          if (id.includes("/node_modules/@twick/live-player/"))
            return "twick-player";
          if (id.includes("/node_modules/@twick/video-editor/"))
            return "twick-editor";
          if (id.includes("/node_modules/@twick/timeline/"))
            return "twick-timeline";
          if (
            id.includes("/node_modules/@radix-ui/") ||
            id.includes("/node_modules/lucide-react/")
          )
            return "ui-vendor";
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.CRISPY_DEV_API || "http://127.0.0.1:8000",
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
