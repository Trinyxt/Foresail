import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The page phones open. The relay serves it. */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "../dist-phone", emptyOutDir: true },
});
