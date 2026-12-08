# 03 · Centrifugal load (LD-5)

Refines PARITY LD-5 (W4-loads). Effort **S**. Lane: loads (independent of 02 after 00).

## 1. Goal and user story

- **Dev** checks a 3D-printed fan hub that spins at 12,000 rpm. He picks Centrifugal, the panel
  offers the hub's bore as the axis, he types "12000 rpm", runs, and sees the hoop stress at the
  bore.
- **An agent** sends `{"cmd": "load.add", "kind": "centrifugal", "value": "12000 rpm"}`. With no
  `axis`, Loadpath takes the part's rotation axis when it has one obvious axis (see 2) and says
  which in the reply; when it has none, the command fails with `NoAxis`, whose fix names the
  candidates.

## 2. Legacy vs Loadpath route

Legacy: pick an axis entity (cylindrical face, edge or reference axis), type an angular velocity
in rad/s (rpm is often a separate unit setting), optionally an angular acceleration; nothing warns
when the rim speed is supersonic because rpm and rad/s were mixed.

Loadpath:

- **Axis from the part.** Default axis: the axis shared by the part's largest coaxial set of
  cylindrical faces (a hub's bore and boss), found from `GeometryIndex` faces (`axis` on cylinder
  and cone `FaceInfo`). When two candidate axes are within 20 % of each other by area, it asks:
  the error lists them by place ("the bore", "the bolt holes' circle"). `axis` takes
  `DirectionSchema`, so `{"along": "hole1"}` works; the line passes through the referenced axis,
  or through the part's centre of mass for a fixed axis.
- **Units say what people mean.** Angular velocity accepts rpm and rad/s (`angularVelocity`,
  already in `units.ts`).
- **A plausibility check, not a setting.** `SpeedOverspeed` warns when the rim speed ω·r_max
  exceeds 1 km/s or when the centrifugal stress estimate ρω²r²_max exceeds the yield strength by
  10×: almost always rpm typed as rad/s.

Angular acceleration is not offered: `*DLOAD CENTRIF` has no tangential term (`dloads.f`), and an
Euler load (ρ α × r) would be a second body-force kind. Open question 1.

## 3. Contracts

`contracts/src/commands/loads/centrifugal.ts`:

```ts
export const CentrifugalLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("centrifugal"),
  value: quantitySchema("angularVelocity", "positive"), // "12000 rpm", "1256 rad/s"
  axis: Schema.optionalKey(
    DirectionSchema.annotate({
      description:
        'Spin axis. Default: the part\'s own axis of rotation (its largest coaxial bores and bosses). {"along": "hole1"} or "+Z".',
    }),
  ),
  name: OptionalName,
})
```

No target: it acts on the whole part, as gravity does. Problems: `SpeedOverspeed` (warning),
`NoAxis` (declared in 00, shared with torque) for "no single axis".

## 4. Study file changes

Additive.

## 5. Mesher

None.

## 6. Solver deck

`*DLOAD` with `CENTRIF` on the solid element set (manual: `*DLOAD`, "centrifugal loading";
reader `dloads.f` line 273: magnitude ω², then a point on the axis, then the axis direction).
Units: ω² in rad²/s² with density in t/mm³ and lengths in mm gives N/mm³, consistent with the
internal system.

```
*STEP
*STATIC, SOLVER=PASTIX
*DLOAD
EALL, CENTRIF, 1.57913670417e+06, 0., 0., 0., 0., 0., 1.
```

(12,000 rpm = 1,256.64 rad/s; ω² = 1.579e6.) For equilibrium bookkeeping the part also computes
ccx's equivalent consistent nodal forces, ∫ Nᵢ ρ ω² r⊥ dV, with the same 4-point rule ccx uses for
C3D10 so they equal ccx's load vector (the gravity path in `loads.ts`, `bodyForceLoads`, does the
same for a constant body force; here the integrand varies linearly in r⊥, so the 4-point rule is
exact for the linear part and is what ccx integrates). With shells or beams present (specs 11 to 14)
the set is `EALL` covering all structural elements; remote masses (05) add m ω² r as `*CLOAD` on
their reference node.

## 7. Results, verdict and trust impact

A free-spinning disc with only a bore pinned is balanced: applied total ≈ 0, so equilibrium is
judged on Σ|F| as it is for torque. Spin-softening and gyroscopic terms are not modelled (linear
static, small displacements); the intent line says "spinning at 12,000 rpm (stress from spin
only; no spin softening)". This note goes in `verdict.notes` only when ω²/ω₁² could matter, which
we cannot know without a frequency study, so it is always shown for centrifugal loads (one short
sentence).

## 8. UI

LoadPanel: Speed (quantity field, rpm by default in the field's placeholder), Axis (Auto · Along
a hole or edge · Axis); the found axis said under the field. Glyph: a curved arrow around the
axis line drawn through the part, magenta, `glyphs/centrifugal.ts`.

## 9. Verification

Plane stress thin discs, Timoshenko and Goodier, _Theory of Elasticity_, 3rd ed., §32 (rotating
disks of uniform thickness). Steel, ρ = 7.85e-9 t/mm³, ν = 0.3, 10,000 rpm.

- **`rotating-disc-solid`**: R = 100 mm, t = 2 mm, held only against rigid motion (centre pin on a
  tiny bore is not allowed; use three-point symmetry supports: a quarter disc with two `symmetry`
  fixtures (08) and an axial sliding support on one face). σr = σθ = (3 + ν)/8 · ρω²R² at the
  centre: 46.4 MPa; ±5 %.
- **`rotating-disc-annular`**: a = 20, b = 100 mm. σθ at the bore = (3 + ν)/4 · ρω² (b² +
  (1 − ν)/(3 + ν) a²); ±5 %. Radial displacement at the bore against the closed form, ±2 %.
- Equilibrium ≤ 0.1 % (with symmetry, the reactions balance the spin's resultant on the quarter).

## 10. Tests

- `study/test/kinds/centrifugal.test.ts`: default axis on a hub; ambiguity names both axes;
  `SpeedOverspeed` for a 1 m disc at "12000 rad/s" (rpm typed as rad/s).
- `solver-calculix/test/parts/centrifugal.test.ts`: equivalent nodal forces equal ccx's
  (`RF` sum on a fully held one-element mesh) to 1e-9 relative.
- Server: the two cases through `study.run`.

## 11. Files touched and owned

Per-kind files for `centrifugal` in every layer (00 §3.7), `benchmarks/cases/rotating-disc-*`.

## 12. Dependencies and effort

After 00; the solid-disc case needs 08 (symmetry) or uses `sliding` until 08 lands. **S**.

## 13. Open questions

1. Angular acceleration (Euler load): add as a second body-force card the part computes itself
   (consistent nodal forces ρ α × r as `*CLOAD`)? Cheap (**S**), but few users ask for it.
