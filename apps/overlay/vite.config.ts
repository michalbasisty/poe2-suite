import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Loaded from file:// inside Electron, so assets must be relative.
export default defineConfig({ plugins: [react()], base: "./", build: { outDir: "dist" } });
