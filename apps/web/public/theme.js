// Apply the saved theme before the app renders, so there is no flash. A file, not an inline
// script, so the desktop app's CSP (script-src 'self') allows it.
try {
  const t = localStorage.getItem("loadpath.theme")
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t
} catch {}
