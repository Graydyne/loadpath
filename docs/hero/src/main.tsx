import { installVirtualClock } from "../kit/clock"

// ?theme=dark|light picks the look. ?record=1 installs the kit's virtual clock before anything
// loads, so scripts/export.mjs can step the scene frame by frame for the GIF and MP4.
const params = new URLSearchParams(location.search)
if (params.has("record")) installVirtualClock({ fps: Number(params.get("fps") ?? 25), epoch: 0 })

const theme = params.get("theme") === "light" ? "light" : "dark"
document.documentElement.dataset.theme = theme

const [{ createRoot }, { Hero }] = await Promise.all([import("react-dom/client"), import("./Hero")])
const root = document.getElementById("root")
if (!root) throw new Error("index.html has no #root")
createRoot(root).render(<Hero theme={theme} />)
