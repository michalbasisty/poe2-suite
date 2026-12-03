import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev keeps the root URL and proxies /api to the local server. A production build is served by that
// same server under /planner/, so the planner needs no second port and no proxy: relative data, same
// origin API.
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === "build" ? "/planner/" : "/",
  server: { port: 5174, proxy: { "/api": "http://127.0.0.1:8787" } },
}));
