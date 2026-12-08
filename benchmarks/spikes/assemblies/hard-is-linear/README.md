# hard-is-linear

Spec 05 never writes `PRESSURE-OVERCLOSURE=HARD` because ccx turns it into LINEAR.

**Deck.** The s2s-c3d10 press with `*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=HARD`.

**Result: pass** (both builds, 0.5 to 0.8 s). The log says:

```text
*WARNING reading *SURFACE BEHAVIOR: hard
         behavior is by default reduced to
         linear behavior
*WARNING reading *SURFACE BEHAVIOR: K must
         be strictly positive
```

The second warning is new to the spec: HARD has no slope, so ccx also falls back to a default
K (the top displacement shows almost no overlap: −9.5333e-4 mm against −9.5238e-4 for no overlap at
all). Both lines are what Loadpath's log reader should treat as a changed model if HARD ever
appears in a deck.
