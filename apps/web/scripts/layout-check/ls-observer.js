// Layout-shift and control-stability recorder, injected with `agent-browser --init-script`.
// Started from the layout audit's recorder; run.ts drives it through `agent-browser eval`:
//   layoutCheck.begin(name, own)  open a window: CLS entries, region boxes and the own controls'
//                                 boxes, sampled every animation frame and every 50 ms
//   layoutCheck.end()             close the window, return JSON (see summarize below)
//   layoutCheck.point(locator)    centre of the first visible match, scrolled into view and
//                                 hit-tested, for a real mouse click: {x, y} or {error}
//   layoutCheck.select(locator)   focus the match and select its text, before typing over it
//   layoutCheck.count(locator)    visible matches
// Locators arrive in wire form (locator.ts `toWire`): {role, name?, within?}, {text, within?} or
// {css, within?}; a name or text is {s} (exact, whitespace collapsed) or {re, flags}.
// A block, not a function: its consts stay out of the page's globals (so the helpers live inside
// it), and a second injection is a no-op.
/* oxlint-disable unicorn/consistent-function-scoping */
if (!window.layoutCheck) {
  const REGIONS = {
    titleBar: "#root > div > header, body header[data-drag-region]",
    studyTree: 'section[aria-label="Study tree"]',
    commandBar: 'nav[aria-label="Commands"]',
    viewport: "canvas[data-engine]",
    rightDock: 'aside[data-side="right"]',
    legend: '[aria-label$=" legend"][data-side="left"]',
    viewToolbar: '[role="group"][aria-label="View"]',
    activity: 'button[aria-label="Activity"]',
  }
  const TRACKED =
    'header, nav, aside, section, main, h1, h2, h3, button, [role="treeitem"], [role="tab"], [role="progressbar"], table, canvas, [aria-label], [data-slot="kbd"], p'

  const entries = []
  let current = null
  const describe = (n) => {
    if (!n || n.nodeType !== 1) return n ? n.nodeName : "nothing"
    const label = n.getAttribute("aria-label")
    const cls = (n.className && (n.className.baseVal ?? n.className)) || ""
    const text = (n.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40)
    return `${n.tagName.toLowerCase()}${label ? `[aria-label="${label}"]` : ""}${cls ? "." + String(cls).split(" ").slice(0, 3).join(".") : ""}${text ? ` "${text}"` : ""}`
  }
  const r4 = (r) =>
    r && [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        entries.push({
          t: Math.round(e.startTime),
          value: +e.value.toFixed(5),
          hadRecentInput: e.hadRecentInput,
          sources: (e.sources || []).map((s) => ({
            node: describe(s.node),
            from: r4(s.previousRect),
            to: r4(s.currentRect),
          })),
        })
      }
    }).observe({ type: "layout-shift", buffered: true })
  } catch (err) {
    entries.push({ error: String(err) })
  }

  // ---------- locators: role + accessible name, a little simplified ----------
  const IMPLICIT = {
    button: 'button, input[type="button"], input[type="submit"]',
    radio: 'input[type="radio"]',
    textbox:
      'input:not([type]), input[type="text"], input[type="search"], input[type="number"], textarea',
    option: "option",
    listitem: "li",
    navigation: "nav",
    region: "section[aria-label], section[aria-labelledby]",
    complementary: "aside",
    dialog: "dialog",
    group: "fieldset",
    status: "output",
    heading: "h1, h2, h3, h4, h5, h6",
    link: "a[href]",
  }
  // listitem is not named from content in ARIA; here it is, so a setup row can be found by its title.
  const NAME_FROM_CONTENT = new Set([
    "button",
    "tab",
    "radio",
    "option",
    "menuitem",
    "menuitemradio",
    "menuitemcheckbox",
    "treeitem",
    "listitem",
    "heading",
    "link",
  ])
  const norm = (s) => (s || "").replace(/\s+/g, " ").trim()
  const visibleText = (el) => {
    let out = ""
    for (const n of el.childNodes) {
      if (n.nodeType === 3) out += n.textContent
      else if (n.nodeType === 1 && n.getAttribute("aria-hidden") !== "true")
        // A labelled descendant (an icon button inside a tree row) contributes its label.
        out += " " + (norm(n.getAttribute("aria-label")) || visibleText(n))
    }
    return out
  }
  const accName = (el, role) => {
    const by = el.getAttribute("aria-labelledby")
    if (by) {
      const t = norm(
        by
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" "),
      )
      if (t) return t
    }
    const label = norm(el.getAttribute("aria-label"))
    if (label) return label
    if (el.labels && el.labels.length)
      return norm([...el.labels].map((l) => l.textContent).join(" "))
    if (NAME_FROM_CONTENT.has(role)) return norm(visibleText(el))
    return norm(el.getAttribute("title"))
  }
  const matchText = (want, s) =>
    !want ? true : "re" in want ? new RegExp(want.re, want.flags).test(s) : s === want.s
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 1 || r.height <= 1) return false
    if (el.closest('[aria-hidden="true"], [inert]')) return false
    return getComputedStyle(el).visibility !== "hidden"
  }
  const candidates = (loc, root) => {
    if ("css" in loc) return [...root.querySelectorAll(loc.css)]
    if ("text" in loc) {
      const hits = [...root.querySelectorAll("*")].filter((e) =>
        matchText(loc.text, norm(e.textContent)),
      )
      return hits.filter((e) => !hits.some((o) => o !== e && e.contains(o))) // innermost only
    }
    // As in ARIA, menuitemradio and menuitemcheckbox are menuitems.
    const roles =
      loc.role === "menuitem" ? ["menuitem", "menuitemradio", "menuitemcheckbox"] : [loc.role]
    const explicit = [...root.querySelectorAll(roles.map((r) => `[role="${r}"]`).join(", "))]
    const implicit = IMPLICIT[loc.role]
      ? [...root.querySelectorAll(IMPLICIT[loc.role])].filter((e) => !e.hasAttribute("role"))
      : []
    return [...explicit, ...implicit].filter((e) => matchText(loc.name, accName(e, loc.role)))
  }
  const find = (loc) => {
    const roots = loc.within ? find(loc.within) : [document]
    const out = []
    for (const root of roots)
      for (const e of candidates(loc, root)) if (!out.includes(e) && visible(e)) out.push(e)
    return out
  }

  // ---------- own controls ----------
  // A sample is skipped while the control or an ancestor runs a transform animation (panel entrance,
  // press scale): those end where they started or where the layout puts the control, and the settled
  // positions are what is compared.
  const MOTION = /^(transform|translate|scale|rotate|all)$/
  const animatesMotion = (a) => {
    if (a.effect?.pseudoElement) return false
    if (a.transitionProperty) return MOTION.test(a.transitionProperty)
    return (a.effect?.getKeyframes?.() ?? []).some(
      (k) => "transform" in k || "translate" in k || "scale" in k || "rotate" in k,
    )
  }
  const inMotion = (el) =>
    document
      .getAnimations()
      .some(
        (a) => a.playState === "running" && a.effect?.target?.contains?.(el) && animatesMotion(a),
      )
  const round1 = (v) => Math.round(v * 10) / 10
  const sampleOwn = (c, now) => {
    for (const o of c.own) {
      const els = find(o.loc)
      o.maxMatches = Math.max(o.maxMatches, els.length)
      const el = els[0]
      if (!el) continue
      if (inMotion(el)) {
        o.skipped++
        continue
      }
      const r = el.getBoundingClientRect()
      const box = [r.left, r.top, r.right, r.bottom].map(round1)
      if (!o.first) {
        o.first = box
        o.firstAt = now
        continue
      }
      const d = Math.max(...box.map((v, i) => Math.abs(v - o.first[i])))
      if (d > o.move) {
        o.move = round1(d)
        o.worst = box
        o.worstAt = now
      }
    }
  }

  const rectOf = (sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return null
    return [r.x, r.y, r.width, r.height].map(round1)
  }
  const regions = () => Object.fromEntries(Object.entries(REGIONS).map(([k, s]) => [k, rectOf(s)]))

  const snapshotElements = () => {
    const out = new Map()
    const seen = new Map()
    for (const el of document.querySelectorAll(TRACKED)) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      if (
        el.closest(
          '[data-slot$="-content"], [role="menu"], [role="dialog"], [role="listbox"], [data-sonner-toaster]',
        )
      )
        continue // overlays: appearing is expected
      const base = describe(el).slice(0, 110)
      const n = (seen.get(base) || 0) + 1
      seen.set(base, n)
      out.set(`${base}#${n}`, [r.x, r.y, r.width, r.height])
    }
    return out
  }

  const sample = (via) => {
    const c = current
    if (!c) return
    const now = Math.round(performance.now() - c.start)
    for (const [k, v] of Object.entries(regions())) {
      if (JSON.stringify(c.lastRegion[k]) !== JSON.stringify(v)) {
        c.timeline.push({ t: now, region: k, rect: v, via })
        c.lastRegion[k] = v
      }
    }
    sampleOwn(c, now)
  }
  const loop = () => {
    if (!current) return
    sample("frame")
    current.frames++
    requestAnimationFrame(loop)
  }

  const newOwn = (loc) => ({
    loc,
    first: null,
    firstAt: null,
    move: 0,
    worst: null,
    worstAt: null,
    maxMatches: 0,
    skipped: 0,
  })

  const begin = (name, own) => {
    if (current) clearInterval(current.timer)
    const before = regions()
    current = {
      name,
      start: performance.now(),
      before,
      elements: snapshotElements(),
      timeline: [],
      lastRegion: { ...before },
      frames: 0,
      own: (own || []).map(newOwn),
    }
    sampleOwn(current, 0)
    // rAF is throttled in background tabs; the interval keeps sampling.
    current.timer = setInterval(() => sample("interval"), 50)
    requestAnimationFrame(loop)
    return "begin " + name
  }

  const summarize = (c, end) => {
    const win = entries.filter((e) => e.t >= c.start - 1 && e.t <= end + 1)
    const cls = win.reduce((s, e) => s + (e.value || 0), 0)
    const clsNoInput = win.filter((e) => !e.hadRecentInput).reduce((s, e) => s + (e.value || 0), 0)
    const after = regions()
    const drift = {}
    for (const k of Object.keys(REGIONS)) {
      const b = c.before[k]
      const a = after[k]
      const states = c.timeline.filter((x) => x.region === k)
      if (JSON.stringify(b) !== JSON.stringify(a) || states.length > 0)
        drift[k] = { before: b, after: a, changes: states.length }
    }
    const moved = []
    const elsAfter = snapshotElements()
    for (const [key, b] of c.elements) {
      const a = elsAfter.get(key)
      if (!a) continue
      const d = a.map((v, i) => Math.round(v - b[i]))
      if (d.some((v) => Math.abs(v) >= 1))
        moved.push({ el: key, dx: d[0], dy: d[1], dw: d[2], dh: d[3] })
    }
    return {
      action: c.name,
      durationMs: Math.round(end - c.start),
      frames: c.frames,
      cls: +cls.toFixed(5),
      clsWithoutRecentInput: +clsNoInput.toFixed(5),
      own: c.own.map((o) => ({
        seen: o.first !== null,
        movePx: o.move,
        first: o.first,
        worst: o.worst,
        worstAtMs: o.worstAt,
        maxMatches: o.maxMatches,
        skippedSamples: o.skipped,
      })),
      shifts: win,
      regionDrift: drift,
      moved: moved.slice(0, 40),
      movedCount: moved.length,
    }
  }

  const end = () => {
    if (!current) return JSON.stringify({ error: "no window open" })
    const c = current
    sample("end")
    clearInterval(c.timer)
    current = null
    return JSON.stringify(summarize(c, performance.now()))
  }

  const inView = (r) =>
    r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth
  const reaches = (el, x, y) => {
    const hit = document.elementFromPoint(x, y)
    return hit && (el.contains(hit) || hit.contains(el) || hit.closest("label")?.contains(el))
      ? null
      : `covered by ${describe(hit)}`
  }
  const centre = (el) => {
    const r = el.getBoundingClientRect()
    return { r, x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  const point = (loc) => {
    const els = find(loc)
    const el = els[0]
    if (!el) return JSON.stringify({ error: "missing" })
    let c = centre(el)
    // Outside the window, or clipped by a scroll container (a long option list): scroll it in.
    if (!inView(c.r) || reaches(el, c.x, c.y)) {
      el.scrollIntoView({ block: "nearest", inline: "nearest" })
      c = centre(el)
      // The scroll is the script's, not the app's: measure the own controls from here.
      if (current) {
        current.own = current.own.map((o) => newOwn(o.loc))
        sampleOwn(current, Math.round(performance.now() - current.start))
      }
    }
    const covered = reaches(el, c.x, c.y)
    if (covered) return JSON.stringify({ error: covered })
    return JSON.stringify({ x: Math.round(c.x), y: Math.round(c.y), matches: els.length })
  }
  const select = (loc) => {
    const el = find(loc)[0]
    if (!el) return "missing"
    el.focus()
    el.select?.()
    return "ok"
  }
  const count = (loc) => find(loc).length
  const canvasPoint = (fx, fy) => {
    const r = document.querySelector(REGIONS.viewport)?.getBoundingClientRect()
    if (!r) return JSON.stringify({ error: "missing" })
    return JSON.stringify({
      x: Math.round(r.left + fx * r.width),
      y: Math.round(r.top + fy * r.height),
    })
  }

  window.layoutCheck = { begin, end, point, select, count, canvasPoint, regions, entries }
}
