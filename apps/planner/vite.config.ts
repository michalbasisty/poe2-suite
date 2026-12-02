import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The planner talks to the local server for calculations once calcBuild lands (POST /api/planner/calc);
// until then it runs a mock calculator in the browser.
export default defineConfig({
  plugins: [react()],
  server: { port: 5174, proxy: { "/api": "http://127.0.0.1:8787" } },
});
