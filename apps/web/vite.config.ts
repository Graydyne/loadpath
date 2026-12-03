import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"

/** Vendor chunks that change rarely, so a UI change re-downloads only the app chunk. */
const VENDOR_GROUPS = [
  { name: "three", test: /node_modules[\\/]three[\\/]/ },
  { name: "r3f", test: /node_modules[\\/](@react-three|three-stdlib|camera-controls|maath)[\\/]/ },
  { name: "effect", test: /node_modules[\\/](effect|@effect)[\\/]/ },
  { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
  { name: "ui", test: /node_modules[\\/](@base-ui|@floating-ui|cmdk|lucide-react|sonner)[\\/]/ },
]

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: 5178, host: "127.0.0.1" },
  build: {
    target: "es2023",
    // three.js alone is ~750 kB minified and cannot split further; every other chunk is smaller.
    chunkSizeWarningLimit: 800,
    rolldownOptions: { output: { codeSplitting: { groups: VENDOR_GROUPS } } },
  },
})
