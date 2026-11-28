import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
// vitest/config extends Vite's config with the `test` block.
import { defineConfig } from "vitest/config";

const VENDOR_CHUNKS = {
  react: ["react", "react-dom", "scheduler", "react-router", "react-router-dom", "@tanstack/react-query"],
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8001", changeOrigin: false },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Vite 8 (Rolldown) only takes the function form. Since react-router 7 the code lives in
        // react-router; react-router-dom just re-exports it.
        manualChunks(id: string) {
          const pkg = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id)?.[1].replace("\\", "/");
          if (!pkg) return undefined;
          if (VENDOR_CHUNKS.react.includes(pkg)) return "react";
          if (pkg === "recharts" || pkg.startsWith("d3-") || pkg === "victory-vendor") return "charts";
          if (pkg.startsWith("@xyflow/")) return "flow";
          return undefined;
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    // Coverage instrumentation on a loaded machine pushes some tests past the 5 s default.
    testTimeout: 15000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text"],
      include: ["src/**/*.{ts,tsx}"],
      // shadcn/ui primitives are generated code; tests and setup are not product code.
      exclude: ["src/components/ui/**", "src/**/*.test.{ts,tsx}", "src/test/**", "src/main.tsx"],
    },
  },
});
