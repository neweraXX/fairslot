import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { alias: {
    "@sdk": fileURLToPath(new URL("../sdk", import.meta.url)),
    "@stripe/stripe-js": fileURLToPath(new URL("./src/lib/wallet/unused-stripe.ts", import.meta.url)),
  }, dedupe: ["viem", "react", "react-dom"] },
  server: { host: "0.0.0.0", port: 5173, strictPort: true },
  build: { outDir: "dist", emptyOutDir: true },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    fileParallelism: false,
  },
});
