import "@fontsource-variable/inter/index.css"
import { createRoot } from "react-dom/client"
import { AGENT_PATH, ENGINEER_PATH, MARK_VIEWBOX } from "../../../packages/brand/src/index"
import stress from "./render/dark/stress.png"
import frame from "./render/frame.json"
import "./social.css"

// GitHub's social preview, 1280 × 640: the real von Mises plot of the hero's study, the
// Loadpath wordmark and one line. scripts/social.mjs films it to docs/images/social-preview.png.
function Social() {
  return (
    <main className="social">
      <div className="social__copy">
        <span className="social__wordmark">
          <svg width="40" height="40" viewBox={MARK_VIEWBOX} aria-hidden>
            <path d={ENGINEER_PATH} fill="currentColor" />
            <path d={AGENT_PATH} fill="var(--agent)" />
          </svg>
          Loadpath
        </span>
        <h1>Will it hold? Ask your agent.</h1>
      </div>
      <img
        className="social__part"
        src={stress}
        alt=""
        style={{ aspectRatio: `${frame.size.width} / ${frame.size.height}` }}
      />
    </main>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("social.html has no #root")
createRoot(root).render(<Social />)
