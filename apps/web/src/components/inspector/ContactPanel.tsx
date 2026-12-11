import {
  CONTACT_KINDS,
  type ContactKind,
  FaceIdSchema,
  type InterfaceId,
} from "@loadpath/contracts"
import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { connectionDescription, connectionLabel } from "../../lib/connections"
import { bodyName } from "../../lib/material-target"
import type { StudySnapshot } from "../../protocol"
import { exec } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { Icon } from "../icon"
import { KindList, PropertiesPanel, Section, TextField } from "./PropertiesPanel"

/** Each kind as the panel names it. */
const KIND_TITLE: { readonly [K in ContactKind]: string } = {
  bonded: "Bonded",
  free: "Free",
  contact: "Contact",
  shrinkFit: "Shrink fit",
}

/** The kinds that take a Coulomb friction coefficient (contact.set `friction`). */
const TAKES_FRICTION: { readonly [K in ContactKind]: boolean } = {
  bonded: false,
  free: false,
  contact: true,
  shrinkFit: true,
}

/**
 * The friction field's text as a coefficient: null when empty (frictionless, never a guessed
 * value), the number when it is 0 to 1, else why not.
 */
export const parseFriction = (text: string): number | null | { readonly error: string } => {
  const t = text.trim()
  if (t === "") return null
  const mu = Number(t)
  return Number.isFinite(mu) && mu >= 0 && mu <= 1 ? mu : { error: "A number from 0 to 1." }
}

/**
 * How one pair of bodies meets: the kinds this pair can be set to, its friction for contact, its
 * two sides (hover one to see it on the part) and, for a bond across a gap, how far apart the
 * faces are. OK sends the contact.set an agent would send.
 */
export function ContactPanel({ snap, id }: { snap: StudySnapshot; id: InterfaceId }) {
  const close = useUi((s) => s.closeEditor)
  const setPreview = useUi((s) => s.setPreview)
  const c = snap.connections.find((x) => x.interface === id)
  const [kind, setKind] = useState<ContactKind | null>(c?.kind ?? null)
  const [frictionText, setFrictionText] = useState(
    c?.friction === null || c?.friction === undefined ? "" : String(c.friction),
  )
  // The side pressed to be shown on its own; null shows both while the panel is open.
  const [shown, setShown] = useState<string | null>(null)
  const highlighted = useMemo(() => {
    if (c === undefined) return []
    const both = [...c.faces[0], ...c.faces[1]]
    const one = shown === null ? both : shown === c.between[1] ? c.faces[1] : c.faces[0]
    return one.map((f) => FaceIdSchema.make(f))
  }, [c, shown])
  useEffect(() => {
    setPreview("panel", highlighted)
    return () => setPreview("panel", null)
  }, [highlighted, setPreview])
  if (c === undefined) return null
  // The kinds this pair takes in this build, and the one it solves as now.
  const offered = CONTACT_KINDS.filter((k) => c.fits.includes(k) || k === c.kind)
  const friction = parseFriction(frictionText)
  const withFriction = kind !== null && TAKES_FRICTION[kind]
  const frictionError =
    withFriction && friction !== null && typeof friction === "object" ? friction.error : null
  const mu = typeof friction === "number" && friction > 0 ? friction : null
  const changed =
    kind !== null && (kind !== c.kind || c.status !== "set" || (withFriction && mu !== c.friction))
  const ok = async () =>
    !changed || kind === null || frictionError !== null
      ? null
      : exec(
          {
            cmd: "contact.set",
            kind,
            between: [c.handles[0], c.handles[1]],
            ...(withFriction && mu !== null ? { friction: mu } : {}),
          },
          { quiet: true },
        )
  const sides = [
    { name: bodyName(c.between[0]), faces: c.faces[0].map((f) => FaceIdSchema.make(f)) },
    { name: c.between[1], faces: c.faces[1].map((f) => FaceIdSchema.make(f)) },
  ]
  return (
    <PropertiesPanel
      icon="named-set"
      title={connectionLabel(c)}
      okDisabled={!changed || frictionError !== null}
      okReason={kind === null ? "Pick how the two meet." : frictionError}
      onOk={ok}
      onCancel={close}
    >
      <p className="text-xs text-pretty">{connectionDescription(c)}</p>
      <KindList
        label="How they meet"
        kinds={offered.map((k) => ({ kind: k, icon: "named-set", title: KIND_TITLE[k] }))}
        value={kind}
        onChange={setKind}
      />
      {withFriction && (
        <TextField
          label="Friction"
          value={frictionText}
          onChange={setFrictionText}
          placeholder="Frictionless"
          mono
          error={frictionError}
        />
      )}
      <Section title="Sides">
        <div role="group" aria-label="Sides" className="flex flex-wrap gap-1.5">
          {sides.map((s) => (
            <Button
              key={s.name}
              size="sm"
              variant={shown === s.name ? "secondary" : "ghost"}
              aria-pressed={shown === s.name}
              onPointerEnter={() => setPreview("combo", s.faces)}
              onPointerLeave={() => setPreview("combo", null)}
              onFocus={() => setPreview("combo", s.faces)}
              onBlur={() => setPreview("combo", null)}
              // Pressed, the side stays shown on its own until it is pressed again.
              onClick={() => setShown(shown === s.name ? null : s.name)}
            >
              <Icon name="named-set" size="sm" data-icon="inline-start" className="text-icon" />
              {s.name}
            </Button>
          ))}
        </div>
      </Section>
    </PropertiesPanel>
  )
}
