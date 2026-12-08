# anim-002: Give Select, Combobox and ContextMenu the one popover motion

- **Status**: DONE (2026-12-07)
- **Commit**: 9958c2e
- **Severity**: MEDIUM
- **Category**: Cohesion and interruptibility
- **Estimated scope**: 4 files, one class string each (plus one CSS rule)

## Problem

The app has one motion for floating surfaces, `@utility popover-motion` in
`apps/web/src/styles.css:487-524`: a CSS **transition** on `opacity, scale, translate`,
170 ms `var(--ease-out)`, from scale 0.96 and 4 px towards the trigger, fade only under
reduced motion. Popover, Tooltip and DropdownMenu use it
(`components/ui/popover.tsx:34`, `components/ui/tooltip.tsx:40`, `components/ui/dropdown-menu.tsx:44`).

Three surfaces still carry shadcn's tw-animate **keyframes** instead:

```text
apps/web/src/components/ui/select.tsx:88
apps/web/src/components/ui/combobox.tsx:107
apps/web/src/components/ui/context-menu.tsx:47
  ... duration-100 ... data-[side=bottom]:slide-in-from-top-2 ... data-[side=top]:slide-in-from-bottom-2
  data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95
  data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95
```

So a right-click menu opens from scale 0.95 and 8 px away with the built-in `ease` curve
in 100 ms, while the dropdown beside it opens from 0.96 and 4 px with `--ease-out` in
170 ms. Keyframes also restart from zero when a menu is reopened mid-exit (right-click twice
quickly), where transitions retarget. Under reduced motion the global rule
(`styles.css:627-633`) cuts the keyframes to 1 ms, so these three lose their fade while the
others keep it.

## Target

Each of the three popups uses `popover-motion` and nothing from tw-animate:

- Remove from each class string: `duration-100`, every `data-[side=*]:slide-in-from-*`,
  `data-open:animate-in`, `data-open:fade-in-0`, `data-open:zoom-in-95`,
  `data-closed:animate-out`, `data-closed:fade-out-0`, `data-closed:zoom-out-95`.
- Add `popover-motion`. Keep `origin-(--transform-origin)`.
- Select with `alignItemWithTrigger` (`data-align-trigger="true"`) sits over its trigger, so
  it must not travel or scale; today it has `data-[align-trigger=true]:animate-none`. Replace
  that with a rule at the end of `@utility popover-motion` in `styles.css`:

  ```css
  &[data-align-trigger="true"]:is([data-starting-style], [data-ending-style]) {
    scale: 1;
    translate: none;
  }
  ```

  (fade only, 170 ms `var(--ease-out)`).

## Repo conventions to follow

- Exemplar: `components/ui/dropdown-menu.tsx:44` (`... origin-(--transform-origin) ... popover-motion`).
- Do not add a parallel easing or duration; `popover-motion` owns them.

## Steps

1. `select.tsx:88`: edit the class string as in Target; remove `data-[align-trigger=true]:animate-none`.
2. `combobox.tsx:107`: edit the class string as in Target.
3. `context-menu.tsx:47`: edit the class string as in Target. Check the submenu popup in the same
   file and give it `popover-motion` too if it carries the same keyframe classes.
4. `styles.css`: add the align-trigger rule inside `@utility popover-motion`.

## Boundaries

- Dialog (`dialog.tsx`) and the command palette keep their keyframes: modals are centred and
  the palette's open motion is a documented choice (`CommandPalette.tsx:50-51`).
- No markup or behaviour changes.

## Verification

- **Mechanical**: `pnpm --filter @loadpath/web test` (gallery design-rule tests in both themes), then `pnpm check`.
- **Feel check**: open a dropdown, a select, the face selection combobox and the tree's
  right-click menu one after another; they should feel identical. In DevTools Animations at
  10 %: each grows from its trigger corner, not the centre. Right-click twice fast: the menu
  never jumps back to scale 0.96 mid-fade. With reduced motion emulated: fade only, no travel.
- **Done when**: `grep -rn "animate-in" apps/web/src/components/ui` lists only `dialog.tsx`.

## Result (2026-12-07)

Done as planned. Select, Combobox and ContextMenu popups carry `popover-motion` and no tw-animate
classes; `@utility popover-motion` has the `data-align-trigger="true"` fade-only rule. Guard:
`apps/web/test/popover-motion.test.ts` (every class string anchored with
`origin-(--transform-origin)` in `components/ui` uses `popover-motion` and no `animate-in/out/none`);
it failed on exactly these three files before the change.
