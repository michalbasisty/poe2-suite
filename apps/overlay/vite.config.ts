import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Loaded from file:// inside Electron, so assets must be relative.
// emptyOutDir is off on purpose: on Windows something else often holds this folder open — the overlay
// or hub running from it, an Explorer window, an indexer — and vite's rmSync then fails with EPERM
// before it writes anything. Asset names are content-hashed, so a leftover file is inert and index.html
// is rewritten on every build.
export default defineConfig({ plugins: [react()], base: "./", build: { outDir: "dist", emptyOutDir: false } });
