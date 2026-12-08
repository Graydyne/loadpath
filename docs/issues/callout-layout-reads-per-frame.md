# Viewport callouts read layout every frame while the view moves

`CalloutProjector` (`apps/web/src/components/viewport/Callouts.tsx`) lays out the labels pinned to
the part (Max/Min, probes, singular spots, the agent's words). On every frame while the view moves
it calls `panelRects`, which runs `querySelectorAll` and `getBoundingClientRect` over the overlay
panels, and reads each label's `offsetWidth` and `offsetHeight`. Those reads come after the
previous frame wrote transforms, so each one can force a layout.

This is a measure-first issue:

1. Open a result, add about ten probes, and record an orbit in Chrome DevTools Performance. Look
   for "Forced reflow" warnings and long frames inside the R3F frame callback.
2. If forced layouts show up, cache the panel rectangles with a `ResizeObserver` and each label's
   size when it mounts or its text changes, and read the caches in the frame loop.

If the recording shows no forced layouts, close this with the numbers.
