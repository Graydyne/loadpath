// Keep other agents' edits from hot-reloading the page mid-measurement: Vite's HMR socket
// (subprotocol "vite-hmr") gets a stand-in that opens and then never delivers a message, so the page
// keeps the modules it booted with. It has to open: Vite's client waits for the connection before
// the app's modules run. Every other WebSocket (the app's own session) is untouched.
;(() => {
  const Real = window.WebSocket
  class Quiet extends EventTarget {
    constructor(url) {
      super()
      this.url = String(url)
      this.readyState = 0
      this.protocol = "vite-hmr"
      setTimeout(() => {
        this.readyState = 1
        this.dispatchEvent(new Event("open"))
      }, 0)
    }
    send() {}
    close() {}
  }
  window.WebSocket = new Proxy(Real, {
    construct(target, args) {
      const p = args[1]
      if (p === "vite-hmr" || (Array.isArray(p) && p.includes("vite-hmr")))
        return new Quiet(args[0])
      return Reflect.construct(target, args)
    },
  })
})()
