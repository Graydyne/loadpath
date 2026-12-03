# Logo research: looogos.com and cosmos.so

Notes for the Loadpath mark (2026-12-03). Marks are described and linked here, not copied. The five
directions drawn from these lessons are SVG files outside the repo; nothing is wired into the app.

How this was gathered: headless Chrome (`--dump-dom` and `--screenshot`), no sign-in. Both sites
served their public pages to automated access. looogos.com shows a fixed grid of 37 marks; cosmos.so
search results are public (the "Log in" button is only needed to save). Cosmos renders tiles without
per-element links in the DOM, so cosmos entries below cite the search URL plus the uploader and date
from each tile's alt text.

## What the brief needs from a mark

A precise engineering tool, a neutral graphite UI, colour reserved for results (DESIGN.md "Design
identity" and "Monochrome first"). The mark lives at 16px in a 44px title bar next to "Loadpath" in
Inter 600, so it must survive 16px first and look good at 1024px second.

## looogos.com (https://looogos.com/)

1. **Framer** (framer.com). Three flat planes stacked into an F that is also a cursor-like arrow.
   Geometry: only 45° and 90° edges, no curves. No negative-space trick, just silhouette. Solid
   fill, so there is no stroke to thin out; at 16px it stays a crisp blocky glyph. Lesson: one solid
   silhouette with few vertices beats any line work at favicon size.
2. **Profound** (tryprofound.com). A hexagon with a chevron cut out, so it reads as a box and as an
   arrow turning. The negative space is the meaning. Solid; at 16px the cut is wide enough (about a
   quarter of the width) to stay open. Lesson: if a mark has a cut, make it at least 1/6 of the mark.
3. **Plaid** (plaid.com). A tilted lattice of rhombi inside an octagon. Geometry is a grid of equal
   cells; negative space is the grid lines. Strong at 64px, but the lattice clogs below about 24px.
   Lesson: a mesh/grid motif needs few, large cells (2 or 3 across), not 4.
4. **Dance** (dance.co). Two offset chevrons forming a D. Solid, sharp, one-direction motion. Reads
   at 16px as a single wedge. Lesson: a letterform can be built from a directional shape and still
   read as the letter.
5. **Raycast** (raycast.com). A diamond with a stepped diagonal edge. 45° geometry, solid with a
   few stripe cuts; the stripes vanish at 16px but the diamond survives, so it degrades gracefully.
   Lesson: put the detail on a strong base silhouette so losing the detail costs nothing.
6. **Office Hours** (officehours.com). An isometric doorway drawn with a thick even stroke. Consistent
   stroke weight about 1/8 of the height; at 16px it is about 2px, which holds. Lesson: a stroke mark
   needs a stroke near 1/8 of the size (3 units on a 24 grid).
7. **Composio** (composio.dev). A blocky C made of stacked offset bars. Stepped edges on a pixel-ish
   grid; reads as a C at every size because the outer silhouette stays a C.
8. **Rally** (rallyon.com). A folded-ribbon R built from a single bent stroke of constant width,
   angular joins. Shows how one continuous bent path can be a letter, the same move as an L built from
   a load path.
9. **Everlend** (everlend.finance). Three parallel stepped lines forming an S. Lovely at display size;
   at 16px the three strokes and two gaps (five bands in about 14px) merge into a grey smudge.
   Lesson against: banded/striped marks need bands of at least 3px at 16, so no more than about five
   bands, each a solid fill, not a line.
10. **Parallel** (parallel.ai). A disc of horizontal lines thinning toward the edges. Same warning as
    Everlend: line density fails at small sizes. Relevant to any "contour bands" idea; bands must be
    fills with no gaps between them.
11. **Rébellion** (rblln.fr). Two interlocked blocky F shapes rotated 30°. Shows that rotation off the
    grid makes a mark feel kinetic but costs pixel snapping at 16px; for an engineering tool, stay on
    0/45/90.
12. **Cosmos** (cosmos.so). Six dots on a ring. The simplest mark on the page, and the reason it
    works at 16px is that each dot is a large fraction of the mark. Lesson: count the parts; fewer
    than about six at 16px.

## cosmos.so

Searches: [logo mark](https://www.cosmos.so/search/elements/logo%20mark),
[monogram](https://www.cosmos.so/search/elements/monogram),
[engineering logo](https://www.cosmos.so/search/elements/engineering%20logo),
[geometric logo](https://www.cosmos.so/search/elements/geometric%20logo),
[technical identity](https://www.cosmos.so/search/elements/technical%20identity).

What each search returned, and what was useful:

- **logo mark**: dominated by logo-sheet compilations (Hvnter's "logo marks" sheets, uploaded
  2024-2025). The sheet format is itself useful: a grid of marks at one size exposes which survive
  small. The marks that survived the thumbnail were solid silhouettes with one cut (a pixel-step "M"
  of three parallelograms; a 2x2 pixel cross). Detailed illustrative marks (animals, script) did not.
- **monogram**: mostly decorative serif ligatures for fashion and weddings (embossed, wax-seal,
  calligraphic). Not our register. One useful exception: a monogram shown on its construction grid,
  with the oval and the letter strokes snapped to the same grid lines; construction-on-grid is the
  honest way to present an engineering mark.
- **engineering logo**: the most relevant set. Teenage Engineering's heavy geometric "to" (a solid,
  near-pixel monogram that stays legible small); a rotor drawn as a 72° rotational pattern with its
  construction angles annotated; an "ITA" wordmark shown with its construction lines; a "Robial"
  wordmark with a gear replacing a letter (an example of what to avoid: literal mechanical props
  inside the wordmark read as clip art); an "S" built from circles on a visible grid. Common thread:
  the best engineering identities show their geometry rather than decorate it.
- **geometric logo**: classic modernist marks (rabbit and horse built from circles and squares; a
  2x2 checker "X"; a "K" from two triangles; Bill-Brandt-era "GL" pipes). The useful ones share a
  rule: every edge is on a grid or a circle centre, and there are at most four primitives.
- **technical identity**: brand systems more than marks (Design Operations Unit's field-manual
  layout with mono labels; an "OP-1" industrial bracketed wordmark; a route map with mono coordinate
  labels). Useful for the system around the mark (mono numerals, hairline rules), less for the mark.

## Rules taken into the Loadpath directions

1. Solid fills first. Strokes only when the stroke is at least 3 units on a 24 grid (2px at 16).
2. Few parts: at most five primitives; a mesh motif gets 2 or 3 elements across, not a fine grid.
3. Detail sits on a strong silhouette, so the 16px rendering can lose it and still read.
4. Stay on 0°/45°/90° and integer or half-unit coordinates so 16px and 32px snap to pixels.
5. Contour colour as solid bands with no gaps and no more than five bands; never fine lines.
6. No literal props in the wordmark; the wordmark is plain Inter.

## svgl.app (https://svgl.app/)

svgl is public and has an open JSON index (`https://api.svgl.app`, 685 entries on 2026-12-03). I
pulled the index, kept the AI, Devtool, Platform, Design, Hardware, IoT, Database, Hosting,
Compiler, Framework, IaC and related categories (279 marks), and laid them out at 40px and 16px on
graphite to judge them at title-bar size. Links go to each brand's site; svgl's page for any of
them is `https://svgl.app/?search=<name>`. Nothing was copied.

1. **Vercel** (vercel.com). One equilateral triangle. The whole concept (deploy, "up", a prism) in
   three vertices; at 16px it is the sharpest mark in the set, and the mono version is the mark. The
   bar for "one simple shape".
2. **Neon** (neon.com). A square N whose diagonal is cut out of a solid block, leaving an outline
   that reads as both N and a pipe. Negative space does the letter; holds at 16px because the
   counter is large. Mono is native.
3. **Replicate** (replicate.com). Three nested right-angle strokes stepping inward, like repeated
   copies. Even stroke weight about 1/7 of the height, square ends; at 16px the three strokes
   become a solid corner, so it degrades to an L-like block rather than to mush.
4. **Anthropic** (anthropic.com). An A and a backslash set as two flat slabs. Two primitives;
   meaning carried by the gap between them. Very small-size friendly.
5. **Terraform** (terraform.io). Four parallelograms in a staggered stack, two tones. Shows a
   concept (layers being built up) as a pure arrangement of identical cells; one-colour version
   keeps the stagger, so the tone is decoration, not structure.
6. **Supabase** (supabase.com). A lightning bolt split into two offset halves. One shape, one cut;
   the offset carries the idea of a connection. Reads at 16px.
7. **Netlify** (netlify.com). Nodes and short edges around an "n". A graph motif: good at 64px, but
   the short hairline edges vanish at 16px. Warning for any mesh/node direction: edges must be at
   least 2px at 16, or omitted.
8. **Render** (render.com). Two square blocks on a stepped diagonal: a minimal "r" and a sense of
   motion. Two primitives on a pixel grid, perfect at 16px.
9. **Paper** (paper.design). Two overlapping squares offset diagonally, the overlap in a second
   tone. Overlap as meaning, still clear in one colour as a stepped outline.
10. **Qdrant** (qdrant.tech). A hexagon with one wedge cut away, the cut forming a letter and a
    3D corner at once. Shows how a cutaway can imply a solid (relevant to a tetrahedron/element
    direction).
11. **Runframe** (runframe.io). Two blocky bracket shapes like registration marks. A frame made of
    corners; strong in mono. Echo of the fixture-bracket idea.
12. **Retain** (retain.so). A rounded square drawn with gaps at two corners, so the outline seems
    to be gripping something. Thick stroke (1/5 of size) means it survives 16px.
13. **PlanetScale** (planetscale.com). A circle split by a diagonal into a solid half and an empty
    half. Two regions, one diagonal: about as reduced as a mark can be.
14. **Kilo Code** and **OpenCode** (kilocode.ai, opencode.ai). Square-in-square pixel marks. Shows
    the agent-tool genre's current default (a terminal-like block); an agent hint for Loadpath
    should avoid this, since it reads as "another coding agent".
15. **Turbopack** (Next.js). A square inside an offset square with a gradient edge: colour as an
    energy cue on a mono structure, the same move as putting a stress gradient on a mono path.

What the best ones share: a concept becomes one silhouette with at most one cut or one offset
(Vercel, Neon, Supabase, PlanetScale); thickness is at least 1/6 of the mark, so 16px survives;
colour or a second tone is optional and the one-colour version is never a lesser mark.
