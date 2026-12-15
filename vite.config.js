import { defineConfig } from "vite";

export default defineConfig({
  // Capacitor native apps load assets via file://, so relative base is required
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2020",
  },
});
