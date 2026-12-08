import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { playwright } from "@vitest/browser-playwright"
import { fileURLToPath } from "node:url"
import { defineProject } from "vitest/config"

/*
 * Interaction tests in a real browser (docs/exemplars/excalidraw-penpot-ui.md §5): the chrome
 * mounted on the mock session and driven as a person drives it (test/ui/driver.ts). Chrome comes
 * from the machine (Playwright's "chrome" channel), as the states gallery's does, so nothing is
 * downloaded.
 */
export default defineProject({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Its own Vite cache, so optimising the browser's dependencies never touches what the node
  // projects (and other runs in parallel) read.
  cacheDir: "node_modules/.vite-browser",
  // Every dependency the chrome imports, optimised up front: one found mid-run reloads the page
  // and fails the file.
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "vitest-browser-react",
      "@base-ui/react/avatar",
      "@base-ui/react/button",
      "@base-ui/react/collapsible",
      "@base-ui/react/context-menu",
      "@base-ui/react/dialog",
      "@base-ui/react/input",
      "@base-ui/react/menu",
      "@base-ui/react/merge-props",
      "@base-ui/react/popover",
      "@base-ui/react/scroll-area",
      "@base-ui/react/separator",
      "@base-ui/react/toggle",
      "@base-ui/react/toggle-group",
      "@base-ui/react/tooltip",
      "@base-ui/react/use-render",
      "cmdk",
      "effect",
      "loading-dev",
      "lucide-react",
      "sonner",
      "three",
      "three/examples/jsm/utils/BufferGeometryUtils.js",
      "zustand",
      "zustand/middleware",
      "zustand/react/shallow",
    ],
  },
  test: {
    name: "web-browser",
    include: ["test/ui/**/*.test.tsx"],
    setupFiles: ["test/ui/setup.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({ launchOptions: { channel: "chrome" } }),
      instances: [{ browser: "chromium", viewport: { width: 1280, height: 800 } }],
      screenshotFailures: false,
    },
  },
})
