import { Result, Schema } from "effect"

/*
 * Closed-form reference solutions. Units are Loadpath's internal system: mm, N, MPa, tonne/mm³,
 * mm/s². A case names a formula and gives its arguments; the reference value is computed here, so
 * the number in the report always follows from the cited formula and the stated inputs.
 */

export interface Reference {
  readonly formula: string
  /** The formula in words and symbols, as printed in the report. */
  readonly text: string
  readonly source: string
  readonly args: Readonly<Record<string, number>>
  readonly value: number
  /** Read from a design chart or its curve fit, not an exact solution: a looser tolerance. */
  readonly chart?: true
}

interface FormulaSpec<A> {
  readonly text: string
  readonly source: string
  readonly chart?: true
  readonly args: Schema.ConstraintDecoder<A>
  readonly value: (args: A) => number
}

interface Formula {
  readonly text: string
  readonly source: string
  /** Decode the arguments and compute the reference value. */
  readonly evaluate: (name: string, args: unknown) => Result.Result<Reference, string>
}

const define = <A extends Readonly<Record<string, number>>>(spec: FormulaSpec<A>): Formula => ({
  text: spec.text,
  source: spec.source,
  evaluate: (name, raw) =>
    Result.mapError(
      Result.map(
        Schema.decodeUnknownResult(spec.args)(raw, { onExcessProperty: "error" }),
        (args) => ({
          formula: name,
          text: spec.text,
          source: spec.source,
          args,
          value: spec.value(args),
          ...(spec.chart === true ? { chart: true as const } : {}),
        }),
      ),
      (error) => `arguments for ${name}: ${error.message}`,
    ),
})

const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const Poisson = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 0.5, exclusiveMaximum: true }),
)
const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

const shearModulus = (E: number, nu: number) => E / (2 * (1 + nu))
/** Cowper (1966) shear coefficient of a rectangular section. */
const cowperRectangle = (nu: number) => (10 * (1 + nu)) / (12 + 11 * nu)
const rectI = (b: number, h: number) => (b * h ** 3) / 12

const TIMOSHENKO_GERE =
  "Timoshenko & Gere, Mechanics of Materials (beam deflection tables); shear term with Cowper's coefficient κ = 10(1+ν)/(12+11ν), J. Appl. Mech. 33 (1966) 335"

const Beam = Schema.Struct({ L: Positive, b: Positive, h: Positive, E: Positive, nu: Poisson })

/** Navier double series for a simply supported square plate under uniform load (odd m, n). */
const navierSquare = (term: (m: number, n: number) => number): number => {
  let sum = 0
  for (let m = 1; m < 400; m += 2) {
    for (let n = 1; n < 400; n += 2) {
      const sign = ((m + n) / 2 - 1) % 2 === 0 ? 1 : -1
      sum += sign * term(m, n)
    }
  }
  return sum
}

const SHIGLEY_SN =
  "S-N line from f·Su at 10³ cycles to the endurance limit Se at 10⁶, Budynas & Nisbett, Shigley's Mechanical Engineering Design, 10th ed., §6-8, eqs. 6-13 to 6-16"

/** Shigley's S-N line through (10³, f Su) and (10⁶, Se): σ = a N^b. */
const shigleyLine = (su: number, se: number, f: number) => ({
  a: (f * su) ** 2 / se,
  b: -Math.log10((f * su) / se) / 3,
})
const shigleyLife = (sa: number, su: number, se: number, f: number) => {
  const { a, b } = shigleyLine(su, se, f)
  return (sa / a) ** (1 / b)
}

const MINER = `Palmgren–Miner rule, ${SHIGLEY_SN}, and §6-16`

/** Three blocks of fully reversed amplitude sᵢ, each a share pᵢ of the cycles. */
const Spectrum = Schema.Struct({
  su: Positive,
  se: Positive,
  f: Positive,
  s1: Positive,
  p1: Positive,
  s2: Positive,
  p2: Positive,
  s3: Positive,
  p3: Positive,
})

/** Σ pᵢ / Nᵢ: the damage of one cycle of the mix; a block at or below Se does none. */
const spectrumShare = (s: typeof Spectrum.Type): number => {
  const share = (sa: number, p: number) => (sa <= s.se ? 0 : p / shigleyLife(sa, s.su, s.se, s.f))
  return share(s.s1, s.p1) + share(s.s2, s.p2) + share(s.s3, s.p3)
}

const JOHNSON_SPHERE =
  "Hertz, sphere on a half-space: K. L. Johnson, Contact Mechanics, Cambridge University Press (1985), ch. 4 §4.2 (doi:10.1017/CBO9781139171731); 1/E* = (1 − ν₁²)/E₁ + (1 − ν₂²)/E₂"
const JOHNSON_CYLINDER =
  "Hertz, cylinder on a half-space in plane strain: K. L. Johnson, Contact Mechanics, Cambridge University Press (1985), ch. 4 §4.3 (doi:10.1017/CBO9781139171731)"

/** E* of two bodies of one material. */
const contactModulus = (E: number, nu: number) => E / (2 * (1 - nu ** 2))
const Hertz = Schema.Struct({ F: Positive, R: Positive, E: Positive, nu: Poisson })
/** The share of the full contact a symmetric model holds (¼ for a quarter model). */
const Share = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1, exclusiveMinimum: true }),
)
const sphereRadius = (F: number, R: number, E: number, nu: number) =>
  Math.cbrt((3 * F * R) / (4 * contactModulus(E, nu)))
/** Half-width of a line contact under P per unit length. */
const cylinderHalfWidth = (P: number, R: number, E: number, nu: number) =>
  Math.sqrt((4 * P * R) / (Math.PI * contactModulus(E, nu)))

// ---------------------------------------------------------------------------------------------
// Nonlinear static (PRD H10): plasticity and large deflection.

const LUBLINER =
  "Uniaxial elastic-plastic bar on a bilinear (linear-hardening) curve, ε = σ/E + (σ − σy)/H, plastic flow without change of volume: J. Lubliner, Plasticity Theory (Macmillan 1990; revised Dover 2008), §1.2 and §3.3"
const NEAL =
  "Fully plastic moment of a rectangle Mp = σy b h²/4 (plastic section modulus Z = b h²/4), the cantilever's collapse load Mp/L: B. G. Neal, The Plastic Methods of Structural Analysis, 3rd ed. (Chapman & Hall 1977), ch. 1"
const HILL_CYLINDER =
  "Thick cylinder in plane strain, von Mises, fully plastic: p = (2/√3) σy ln(b/a). R. Hill, The Mathematical Theory of Plasticity (Oxford 1950), ch. V §2; W. Prager and P. G. Hodge, Theory of Perfectly Plastic Solids (Wiley 1951)"
const BISSHOPP_DRUCKER =
  "Elastica of a cantilever under a vertical dead tip load, α = P L²/(E I): K. E. Bisshopp and D. C. Drucker, Large deflection of cantilever beams, Quart. Appl. Math. 3 (1945) 272–275, doi:10.1090/qam/13360; tabulated by K. Mattiasson, Int. J. Numer. Meth. Engng 17 (1981) 145–153, doi:10.1002/nme.1620170113. Solved here by shooting on θ'' = −α cos θ (θ(0) = 0, θ'(1) = 0); α = 1 gives w/L = 0.30172, u/L = 0.05643, as tabulated"

const RAMBERG_OSGOOD =
  "Ramberg–Osgood relation e = f/E + 0.002 (f/TYS)^n for a bar under a dead load, f = F/A on the original section: W. Ramberg and W. R. Osgood, Description of stress-strain curves by three parameters, NACA TN 902 (1943); in this form MIL-HDBK-5J (2003) eq. 1.3.9. Log plastic strain ln(1 + e) − σ/E with σ = f (1 + e) at constant volume"

const RambergOsgoodBar = Schema.Struct({
  F: Positive,
  A: Positive,
  E: Positive,
  tys: Positive,
  n: Positive,
})
/** The engineering strain of a bar at f = F/A on a Ramberg–Osgood curve. */
const rambergOsgoodStrain = ({ F, A, E, tys, n }: typeof RambergOsgoodBar.Type): number =>
  F / A / E + 0.002 * (F / A / tys) ** n

const BilinearBar = Schema.Struct({
  F: Positive,
  A: Positive,
  E: Positive,
  sy: Positive,
  H: Positive,
})
/** The plastic strain of a bar at σ = F/A on a bilinear curve of slope H past yield. */
const bilinearStrain = ({ F, A, sy, H }: typeof BilinearBar.Type): number =>
  Math.max(0, F / A - sy) / H

/**
 * The cantilever's tip under a vertical dead load, by the elastica: the horizontal shortening u
 * and the vertical deflection w, as shares of the length. Shooting on the root curvature k0:
 * θ'' = −α cos θ from θ(0) = 0, θ'(0) = k0 until θ'(1) = 0 (no moment at the free tip), fourth
 * order Runge–Kutta, bisected to round-off.
 */
/** θ' , θ'' = −α cos θ, x' = cos θ, y' = sin θ for the state (θ, θ', x, y). */
const slope = (alpha: number, s: readonly number[]): number[] => [
  s[1] ?? 0,
  -alpha * Math.cos(s[0] ?? 0),
  Math.cos(s[0] ?? 0),
  Math.sin(s[0] ?? 0),
]
const add = (a: readonly number[], b: readonly number[], k: number): number[] =>
  a.map((v, i) => v + k * (b[i] ?? 0))

const elasticaTip = (alpha: number): { readonly u: number; readonly w: number } => {
  const f = (s: readonly number[]) => slope(alpha, s)
  const run = (k0: number, steps: number) => {
    const h = 1 / steps
    let st = [0, k0, 0, 0] // θ, θ', x, y
    for (let i = 0; i < steps; i++) {
      const k1 = f(st)
      const k2 = f(add(st, k1, h / 2))
      const k3 = f(add(st, k2, h / 2))
      const k4 = f(add(st, k3, h))
      st = st.map(
        (v, j) => v + (h / 6) * ((k1[j] ?? 0) + 2 * (k2[j] ?? 0) + 2 * (k3[j] ?? 0) + (k4[j] ?? 0)),
      )
    }
    return st
  }
  // The root curvature lies in (0, α]: the tip moment is zero, the root's at most P L.
  let lo = 0
  let hi = alpha
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if ((run(mid, 2000)[1] ?? 0) > 0) hi = mid
    else lo = mid
  }
  const end = run((lo + hi) / 2, 8000)
  return { u: 1 - (end[2] ?? 0), w: end[3] ?? 0 }
}

const Elastica = Schema.Struct({
  P: Positive,
  L: Positive,
  E: Positive,
  b: Positive,
  h: Positive,
})
const alphaOf = ({ P, L, E, b, h }: typeof Elastica.Type) => (P * L ** 2) / (E * rectI(b, h))
const INCROPERA =
  "F. P. Incropera, D. P. DeWitt, T. L. Bergman and A. S. Lavine, Fundamentals of Heat and Mass Transfer, 7th ed., Wiley (2011)"
const INCROPERA_WALL = `${INCROPERA}, §3.1 (the plane wall, constant k, no generation)`
const INCROPERA_CYLINDER = `${INCROPERA}, §3.3.1 (the cylinder: conduction through a cylindrical wall)`
const INCROPERA_FIN = `${INCROPERA}, §3.6.2 and Table 3.4, case A (fin of uniform cross section with a convective tip)`
const INCROPERA_LUMPED = `${INCROPERA}, §5.1 to §5.2 (the lumped capacitance method, valid for Bi < 0.1)`
const INCROPERA_SEMI_INFINITE = `${INCROPERA}, §5.7 (the semi-infinite solid, case 1: constant surface temperature)`
const TIMOSHENKO_GOODIER_THERMAL =
  "S. P. Timoshenko and J. N. Goodier, Theory of Elasticity, 3rd ed., McGraw-Hill (1970), ch. 13 (thermal stress): a bar whose ends cannot move"
const TIMOSHENKO_GOODIER_CYLINDER =
  "S. P. Timoshenko and J. N. Goodier, Theory of Elasticity, 3rd ed., McGraw-Hill (1970), ch. 13, the long circular cylinder (§151; section number not checked against the book): hollow cylinder, logarithmic temperature, plane strain"

/** The error function, by Abramowitz and Stegun 7.1.26 (absolute error below 1.5e-7). */
const erf = (x: number): number => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
  const y = 1 - poly * Math.exp(-x * x)
  return x >= 0 ? y : -y
}

/** Hoop stress in a hollow cylinder with a logarithmic temperature drop ΔT from bore to outside. */
const cylinderHoop = (
  E: number,
  nu: number,
  alpha: number,
  dT: number,
  a: number,
  b: number,
  r: number,
): number => {
  const ln = Math.log(b / a)
  const K = (alpha * E * dT) / (2 * (1 - nu) * ln)
  return K * (1 - Math.log(b / r) - ((a * a) / (b * b - a * a)) * (1 + (b * b) / (r * r)) * ln)
}

const FORMULAS: Readonly<Record<string, Formula>> = {
  plasticBarElongation: define({
    text: "δ = L (σ/E + (σ − σy)/H), σ = F/A",
    source: LUBLINER,
    args: Schema.Struct({ ...BilinearBar.fields, L: Positive }),
    value: (a) => a.L * (a.F / a.A / a.E + bilinearStrain(a)),
  }),
  plasticBarStrain: define({
    text: "εp = (σ − σy)/H, σ = F/A",
    source: LUBLINER,
    args: BilinearBar,
    value: bilinearStrain,
  }),
  plasticBarSet: define({
    text: "εp √(L² + (b/2)² + (h/2)²): the free corner keeps L εp along and b εp/2, h εp/2 across",
    source: LUBLINER,
    args: Schema.Struct({ ...BilinearBar.fields, L: Positive, b: Positive, h: Positive }),
    value: (a) => bilinearStrain(a) * Math.hypot(a.L, a.b / 2, a.h / 2),
  }),
  rambergOsgoodBarElongation: define({
    text: "δ = L (f/E + 0.002 (f/TYS)^n), f = F/A",
    source: RAMBERG_OSGOOD,
    args: Schema.Struct({ ...RambergOsgoodBar.fields, L: Positive }),
    value: (a) => a.L * rambergOsgoodStrain(a),
  }),
  rambergOsgoodBarPlasticStrain: define({
    text: "εp = ln(1 + e) − f (1 + e)/E, e = f/E + 0.002 (f/TYS)^n, f = F/A",
    source: RAMBERG_OSGOOD,
    args: RambergOsgoodBar,
    value: (a) => {
      const e = rambergOsgoodStrain(a)
      return Math.log(1 + e) - ((a.F / a.A) * (1 + e)) / a.E
    },
  }),
  barLimitShare: define({
    text: "σy A / F: the share of F a perfectly plastic bar carries",
    source: LUBLINER,
    args: Schema.Struct({ F: Positive, A: Positive, sy: Positive }),
    value: ({ F, A, sy }) => (sy * A) / F,
  }),
  cantileverCollapseShare: define({
    text: "σy b h² / (4 L P): the share of the tip load P at which the root hinges",
    source: NEAL,
    args: Schema.Struct({ P: Positive, L: Positive, b: Positive, h: Positive, sy: Positive }),
    value: ({ P, L, b, h, sy }) => (sy * b * h ** 2) / (4 * L * P),
  }),
  thickCylinderLimitShare: define({
    text: "(2/√3) σy ln(b/a) / p: the share of the bore pressure p at which the wall is fully plastic",
    source: HILL_CYLINDER,
    args: Schema.Struct({ p: Positive, a: Positive, b: Positive, sy: Positive }),
    value: ({ p, a, b, sy }) => ((2 / Math.sqrt(3)) * sy * Math.log(b / a)) / p,
  }),
  elasticaTipDeflection: define({
    text: "w = L · w/L(α), α = P L²/(E I), I = b h³/12 (the elastica)",
    source: BISSHOPP_DRUCKER,
    args: Elastica,
    value: (a) => a.L * elasticaTip(alphaOf(a)).w,
  }),
  elasticaTipShortening: define({
    text: "u = L · u/L(α), α = P L²/(E I), I = b h³/12 (the elastica)",
    source: BISSHOPP_DRUCKER,
    args: Elastica,
    value: (a) => a.L * elasticaTip(alphaOf(a)).u,
  }),
  hertzSphereArea: define({
    text: "share · π a², a = (3 F R / (4 E*))^(1/3)",
    source: JOHNSON_SPHERE,
    args: Schema.Struct({ ...Hertz.fields, share: Share }),
    value: ({ F, R, E, nu, share }) => share * Math.PI * sphereRadius(F, R, E, nu) ** 2,
  }),
  hertzSpherePeakPressure: define({
    text: "p₀ = 3 F / (2 π a²)",
    source: JOHNSON_SPHERE,
    args: Hertz,
    value: ({ F, R, E, nu }) => (3 * F) / (2 * Math.PI * sphereRadius(F, R, E, nu) ** 2),
  }),
  hertzSphereApproach: define({
    text: "δ = a² / R",
    source: JOHNSON_SPHERE,
    args: Hertz,
    value: ({ F, R, E, nu }) => sphereRadius(F, R, E, nu) ** 2 / R,
  }),
  cattaneoStickRadius: define({
    text: "c = a (1 − Q / (μ F))^(1/3), a the Hertz contact radius",
    source:
      "Cattaneo–Mindlin partial slip: R. D. Mindlin, Compliance of elastic bodies in contact, J. Appl. Mech. (1949), doi:10.1115/1.4009973; K. L. Johnson, Contact Mechanics (1985), ch. 7",
    args: Schema.Struct({ ...Hertz.fields, Q: Positive, mu: Positive }),
    value: ({ F, R, E, nu, Q, mu }) => sphereRadius(F, R, E, nu) * Math.cbrt(1 - Q / (mu * F)),
  }),
  hertzCylinderArea: define({
    text: "share · 2 b t, b = (4 P R / (π E*))^(1/2), P = F / t per unit length",
    source: JOHNSON_CYLINDER,
    args: Schema.Struct({ ...Hertz.fields, t: Positive, share: Share }),
    value: ({ F, R, E, nu, t, share }) => share * 2 * cylinderHalfWidth(F / t, R, E, nu) * t,
  }),
  hertzCylinderPeakPressure: define({
    text: "p₀ = 2 P / (π b), P = F / t per unit length",
    source: JOHNSON_CYLINDER,
    args: Schema.Struct({ ...Hertz.fields, t: Positive }),
    value: ({ F, R, E, nu, t }) => (2 * (F / t)) / (Math.PI * cylinderHalfWidth(F / t, R, E, nu)),
  }),
  appliedForce: define({
    text: "F",
    source: "Static equilibrium: the contact carries the whole force applied across it",
    args: Schema.Struct({ F: Positive }),
    value: ({ F }) => F,
  }),
  uniformPressure: define({
    text: "p = F / A",
    source:
      "Contact patch test: two prisms pressed by a uniform pressure are in a uniform state of stress, so the exact contact pressure is p everywhere on the flat interface, whatever the two meshes",
    args: Schema.Struct({ F: Positive, A: Positive }),
    value: ({ F, A }) => F / A,
  }),
  outcome: define({
    text: "1 when it happens",
    source: "The expected outcome, from statics or the case's own design (see the case summary)",
    args: Schema.Struct({ expected: Schema.Literal(1) }),
    value: () => 1,
  }),
  cantileverEndLoadDeflection: define({
    text: "δ = F L³ / (3 E I) + F L / (κ G A), I = b h³/12",
    source: TIMOSHENKO_GERE,
    args: Schema.Struct({ ...Beam.fields, F: Positive }),
    value: ({ F, L, b, h, E, nu }) =>
      (F * L ** 3) / (3 * E * rectI(b, h)) +
      (F * L) / (cowperRectangle(nu) * shearModulus(E, nu) * b * h),
  }),
  cantileverEndLoadStress: define({
    text: "σx = F (L − x) (h/2) / I on the top fibre",
    source: "Euler–Bernoulli flexure formula, Timoshenko & Gere, Mechanics of Materials",
    args: Schema.Struct({ F: Positive, L: Positive, x: NonNegative, b: Positive, h: Positive }),
    value: ({ F, L, x, b, h }) => (F * (L - x) * (h / 2)) / rectI(b, h),
  }),
  cantileverSelfWeightDeflection: define({
    text: "δ = q L⁴ / (8 E I) + q L² / (2 κ G A), q = ρ g b h",
    source: TIMOSHENKO_GERE,
    args: Schema.Struct({ ...Beam.fields, rho: Positive, g: Positive }),
    value: ({ L, b, h, E, nu, rho, g }) => {
      const q = rho * g * b * h
      return (
        (q * L ** 4) / (8 * E * rectI(b, h)) +
        (q * L ** 2) / (2 * cowperRectangle(nu) * shearModulus(E, nu) * b * h)
      )
    },
  }),
  cantileverSelfWeightStress: define({
    text: "σx = q (L − x)² / 2 · (h/2) / I on the top fibre, q = ρ g b h",
    source: "Euler–Bernoulli flexure formula, Timoshenko & Gere, Mechanics of Materials",
    args: Schema.Struct({
      L: Positive,
      x: NonNegative,
      b: Positive,
      h: Positive,
      rho: Positive,
      g: Positive,
    }),
    value: ({ L, x, b, h, rho, g }) =>
      (((rho * g * b * h * (L - x) ** 2) / 2) * (h / 2)) / rectI(b, h),
  }),
  pressureResultant: define({
    text: "R = p A",
    source:
      "Static equilibrium of the whole part: the supports carry the resultant of a uniform pressure",
    args: Schema.Struct({ p: Positive, A: Positive }),
    value: ({ p, A }) => p * A,
  }),
  axialBarElongation: define({
    text: "δ = F L / (A E)",
    source: "Hooke's law for a prismatic bar, Timoshenko & Gere, Mechanics of Materials §2.2",
    args: Schema.Struct({ F: Positive, L: Positive, A: Positive, E: Positive }),
    value: ({ F, L, A, E }) => (F * L) / (A * E),
  }),
  axialBarStress: define({
    text: "σ = F / A",
    source: "Timoshenko & Gere, Mechanics of Materials §1.2",
    args: Schema.Struct({ F: Positive, A: Positive }),
    value: ({ F, A }) => F / A,
  }),
  seriesSpringBarElongation: define({
    text: "δ = F / k + F L / (A E): a spring and a bar in series",
    source: "Springs in series; Hooke's law for a prismatic bar, Timoshenko & Gere §2.2",
    args: Schema.Struct({ F: Positive, k: Positive, L: Positive, A: Positive, E: Positive }),
    value: ({ F, k, L, A, E }) => F / k + (F * L) / (A * E),
  }),
  springTwistDisplacement: define({
    text: "u = (T / kt) r: a rigid block on a torsion spring, turned θ = T / kt, read at radius r",
    source: "Linear torsion spring, θ = T / kt (statics of the rigid block)",
    args: Schema.Struct({ T: Positive, kt: Positive, r: Positive }),
    value: ({ T, kt, r }) => (T / kt) * r,
  }),
  boltShare: define({
    text: "F_bolt = P / n: n bolts placed symmetrically about the load's line share it equally",
    source: "Statics of the joint (the plates free, so the bolts carry all of it)",
    args: Schema.Struct({ P: Positive, n: Positive }),
    value: ({ P, n }) => P / n,
  }),
  preloadReached: define({
    text: "F_i: the preload the bolt is tightened to, carried by the bolt and, with nothing else loaded, pressed through the joint",
    source:
      "Statics of the clamped joint: a preload is internal, so the bolt's tension and the plates' contact force are equal and opposite (assemblies spec 09 §9)",
    args: Schema.Struct({ F: Positive }),
    value: ({ F }) => F,
  }),
  jointStatics: define({
    text: "F_bolt − F_contact = F_ext: the clamped plate balances the bolt's pull against the contact's push and the external pull",
    source:
      "Statics of the upper plate of a closed joint, positive magnitudes (assemblies spec 09 §9, corrected by the PRD's decision 2)",
    args: Schema.Struct({ P: Positive }),
    value: ({ P }) => P,
  }),
  frustumJointConstant: define({
    text: "C = k_b / (k_b + k_m), k_b = E_b π d² / (4 l), k_m two 30° frusta from washer faces of diameter D_w meeting at mid-grip: k = π E d tan 30° / ln[(2 t tan 30° + D − d)(D + d) / ((2 t tan 30° + D + d)(D − d))]",
    source:
      "Budynas and Nisbett, Shigley's Mechanical Engineering Design, 10th ed., §8-5, eq. 8-20 (a cross-check: the frustum is an estimate)",
    args: Schema.Struct({ d: Positive, l: Positive, Eb: Positive, E: Positive, Dw: Positive }),
    value: ({ d, l, Eb, E, Dw }) => {
      const kb = (Eb * Math.PI * d * d) / (4 * l)
      const tan30 = Math.tan(Math.PI / 6)
      const t = l / 2
      const k =
        (Math.PI * E * d * tan30) /
        Math.log(((2 * t * tan30 + Dw - d) * (Dw + d)) / ((2 * t * tan30 + Dw + d) * (Dw - d)))
      return kb / (kb + k / 2)
    },
  }),
  boltShankStretch: define({
    text: "δ = F L / (Eb A_d), A_d = π d² / 4: the shank alone (bolt modulus Eb), between rigid blocks",
    source: "Hooke's law for the bolt's shank as a prismatic bar, Timoshenko & Gere §2.2",
    args: Schema.Struct({ F: Positive, L: Positive, d: Positive, Eb: Positive }),
    value: ({ F, L, d, Eb }) => (F * L) / ((Eb * Math.PI * d ** 2) / 4),
  }),
  boltLapMoment: define({
    text: "M = V g / 2: a shank sheared by V between two clamped ends a grip g apart bends antisymmetrically",
    source: "Fixed-fixed beam with one end displaced across its axis, Timoshenko & Gere",
    args: Schema.Struct({ V: Positive, g: Positive }),
    value: ({ V, g }) => (V * g) / 2,
  }),
  boltPatternRowForce: define({
    text: "F = M / (2 s): a moment M on a square of four bolts, two rows a distance s apart",
    source:
      "Statics of the bolt group about its centroid (the plates free and much stiffer than the bolts)",
    args: Schema.Struct({ M: Positive, s: Positive }),
    value: ({ M, s }) => M / (2 * s),
  }),
  parallelBarsElongation: define({
    text: "δ = F L / (E₁ A₁ + E₂ A₂)",
    source:
      "Two bonded bars sharing an axial load, statically indeterminate axial members, Timoshenko & Gere, Mechanics of Materials §2.4",
    args: Schema.Struct({
      F: Positive,
      L: Positive,
      E1: Positive,
      A1: Positive,
      E2: Positive,
      A2: Positive,
    }),
    value: ({ F, L, E1, A1, E2, A2 }) => (F * L) / (E1 * A1 + E2 * A2),
  }),
  parallelBarsStress: define({
    text: "σ₁ = E₁ F / (E₁ A₁ + E₂ A₂): each bar's share in proportion to its stiffness",
    source:
      "Two bonded bars sharing an axial load, statically indeterminate axial members, Timoshenko & Gere, Mechanics of Materials §2.4",
    args: Schema.Struct({
      F: Positive,
      E1: Positive,
      A1: Positive,
      E2: Positive,
      A2: Positive,
    }),
    value: ({ F, E1, A1, E2, A2 }) => (E1 * F) / (E1 * A1 + E2 * A2),
  }),
  plateHoleMaxStress: define({
    text: "σmax = Ktn σ W / (W − d), Ktn = 3 − 3.13 (d/W) + 3.66 (d/W)² − 1.53 (d/W)³",
    source:
      "Pilkey & Pilkey, Peterson's Stress Concentration Factors, 3rd ed., Chart 4.1 (Howland's finite-width solution, plane stress)",
    args: Schema.Struct({ sigma: Positive, d: Positive, W: Positive }),
    value: ({ sigma, d, W }) => {
      const r = d / W
      const ktn = 3 - 3.13 * r + 3.66 * r ** 2 - 1.53 * r ** 3
      return (ktn * sigma * W) / (W - d)
    },
  }),
  lameHoopStress: define({
    text: "σθ(r) = p ri² / (ro² − ri²) · (1 + ro² / r²)",
    source: "Lamé thick-walled cylinder, Timoshenko & Goodier, Theory of Elasticity, 3rd ed., §28",
    args: Schema.Struct({ p: Positive, ri: Positive, ro: Positive, r: Positive }),
    value: ({ p, ri, ro, r }) => ((p * ri ** 2) / (ro ** 2 - ri ** 2)) * (1 + ro ** 2 / r ** 2),
  }),
  lameRadialDisplacement: define({
    text: "u(r) = p ri² / (E (ro² − ri²)) · ((1 − ν) r + (1 + ν) ro² / r), open ends (σz = 0)",
    source: "Lamé thick-walled cylinder, Timoshenko & Goodier, Theory of Elasticity, 3rd ed., §28",
    args: Schema.Struct({
      p: Positive,
      ri: Positive,
      ro: Positive,
      r: Positive,
      E: Positive,
      nu: Poisson,
    }),
    value: ({ p, ri, ro, r, E, nu }) =>
      ((p * ri ** 2) / (E * (ro ** 2 - ri ** 2))) * ((1 - nu) * r + ((1 + nu) * ro ** 2) / r),
  }),
  thickSphereHoopStress: define({
    text: "σθ(r) = p ri³ (ro³ + 2 r³) / (2 r³ (ro³ − ri³))",
    source: "Thick-walled sphere, Timoshenko & Goodier, Theory of Elasticity, 3rd ed., §137",
    args: Schema.Struct({ p: Positive, ri: Positive, ro: Positive, r: Positive }),
    value: ({ p, ri, ro, r }) =>
      (p * ri ** 3 * (ro ** 3 + 2 * r ** 3)) / (2 * r ** 3 * (ro ** 3 - ri ** 3)),
  }),
  thickSphereRadialDisplacement: define({
    text: "u(r) = p ri³ / (E (ro³ − ri³)) · ((1 − 2ν) r + (1 + ν) ro³ / (2 r²))",
    source: "Thick-walled sphere, Timoshenko & Goodier, Theory of Elasticity, 3rd ed., §137",
    args: Schema.Struct({
      p: Positive,
      ri: Positive,
      ro: Positive,
      r: Positive,
      E: Positive,
      nu: Poisson,
    }),
    value: ({ p, ri, ro, r, E, nu }) =>
      ((p * ri ** 3) / (E * (ro ** 3 - ri ** 3))) *
      ((1 - 2 * nu) * r + ((1 + nu) * ro ** 3) / (2 * r ** 2)),
  }),
  torsionSurfaceDisplacement: define({
    text: "uθ = T z R / (G J), J = π R⁴ / 2",
    source:
      "Saint-Venant torsion of a circular shaft, Timoshenko & Gere, Mechanics of Materials §3.3",
    args: Schema.Struct({ T: Positive, z: NonNegative, R: Positive, E: Positive, nu: Poisson }),
    value: ({ T, z, R, E, nu }) => (T * z * R) / (shearModulus(E, nu) * ((Math.PI * R ** 4) / 2)),
  }),
  torsionShearStress: define({
    text: "τmax = T R / J = 2 T / (π R³) (equal to the largest principal stress)",
    source:
      "Saint-Venant torsion of a circular shaft, Timoshenko & Gere, Mechanics of Materials §3.3",
    args: Schema.Struct({ T: Positive, R: Positive }),
    value: ({ T, R }) => (2 * T) / (Math.PI * R ** 3),
  }),
  rectangleTwistDisplacement: define({
    text: "u = r T L / (G k b t³), k = (1/3) (1 − (192/π⁵) (t/b) Σ tanh(n π b / (2t)) / n⁵, n odd), b ≥ t: the twist of a rectangular bar at length L, read at radius r",
    source:
      "Saint-Venant torsion of a bar of rectangular cross section, Timoshenko & Goodier, Theory of Elasticity, 3rd ed., §109 (k = 0.229 for b/t = 2)",
    args: Schema.Struct({
      T: Positive,
      L: Positive,
      b: Positive,
      t: Positive,
      r: Positive,
      E: Positive,
      nu: Poisson,
    }),
    value: ({ T, L, b, t, r, E, nu }) => {
      let sum = 0
      for (let n = 1; n < 200; n += 2) sum += Math.tanh((n * Math.PI * b) / (2 * t)) / n ** 5
      const k = (1 - ((192 / Math.PI ** 5) * t * sum) / b) / 3
      return (r * T * L) / (shearModulus(E, nu) * k * b * t ** 3)
    },
  }),
  ellipticTorsionShearStress: define({
    text: "τ = 2 T y / (π a b³) on the minor axis (x = 0), semi-axes a ≥ b; at y = b this is τmax = 2 T / (π a b²) (the shear equals the largest principal stress)",
    source:
      "Saint-Venant torsion of a bar of elliptic cross section, Timoshenko & Goodier, Theory of Elasticity, 3rd ed., ch. 10; Roark's Formulas for Stress and Strain, Table 10.1",
    args: Schema.Struct({ T: Positive, a: Positive, b: Positive, y: NonNegative }),
    value: ({ T, a, b, y }) => (2 * T * y) / (Math.PI * a * b ** 3),
  }),
  ssPlateCentreDeflection: define({
    text: "w = (16 q a⁴ / (π⁶ D)) Σ (−1)^((m+n)/2−1) / (m n (m² + n²)²), m, n odd; D = E h³ / (12 (1 − ν²))",
    source:
      "Navier solution, Timoshenko & Woinowsky-Krieger, Theory of Plates and Shells, 2nd ed., §30 and Table 8 (α = 0.00406 for ν = 0.3)",
    args: Schema.Struct({ q: Positive, a: Positive, h: Positive, E: Positive, nu: Poisson }),
    value: ({ q, a, h, E, nu }) => {
      const D = (E * h ** 3) / (12 * (1 - nu ** 2))
      return (
        ((16 * q * a ** 4) / (Math.PI ** 6 * D)) *
        navierSquare((m, n) => 1 / (m * n * (m ** 2 + n ** 2) ** 2))
      )
    },
  }),
  ssPlateCentreStress: define({
    text: "σx = 6 Mx / h², Mx = (16 q a² / π⁴) Σ (−1)^((m+n)/2−1) (m² + ν n²) / (m n (m² + n²)²), m, n odd",
    source:
      "Navier solution, Timoshenko & Woinowsky-Krieger, Theory of Plates and Shells, 2nd ed., §30 and Table 8 (β = 0.0479 for ν = 0.3)",
    args: Schema.Struct({ q: Positive, a: Positive, h: Positive, nu: Poisson }),
    value: ({ q, a, h, nu }) => {
      const M =
        ((16 * q * a ** 2) / Math.PI ** 4) *
        navierSquare((m, n) => (m ** 2 + nu * n ** 2) / (m * n * (m ** 2 + n ** 2) ** 2))
      return (6 * M) / h ** 2
    },
  }),
  eulerBucklingFactor: define({
    text: "λ = Pcr / P, Pcr = π² E I / (K L)², I = b h³/12",
    source: "Euler column buckling, Timoshenko & Gere, Theory of Elastic Stability, 2nd ed., §2.1",
    args: Schema.Struct({
      E: Positive,
      b: Positive,
      h: Positive,
      L: Positive,
      K: Positive,
      P: Positive,
    }),
    value: ({ E, b, h, L, K, P }) => (Math.PI ** 2 * E * rectI(b, h)) / (K * L) ** 2 / P,
  }),
  shigleyEnduranceLife: define({
    text: "N = (σa / a)^(1/b), a = (f Su)² / Se, b = −log(f Su / Se) / 3",
    source: SHIGLEY_SN,
    args: Schema.Struct({ sa: Positive, su: Positive, se: Positive, f: Positive }),
    value: ({ sa, su, se, f }) => shigleyLife(sa, su, se, f),
  }),
  shigleyStrengthFactor: define({
    text: "nf = Sf(N) / σa, Sf(N) = a N^b, a = (f Su)² / Se, b = −log(f Su / Se) / 3",
    source: SHIGLEY_SN,
    args: Schema.Struct({ sa: Positive, su: Positive, se: Positive, f: Positive, n: Positive }),
    value: ({ sa, su, se, f, n }) => {
      const { a, b } = shigleyLine(su, se, f)
      return (a * n ** b) / sa
    },
  }),
  goodmanFatigueFactor: define({
    text: "nf = 1 / (σa / Se + σm / Su), Se = ka kc S'e, ka = 4.51 Su^−0.265 (machined)",
    source:
      "Modified Goodman line, Budynas & Nisbett, Shigley's Mechanical Engineering Design, 10th ed., eq. 6-41, with Marin's factors from Table 6-2 and eq. 6-26",
    args: Schema.Struct({
      sa: Positive,
      sm: NonNegative,
      sePrime: Positive,
      su: Positive,
      kc: Positive,
    }),
    value: ({ sa, sm, sePrime, su, kc }) => {
      const se = 4.51 * su ** -0.265 * kc * sePrime
      return 1 / (sa / se + sm / su)
    },
  }),
  walkerEquivalentLife: define({
    text: "log N = a − b log(Seq − c), Seq = Smax (1 − R)^m, stresses in ksi",
    source:
      "Equivalent-stress fit of MIL-HDBK-5J (2003), Figure 3.6.2.2.8, p. 3-289 (6061-T6, unnotched axial specimens)",
    args: Schema.Struct({
      smax: Positive,
      r: Schema.Finite,
      a: Positive,
      b: Positive,
      c: NonNegative,
      m: Positive,
      ksi: Positive,
    }),
    value: ({ smax, r, a, b, c, m, ksi }) =>
      10 ** (a - b * Math.log10((smax / ksi) * (1 - r) ** m - c)),
  }),
  minerSpectrumLife: define({
    text: "N = 1 / Σ (pᵢ / Nᵢ), Nᵢ from the S-N line, none below Se",
    source: MINER,
    args: Spectrum,
    value: (s) => 1 / spectrumShare(s),
  }),
  minerSpectrumDamage: define({
    text: "D = n Σ (pᵢ / Nᵢ), Nᵢ from the S-N line, none below Se",
    source: MINER,
    args: Schema.Struct({ ...Spectrum.fields, n: Positive }),
    value: (s) => s.n * spectrumShare(s),
  }),
  cantileverFirstFrequency: define({
    text: "f1 = (1.87510² / (2π)) √(E I / (ρ A L⁴))",
    source:
      "Euler–Bernoulli beam vibration, Blevins, Formulas for Natural Frequency and Mode Shape, Table 8-1",
    args: Schema.Struct({ E: Positive, rho: Positive, b: Positive, h: Positive, L: Positive }),
    value: ({ E, rho, b, h, L }) =>
      (1.875104068711961 ** 2 / (2 * Math.PI)) *
      Math.sqrt((E * rectI(b, h)) / (rho * b * h * L ** 4)),
  }),
  freeFreeFirstFrequency: define({
    text: "f1 = (4.73004² / (2π)) √(E I / (ρ A L⁴)), the first bending mode of a free beam",
    source:
      "Euler–Bernoulli beam vibration, Blevins, Formulas for Natural Frequency and Mode Shape, Table 8-1 (free-free, λ₁ = 4.73004)",
    args: Schema.Struct({ E: Positive, rho: Positive, b: Positive, h: Positive, L: Positive }),
    value: ({ E, rho, b, h, L }) =>
      (4.730040744862704 ** 2 / (2 * Math.PI)) *
      Math.sqrt((E * rectI(b, h)) / (rho * b * h * L ** 4)),
  }),
  clampedSquarePlateFrequency: define({
    text: "f1 = (35.99 / (2π a²)) √(D / (ρ h)), D = E h³ / (12 (1 − ν²)): a square plate clamped on every edge",
    source:
      "Kirchhoff plate vibration, A. W. Leissa, Vibration of Plates, NASA SP-160 (1969), ch. 4 (clamped square plate, λ² = ω a² √(ρh/D) = 35.99); Blevins, Formulas for Natural Frequency and Mode Shape, Table 11-4",
    args: Schema.Struct({ E: Positive, nu: Poisson, rho: Positive, a: Positive, h: Positive }),
    value: ({ E, nu, rho, a, h }) => {
      const D = (E * h ** 3) / (12 * (1 - nu ** 2))
      return (35.99 / (2 * Math.PI * a ** 2)) * Math.sqrt(D / (rho * h))
    },
  }),
  winklerCurvedBarStress: define({
    text: "σθ(r) = M (r − rₙ) / (A e r), rₙ = h / ln(ro / ri), e = (ri + ro)/2 − rₙ, A = h t: a curved bar of rectangular section under a moment M that tightens its curvature",
    source:
      "Winkler–Bach curved-beam theory, A. P. Boresi and R. J. Schmidt, Advanced Mechanics of Materials, 6th ed., ch. 9 (curved beams); it agrees with the exact plane-stress solution of Timoshenko & Goodier, Theory of Elasticity, 3rd ed., §29, to well under 1 % for ro/ri = 2",
    args: Schema.Struct({ M: Positive, ri: Positive, ro: Positive, t: Positive, r: Positive }),
    value: ({ M, ri, ro, t, r }) => {
      const h = ro - ri
      const rn = h / Math.log(ro / ri)
      const e = (ri + ro) / 2 - rn
      return (M * (r - rn)) / (h * t * e * r)
    },
  }),
  triaxialPatchDisplacement: define({
    text: "u = L (σa − ν (σb + σc)) / E: the stretch of a block of length L in a uniform stress state",
    source:
      "Constant-stress patch test (B. M. Irons; O. C. Zienkiewicz and R. L. Taylor, The Finite Element Method, vol. 1, ch. 9): under uniform face pressures the exact solution is a uniform stress, which any element that passes the patch test reproduces; Hooke's law in three dimensions",
    args: Schema.Struct({
      L: Positive,
      sa: Schema.Finite,
      sb: Schema.Finite,
      sc: Schema.Finite,
      E: Positive,
      nu: Poisson,
    }),
    value: ({ L, sa, sb, sc, E, nu }) => (L * (sa - nu * (sb + sc))) / E,
  }),
  patchStress: define({
    text: "σ = −p, the pressure on the faces normal to it",
    source:
      "Constant-stress patch test (O. C. Zienkiewicz and R. L. Taylor, The Finite Element Method, vol. 1, ch. 9): the stress is uniform and equal to the applied tractions everywhere",
    args: Schema.Struct({ p: Positive }),
    value: ({ p }) => -p,
  }),
  steppedBarTensionPeak: define({
    text: "σmax = Kt · 4 P / (π d²) = Kt σnom, Kt = C1 + C2 (2h/D) + C3 (2h/D)² + C4 (2h/D)³ with, for 0.1 ≤ h/r ≤ 2, C1 = 0.926 + 1.157 √(h/r) − 0.099 h/r, C2 = 0.012 − 3.036 √(h/r) + 0.961 h/r, C3 = −0.302 + 3.977 √(h/r) − 1.744 h/r, C4 = 0.365 − 2.098 √(h/r) + 0.878 h/r; h = (D − d)/2",
    source:
      "Stepped round bar with a shoulder fillet in tension: W. D. Pilkey and D. F. Pilkey, Peterson's Stress Concentration Factors, 3rd ed., ch. 3, and the curve fit to that chart in W. D. Pilkey, Formulas for Stress, Strain, and Structural Matrices, 2nd ed. (2005). S. M. Tipton, J. R. Sorem and R. D. Rolovic (Updated stress concentration factors for filleted shafts in bending and tension, J. Mech. Des. 118, 1996) found Peterson's shoulder-fillet values low at some proportions",
    chart: true,
    args: Schema.Struct({ sigma: Positive, D: Positive, d: Positive, r: Positive }).check(
      Schema.makeFilter(({ D, d, r }) => {
        const hr = (D - d) / 2 / r
        return (hr >= 0.1 && hr <= 2) || "the curve fit covers 0.1 ≤ h/r ≤ 2 only"
      }),
    ),
    value: ({ sigma, D, d, r }) => {
      const hr = (D - d) / 2 / r
      const s = Math.sqrt(hr)
      const x = (D - d) / D
      const c1 = 0.926 + 1.157 * s - 0.099 * hr
      const c2 = 0.012 - 3.036 * s + 0.961 * hr
      const c3 = -0.302 + 3.977 * s - 1.744 * hr
      const c4 = 0.365 - 2.098 * s + 0.878 * hr
      return sigma * (c1 + c2 * x + c3 * x ** 2 + c4 * x ** 3)
    },
  }),
  rotatingDiscHoopStress: define({
    text: "σθ(r) = ((3 + ν)/8) ρ ω² (ri² + ro² + ri² ro² / r² − (1 + 3ν)/(3 + ν) r²): a thin annular disc spinning at ω",
    source:
      "Rotating disc of uniform thickness, Timoshenko & Goodier, Theory of Elasticity, 3rd ed., §32",
    args: Schema.Struct({
      rho: Positive,
      omega: Positive,
      nu: Poisson,
      ri: Positive,
      ro: Positive,
      r: Positive,
    }),
    value: ({ rho, omega, nu, ri, ro, r }) =>
      ((3 + nu) / 8) *
      rho *
      omega ** 2 *
      (ri ** 2 + ro ** 2 + (ri ** 2 * ro ** 2) / r ** 2 - ((1 + 3 * nu) / (3 + nu)) * r ** 2),
  }),
  ssPlateBucklingFactor: define({
    text: "λ = σcr / σ, σcr = 4 π² E / (12 (1 − ν²)) (h / b)²: a long simply supported plate in uniaxial compression (k = 4)",
    source:
      "Buckling of a simply supported rectangular plate, Timoshenko & Gere, Theory of Elastic Stability, 2nd ed., §9.2 (k = 4 for a/b a whole number)",
    args: Schema.Struct({ E: Positive, nu: Poisson, h: Positive, b: Positive, sigma: Positive }),
    value: ({ E, nu, h, b, sigma }) =>
      (((4 * Math.PI ** 2 * E) / (12 * (1 - nu ** 2))) * (h / b) ** 2) / sigma,
  }),
  // ---------------------------------------------------------------------------------------------
  // Heat (docs/specs/study-types/05, 07, 08). Temperatures °C, lengths mm, heat W; conductivity
  // k in W/(m·K) (numerically mW/(mm·K)), film coefficient h in W/(m²·K) as a textbook quotes
  // it, density rho in t/mm³ and specific heat c in mJ/(t·K) as the script's material holds them
  // (the case loader checks rho, c, k and alpha against the script).
  planeWallTemperature: define({
    text: "T(x) = T₁ − (T₁ − T₂) x / L",
    source: INCROPERA_WALL,
    args: Schema.Struct({ T1: Schema.Finite, T2: Schema.Finite, L: Positive, x: NonNegative }),
    value: ({ T1, T2, L, x }) => T1 - ((T1 - T2) * x) / L,
  }),
  planeWallHeat: define({
    text: "q = k A (T₁ − T₂) / L",
    source: INCROPERA_WALL,
    args: Schema.Struct({
      k: Positive,
      A: Positive,
      T1: Schema.Finite,
      T2: Schema.Finite,
      L: Positive,
    }),
    // k W/(m·K) is mW/(mm·K): k A ΔT / L is in mW.
    value: ({ k, A, T1, T2, L }) => (k * A * (T1 - T2)) / L / 1000,
  }),
  cylinderWallTemperature: define({
    text: "T(r) = Tᵢ − (Tᵢ − Tₒ) ln(r / a) / ln(b / a)",
    source: INCROPERA_CYLINDER,
    args: Schema.Struct({
      Ti: Schema.Finite,
      To: Schema.Finite,
      a: Positive,
      b: Positive,
      r: Positive,
    }),
    value: ({ Ti, To, a, b, r }) => Ti - ((Ti - To) * Math.log(r / a)) / Math.log(b / a),
  }),
  cylinderWallHeat: define({
    text: "q = share × 2π k L (Tᵢ − Tₒ) / ln(b / a)",
    source: INCROPERA_CYLINDER,
    args: Schema.Struct({
      k: Positive,
      L: Positive,
      Ti: Schema.Finite,
      To: Schema.Finite,
      a: Positive,
      b: Positive,
      share: Positive,
    }),
    value: ({ k, L, Ti, To, a, b, share }) =>
      (share * 2 * Math.PI * k * L * (Ti - To)) / Math.log(b / a) / 1000,
  }),
  finTemperature: define({
    text: "θ(x)/θb = [cosh m(L−x) + (h/mk) sinh m(L−x)] / [cosh mL + (h/mk) sinh mL], m = √(hP/(kA))",
    source: INCROPERA_FIN,
    args: Schema.Struct({
      h: Positive,
      k: Positive,
      P: Positive,
      A: Positive,
      L: Positive,
      x: NonNegative,
      Tb: Schema.Finite,
      Tinf: Schema.Finite,
    }),
    value: ({ h, k, P, A, L, x, Tb, Tinf }) => {
      // h W/(m²·K) is 1e-3 mW/(mm²·K); k W/(m·K) is mW/(mm·K): m in 1/mm.
      const hi = h / 1000
      const m = Math.sqrt((hi * P) / (k * A))
      const r = hi / (m * k)
      const shape = (s: number) => Math.cosh(m * s) + r * Math.sinh(m * s)
      return Tinf + ((Tb - Tinf) * shape(L - x)) / shape(L)
    },
  }),
  finHeat: define({
    text: "q_f = √(hPkA) θb [sinh mL + (h/mk) cosh mL] / [cosh mL + (h/mk) sinh mL]",
    source: INCROPERA_FIN,
    args: Schema.Struct({
      h: Positive,
      k: Positive,
      P: Positive,
      A: Positive,
      L: Positive,
      Tb: Schema.Finite,
      Tinf: Schema.Finite,
    }),
    value: ({ h, k, P, A, L, Tb, Tinf }) => {
      const hi = h / 1000
      const m = Math.sqrt((hi * P) / (k * A))
      const r = hi / (m * k)
      const M = Math.sqrt(hi * P * k * A) * (Tb - Tinf)
      return (
        (M * (Math.sinh(m * L) + r * Math.cosh(m * L))) /
        (Math.cosh(m * L) + r * Math.sinh(m * L)) /
        1000
      )
    },
  }),
  lumpedTemperature: define({
    text: "T(t) = T∞ + (T₀ − T∞) exp(−t h A / (ρ c V))",
    source: INCROPERA_LUMPED,
    args: Schema.Struct({
      T0: Schema.Finite,
      Tinf: Schema.Finite,
      h: Positive,
      rho: Positive,
      c: Positive,
      V: Positive,
      A: Positive,
      t: NonNegative,
    }),
    // ρ c in mJ/(mm³·K) and h / 1000 in mW/(mm²·K): τ = ρ c (V / A) / (h / 1000) in s.
    value: ({ T0, Tinf, h, rho, c, V, A, t }) =>
      Tinf + (T0 - Tinf) * Math.exp(-t / ((rho * c * (V / A)) / (h / 1000))),
  }),
  semiInfiniteTemperature: define({
    text: "T(x, t) = Tₛ + (Tᵢ − Tₛ) erf(x / (2 √(κ t))), κ = k / (ρ c)",
    source: INCROPERA_SEMI_INFINITE,
    args: Schema.Struct({
      Ts: Schema.Finite,
      Ti: Schema.Finite,
      k: Positive,
      rho: Positive,
      c: Positive,
      x: NonNegative,
      t: Positive,
    }),
    // κ = k / (ρ c) in mm²/s.
    value: ({ Ts, Ti, k, rho, c, x, t }) =>
      Ts + (Ti - Ts) * erf(x / (2 * Math.sqrt((k / (rho * c)) * t))),
  }),
  restrainedBarStress: define({
    text: "σ = −E α ΔT",
    source: TIMOSHENKO_GOODIER_THERMAL,
    args: Schema.Struct({ E: Positive, alpha: Positive, dT: Schema.Finite }),
    value: ({ E, alpha, dT }) => -E * alpha * dT,
  }),
  cylinderGradientHoop: define({
    text: "σθ(r) = α E (Tᵢ − Tₒ) / (2(1 − ν) ln(b/a)) · [1 − ln(b/r) − a²/(b² − a²) (1 + b²/r²) ln(b/a)]",
    source: TIMOSHENKO_GOODIER_CYLINDER,
    args: Schema.Struct({
      E: Positive,
      nu: Poisson,
      alpha: Positive,
      Ti: Schema.Finite,
      To: Schema.Finite,
      a: Positive,
      b: Positive,
      r: Positive,
    }),
    value: ({ E, nu, alpha, Ti, To, a, b, r }) => cylinderHoop(E, nu, alpha, Ti - To, a, b, r),
  }),
  cylinderGradientAxial: define({
    text: "σz(r) = ν σθ(r) − α E (T(r) − T_ref) at a free surface (σr = 0) of a cylinder held in plane strain",
    source: TIMOSHENKO_GOODIER_CYLINDER,
    args: Schema.Struct({
      E: Positive,
      nu: Poisson,
      alpha: Positive,
      Ti: Schema.Finite,
      To: Schema.Finite,
      Tref: Schema.Finite,
      a: Positive,
      b: Positive,
      r: Positive,
    }),
    value: ({ E, nu, alpha, Ti, To, Tref, a, b, r }) => {
      const T = Ti - ((Ti - To) * Math.log(r / a)) / Math.log(b / a)
      return nu * cylinderHoop(E, nu, alpha, Ti - To, a, b, r) - alpha * E * (T - Tref)
    },
  }),
}

export const evaluateReference = (input: {
  readonly formula: string
  readonly args: unknown
}): Result.Result<Reference, string> => {
  const formula = FORMULAS[input.formula]
  return formula === undefined
    ? Result.fail(`unknown formula "${input.formula}"; known: ${Object.keys(FORMULAS).join(", ")}`)
    : formula.evaluate(input.formula, input.args)
}
