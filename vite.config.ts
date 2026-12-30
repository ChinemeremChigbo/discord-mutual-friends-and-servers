import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "graph_ui",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../build/ui",
    emptyOutDir: true,
    target: "es2022",
    license: { fileName: "THIRD-PARTY-NOTICES.md" },
  },
});
