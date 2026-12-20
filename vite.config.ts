import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist/web" },
  server: {
    host: "127.0.0.1",
    strictPort: true,
    watch: { ignored: ["**/.data/**", "**/dist/**", "**/test-results/**"] },
    proxy: { "/api": `http://127.0.0.1:${process.env.PORT || 8787}` },
    fs: { deny: [".env", ".env.*", "**/.git/**", "**/.data/**", "**/*.conf", "**/*.yaml"] },
  },
});
