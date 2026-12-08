import { installVirtualClock } from "../../kit/clock"

// The README hero (link.html). ?theme=dark|light picks the look. ?record=1 installs the kit's
// virtual clock before anything loads, so scripts/export.mjs can step it frame by frame.
const params = new URLSearchParams(location.search)
if (params.has("record")) installVirtualClock({ fps: Number(params.get("fps") ?? 25), epoch: 0 })

const theme = params.get("theme") === "light" ? "light" : "dark"
document.documentElement.dataset.theme = theme

const [{ createRoot }, { LinkHero }] = await Promise.all([
  import("react-dom/client"),
  import("./LinkHero"),
])
const root = document.getElementById("root")
if (!root) throw new Error("link.html has no #root")
createRoot(root).render(<LinkHero theme={theme} />)
