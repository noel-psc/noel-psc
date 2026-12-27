import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react({
      babel: {
        plugins: ["babel-plugin-react-compiler"],
      },
    }),
    tailwindcss(),
  ],
  build: {
    outDir: "../server/web/dist",
    emptyOutDir: true,
    sourcemap: false,
    // Keep the immutable editor engine cached independently of the writing UI.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/prosemirror-")) return "prosemirror";
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/healthz": "http://127.0.0.1:8080",
    },
  },
});
