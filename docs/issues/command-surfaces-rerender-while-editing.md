# Command bar and menus re-render on every keystroke in an open editor

`useCommandContext` (`apps/web/src/components/shell/command-context.ts`) subscribes to the UI
store through `commandUi`, which leaves out hover and the camera requests but keeps everything
else, including the open editor's draft (`mode.draft`). So the command bar, title bar menu, view
toolbar, viewport menus and command palette all re-render on each keystroke while an item editor
is open.

This is a measure-first issue:

1. In React DevTools, turn on "Highlight updates when components render", open a load's editor and
   type in a field. Record how much of the chrome re-renders and how long each keystroke's commit
   takes (Profiler).
2. If it is noticeable, narrow what command surfaces watch to the fields a command's disabled
   reason and active state actually read, and add a test like
   `apps/web/test/command-ui.test.ts` that fails when a command starts reading a field the
   selector drops.

If the measurement shows no cost worth fixing, close this with the numbers.
