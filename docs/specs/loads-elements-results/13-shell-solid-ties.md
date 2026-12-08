# 13 · Shell-to-solid ties (SB-3)

Refines PARITY SB-3 (W5-shells). Effort **M**. Lane: elements, after 11. Overlaps with the
assemblies folder: its `contact.set {kind: "bonded"}` (assemblies 00) is the command and its
`solver-calculix/src/ties.ts` (assemblies 03, interface I7) is the writer. This spec owns only
what is particular to a shell edge meeting a solid face.

## 1. Goal and user story

- **Lena** models a sheet-metal guard (shells) welded to a thick cast base (solid). The guard's
  edge meets the base's top face. Loadpath ties them where they touch, transfers moment (a
  welded edge, not a hinge), and says so.
- **An agent** sees in `study.check` "The guard's bottom edge is joined to the base (welded:
  carries bending)." and can switch it to a hinge with
  `{"cmd": "item.update", "id": "contact-1", "patch": {"joint": "hinge"}}`.

## 2. Legacy vs Loadpath route

Legacy: the user creates a "shell-solid" contact or a bonded connection by picking shell edges
and solid faces, and chooses a formulation; many tools make the joint a hinge by default when the
shell's nodes merely touch the solid's, which silently halves the stiffness of a welded joint.

Loadpath: ties are **found** where a shell edge lies on (within t/2 of) a solid face, made
rigid in bending by default, and listed as setup items the person can see and change. A hinge is
one click and says what it means.

## 3. Contracts

No new command or item kind. A shell-to-solid tie is a bonded contact between a shell edge and
a solid face: `{"cmd": "contact.set", "kind": "bonded", "between": ["guard.edge.bottom",
"base.face.top"]}`. This spec adds one optional key to assemblies' `ContactBondedSchema`, agreed
with that folder's 00 so it lands in the same commit:

```ts
joint: Schema.optionalKey(Schema.Literals(["welded", "hinge"]).annotate({
  description: "Only where a shell edge meets a solid: welded (default) carries bending; hinge lets the edge turn.",
})),
```

`joint` on a pair with no shell edge is refused with `InvalidCommand` ("joint applies only where a
shell edge meets a solid"). Found ties come from assemblies 02's connection detection, which this
spec extends with the shell-edge-on-solid-face test (5).

## 4. Study file changes

v4 (10). Stored like any item.

## 5. Mesher

Shell and solid meshes are independent (no conformity needed). Detection, added to assemblies
02's connection finder: for each shell free edge, sample points; if all lie within t/2 of one
solid's faces, propose a bonded pair (welded).

## 6. Solver deck

Two routes; the first is preferred if section 9's benchmarks pass with it, the second is the fallback:

1. **ccx `*TIE` on the shell's edge surface.** ccx expands the shell to bricks (`gen3delem.f`),
   so the shell's edge becomes a 3D face with nodes across the thickness. A slave surface on the
   shell's edge face (element face label for the edge) tied to the solid face as master
   (`*TIE`, manual; reader `ties.f`; written by assemblies' `ties.ts` with the shell edge's
   element faces as the slave side) ties every node through the thickness, which transfers
   moment. Example:

   ```
   *SURFACE, NAME=TIE1_S, TYPE=ELEMENT
   SHE_EDGE, S3
   *SURFACE, NAME=TIE1_M, TYPE=ELEMENT
   SOL_TOP, S2
   *TIE, NAME=TIE1, POSITION TOLERANCE=1.0
   TIE1_S, TIE1_M
   ```

   Whether ccx 2.24 accepts an expanded shell's edge face as a `*TIE` slave must be proven on a
   one-element deck first: not settled from the reader alone.

2. **Loadpath-written coupling.** For each shell edge node: its translations equal the solid
   face's interpolated displacement at that point, and (welded) its rotation equals the solid face
   patch's mean rotation, written as homogeneous `*EQUATION` rows (00's `constraints`, so the
   rank check sees them). The face interpolation uses the solid face element's shape functions
   at the projected point. This is a second writer beside `ties.ts`, in this spec's own file.

A **hinge** writes only the translation rows (route 2) or ties only the mid-thickness nodes (no
moment), and the panel says "a hinge: the edge can turn".

## 7. Results, verdict and trust impact

- The tie line is a singularity source like a support edge: a stress peak in the solid along the
  line is hatched with the advice that a weld's real stress needs a weld model.
- Equilibrium: internal, so no change.

## 8. UI

Setup lists "Joined: guard edge to base (welded)". The panel has Joint (Welded · Hinge) with one
line explaining each. Glyph: a thick dashed line along the tied edge.

## 9. Verification

- **`t-joint-shell-solid`**: a shell plate standing on a solid block, cantilever load at the
  plate's top: root moment and plate stress against a full-solid model of the same geometry
  within 3 %; with a hinge, the plate's tip deflection is that of a pinned-base plate.
- **`cantilever-half-shell-half-solid`**: a bar modelled half as solid, half as shell, tip load:
  tip deflection = PL³/(3EI) ±2 %.

## 10. Tests

- `solver-calculix/test/parts/shell-solid-tie.test.ts`: route 1 deck probe; route 2 equations
  give a rigid-body motion with no strain.
- Finder: a gap of 2t finds nothing; t/3 finds the tie.

## 11. Files touched and owned

`solver-calculix/src/shell-solid-tie.ts` (route 2 only, and the expanded-edge-face mapping route 1
passes to `ties.ts`); the `joint` key in assemblies' `commands/contact.ts` (one key, in that
folder's 00 commit); the shell-edge test in assemblies 02's finder, sequenced after assemblies 02.

## 12. Dependencies and effort

After 11, and after assemblies 01 (bodies: a shell and a solid in one study are two bodies),
02 (detection) and 03 (`ties.ts`). **M**.

## 13. Open questions

1. Default joint where a shell edge meets a solid: welded (proposed: it is what a welded or
   moulded joint does) or hinge (what some tools do when nodes merely touch)?
