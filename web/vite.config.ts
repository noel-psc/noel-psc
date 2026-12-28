import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Go and React address the same optional stylesheets in development and production.
const fontSheets = ["wenkai.css", "huiwen.css", "marker.css"];

export default defineConfig({
  plugins: [
    react({
      babel: {
        plugins: ["babel-plugin-react-compiler"],
      },
    }),
    tailwindcss(),
    {
      name: "local-survey-origin",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.headers.host?.split(":")[0] === "q.localhost" && req.headers.accept?.includes("text/html")) {
            if (!/^\/[a-z2-9]{16}(?:\?|$)/.test(req.url ?? "")) {
              res.writeHead(404).end();
              return;
            }
            req.url = "/survey.html";
          }
          next();
        });
      },
    },
  ],
  build: {
    outDir: "../server/web/dist",
    emptyOutDir: true,
    sourcemap: false,
    // The site's font-src 'self' policy excludes data URLs, including tiny subsets.
    assetsInlineLimit: file => file.endsWith(".woff2") ? false : undefined,
    rollupOptions: {
      input: ["index.html", "survey.html", ...fontSheets.map(name => `fonts/${name}`)],
      output: {
        assetFileNames: ({ names }) => fontSheets.includes(names[0])
          ? "fonts/[name].[ext]" : "assets/[name]-[hash].[ext]",
        // Keep the immutable editor engine cached independently of the writing UI.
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
