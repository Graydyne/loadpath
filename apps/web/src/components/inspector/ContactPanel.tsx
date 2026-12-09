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
import { KindList, PropertiesPanel, Section } from "./PropertiesPanel"

/** Each kind as the panel names it. */
const KIND_TITLE: { readonly [K in ContactKind]: string } = {
  bonded: "Bonded",
  free: "Free",
  contact: "Contact",
  shrinkFit: "Shrink fit",
}

/**
 * How one pair of bodies meets: the kinds this pair can be set to, its two sides (hover one to
 * see it on the part) and, for a bond across a gap, how far apart the faces are. OK sends the
 * contact.set an agent would send.
 */
export function ContactPanel({ snap, id }: { snap: StudySnapshot; id: InterfaceId }) {
  const close = useUi((s) => s.closeEditor)
  const setPreview = useUi((s) => s.setPreview)
  const c = snap.connections.find((x) => x.interface === id)
  const [kind, setKind] = useState<ContactKind | null>(c?.kind ?? null)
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
  const changed = kind !== null && (kind !== c.kind || c.status !== "set")
  const ok = async () =>
    !changed || kind === null
      ? null
      : exec({ cmd: "contact.set", kind, between: [c.handles[0], c.handles[1]] }, { quiet: true })
  const sides = [
    { name: bodyName(c.between[0]), faces: c.faces[0].map((f) => FaceIdSchema.make(f)) },
    { name: c.between[1], faces: c.faces[1].map((f) => FaceIdSchema.make(f)) },
  ]
  return (
    <PropertiesPanel
      icon="named-set"
      title={connectionLabel(c)}
      okDisabled={!changed}
      okReason={kind === null ? "Pick how the two meet." : null}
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
