import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // The colours and typefaces come from the app itself, one folder up.
  server: { port: 1430, strictPort: true, fs: { allow: [".."] } },
});
