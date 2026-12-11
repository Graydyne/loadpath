"""Write press variants of the product's Hertz sphere deck and read their results.

usage: python3 variants.py write <name> ; python3 variants.py read <name>
"""
import json, math, re, sys, pathlib

HERE = pathlib.Path(__file__).parent
import os
BASE = (HERE / os.environ.get("PRESS_BASE", "base.inp")).read_text().split("\n")
STEP = next(i for i, l in enumerate(BASE) if l.startswith("*STEP"))
MODEL = BASE[:STEP]
CLOAD_START = STEP + 5  # *CLOAD
CLOAD_END = next(i for i in range(CLOAD_START + 1, len(BASE)) if BASE[i].startswith("*"))
CLOAD = BASE[CLOAD_START:CLOAD_END]
TOP = sorted({int(l.split(",")[0]) for l in CLOAD[1:]})
SPRING_NODES = [9, 10, 27069]
K_SPRING = 7.27461339179
NNODES = max(int(l.split(",")[0]) for l in MODEL if re.match(r"^\d+, [-0-9.]", l) and l.count(",") == 3)
STEP_HEAD = ["*STEP, INC=200", "*STATIC, SOLVER=SPOOLES", "0.1, 1., 1.e-5, 0.25", "*CONTROLS, PARAMETERS=CONTACT", ", 0."]


def nset(name, ids):
    out = [f"*NSET, NSET={name}"]
    for i in range(0, len(ids), 10):
        out.append(", ".join(str(n) for n in ids[i : i + 10]) + ",")
    return out


def outputs(extra=()):
    return [
        "*NODE FILE, FREQUENCY=1000", "U",
        "*NODE PRINT, NSET=NTOP, FREQUENCY=1000", "U",
        "*NODE PRINT, NSET=NSPR, FREQUENCY=1000", "U",
        "*NODE PRINT, NSET=NR1, TOTALS=ONLY, FREQUENCY=1000", "RF",
        "*CONTACT FILE, FREQUENCY=1000", "CSTR, CDIS",
        "*CONTACT PRINT, SLAVE=C1S, MASTER=C1M, FREQUENCY=1000", "CF",
        *extra,
    ]


def grounded_model(k=K_SPRING):
    """Model with the SPRING1 stabilisers replaced by SPRING2 to ground nodes held by *BOUNDARY."""
    out, skip = [], False
    for line in MODEL:
        if line.startswith("*ELEMENT, TYPE=SPRING1") or line.startswith("*SPRING,"):
            skip = True
            continue
        if skip and line.startswith("*") :
            skip = False
        if skip:
            continue
        out.append(line)
    # ground nodes at the spring nodes' places
    coords = {}
    for l in MODEL:
        m = re.match(r"^(\d+), (\S+), (\S+), (\S+)$", l)
        if m and int(m.group(1)) in SPRING_NODES and int(m.group(1)) not in coords and "." in l:
            coords[int(m.group(1))] = l.split(", ")[1:]
    ground = {n: NNODES + 1 + i for i, n in enumerate(SPRING_NODES)}
    bnd = out.index("*BOUNDARY")
    add = ["*NODE, NSET=NGRD"] + [f"{ground[n]}, {', '.join(coords[n])}" for n in SPRING_NODES]
    eid = 17140
    for dof in (1, 2, 3):
        add.append(f"*ELEMENT, TYPE=SPRING2, ELSET=STABD{dof}")
        for n in SPRING_NODES:
            add.append(f"{eid}, {n}, {ground[n]}")
            eid += 1
        add += [f"*SPRING, ELSET=STABD{dof}", f"{dof}, {dof}", f"{k:.11e}"]
    add += nset("NTOP", TOP) + nset("NSPR", SPRING_NODES)
    add += ["*BOUNDARY", "NGRD, 1, 3, 0."]
    return out[:bnd] + add + out[bnd:]


def plain_model():
    bnd = MODEL.index("*BOUNDARY")
    return MODEL[:bnd] + nset("NTOP", TOP) + nset("NSPR", SPRING_NODES) + MODEL[bnd:]


def supports_lines():
    bnd = MODEL.index("*BOUNDARY")
    end = next((i for i in range(bnd + 1, len(MODEL)) if MODEL[i].startswith("*")), len(MODEL))
    return MODEL[bnd:end]


CURVED_ONLY = [False]


def facing_only(lines):
    """Keep only master faces on z = 0 and slave faces below z = 2."""
    nodes, els = {}, {}
    sec = ""
    for l in lines:
        if l.startswith("*"):
            sec = l
            continue
        if sec.startswith("*NODE, NSET=NALL"):
            p = l.split(","); nodes[int(p[0])] = tuple(map(float, p[1:]))
        elif sec.startswith("*ELEMENT, TYPE=C3D10"):
            p = list(map(int, l.split(","))); els[p[0]] = p[1:]
    F = {1: (0, 1, 2), 2: (0, 3, 1), 3: (1, 3, 2), 4: (2, 3, 0)}
    out, cur = [], None
    for l in lines:
        if l.startswith("*"):
            cur = "C1M" if l.startswith("*SURFACE, NAME=C1M") else "C1S" if l.startswith("*SURFACE, NAME=C1S") else None
            out.append(l)
            continue
        if cur is not None:
            e, f = l.split(",")
            zs = [nodes[els[int(e)][i]][2] for i in F[int(f.strip()[1:])]]
            if cur == "C1M" and max(abs(z) for z in zs) > 1e-9:
                continue
            if cur == "C1S" and max(zs) > 2:
                continue
            if cur == "C1S" and CURVED_ONLY[0]:
                ps = [nodes[els[int(e)][i]] for i in F[int(f.strip()[1:])]]
                if any(abs(math.dist(q, (0, 0, 20)) - 20) > 1e-4 for q in ps):
                    continue
        out.append(l)
    return out


def write(name):
    kind, *args = name.split("_")
    if kind == "base":  # the product's deck, one step
        lines = plain_model() + STEP_HEAD + CLOAD + outputs() + ["*END STEP"]
    elif kind in ("gkeep", "gback"):  # (a) spring grounds pressed by d mm, then kept / returned
        d = float(args[0])
        k = K_SPRING * (float(args[1]) if len(args) > 1 else 1.0)
        lines = grounded_model(k)
        lines += STEP_HEAD + ["*BOUNDARY", f"NGRD, 3, 3, {-d}"] + outputs(("*NODE PRINT, NSET=NGRD, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
        lines += STEP_HEAD + (["*BOUNDARY", "NGRD, 3, 3, 0."] if kind == "gback" else []) + CLOAD
        lines += outputs(("*NODE PRINT, NSET=NGRD, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
    elif kind == "face":  # (b) the loaded face pressed by d mm, released with OP=NEW
        d = float(args[0])
        lines = plain_model()
        lines += STEP_HEAD + ["*BOUNDARY", f"NTOP, 3, 3, {-d}"] + outputs(("*NODE PRINT, NSET=NTOP, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
        sup = supports_lines()
        lines += STEP_HEAD + ["*BOUNDARY, OP=NEW"] + sup[1:] + CLOAD
        lines += outputs(("*NODE PRINT, NSET=NTOP, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
    elif kind in ("swap", "facing"):  # (a) with the pair's slave and master swapped / master cut to z = 0
        d = float(args[0])
        lines = grounded_model()
        if kind == "swap":
            lines = [("C1M, C1S" if l == "C1S, C1M" else l) for l in lines]
        else:
            lines = facing_only(lines)
        lines += STEP_HEAD + ["*BOUNDARY", f"NGRD, 3, 3, {-d}"] + outputs(("*NODE PRINT, NSET=NGRD, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
        lines += STEP_HEAD + CLOAD + outputs(("*NODE PRINT, NSET=NGRD, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
    elif kind == "curved":  # facing faces only: the block top as master, the sphere's curved face as slave
        d = float(args[0])
        CURVED_ONLY[0] = True
        lines = facing_only(grounded_model())
        if d > 0:
            lines += STEP_HEAD + ["*BOUNDARY", f"NGRD, 3, 3, {-d}"] + outputs(("*NODE PRINT, NSET=NGRD, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
        lines += STEP_HEAD + CLOAD + outputs(("*NODE PRINT, NSET=NGRD, TOTALS=ONLY, FREQUENCY=1000", "RF")) + ["*END STEP"]
    elif kind == "cm":
        return
    else:
        raise SystemExit(name)
    d = HERE / "runs" / name
    d.mkdir(parents=True, exist_ok=True)
    (d / "job.inp").write_text("\n".join(lines) + "\n")


def blocks(dat):
    """Every printed block: (title, time, numeric rows)."""
    out, cur = [], None
    num = re.compile(r"^[-+]?(\d+\.?\d*|\.\d+)([eE]?[-+]\d+)?$|^[-+]?nan$", re.I)
    for line in dat.split("\n"):
        m = re.match(r"^\s*(.+?) and time\s+(\S+)", line)
        if m:
            cur = (m.group(1).strip(), float(m.group(2)), [])
            out.append(cur)
            continue
        w = line.split()
        if cur is not None and w and all(num.match(x) for x in w):
            cur[2].append([float(re.sub(r"(\d)([+-]\d{3})$", r"\1E\2", x)) for x in w])
    return out


def last_contact(frd):
    best, cur, inside = None, None, False
    for line in frd.split("\n"):
        if line.startswith(" -4"):
            inside = line[3:].split()[0] == "CONTACT"
            if inside:
                cur = []
                best = cur
            continue
        if line.startswith(" -3"):
            inside = False
            continue
        if inside and line.startswith(" -1"):
            cur.append(float(line[13 + 36 : 25 + 36].replace("E", "e")))
    return best or []


def read(name):
    d = HERE / "runs" / name
    dat = (d / "job.dat").read_text()
    out = {"name": name}
    for title, t, rows in blocks(dat):
        key = f"{t:g}"
        if title.startswith("statistics for slave set"):
            area, normal, shear = rows[-1][:3]
            out[f"area@{key}"] = area
            out[f"normal@{key}"] = -normal
        elif title.startswith("displacements (vx,vy,vz) for set NTOP"):
            out[f"approach@{key}"] = -sum(r[3] for r in rows) / len(rows)
        elif title.startswith("total force (fx,fy,fz) for set NGRD"):
            out[f"springs@{key}"] = math.sqrt(sum(v * v for v in rows[0]))
        elif title.startswith("total force (fx,fy,fz) for set NTOP"):
            out[f"press@{key}"] = rows[0][2]
        elif title.startswith("displacements (vx,vy,vz) for set NSPR"):
            out[f"springU@{key}"] = rows
    p = last_contact((d / "job.frd").read_text())
    out["peak"] = max(p) if p else None
    sta = (d / "job.sta").read_text().split("\n")
    out["increments"] = sum(1 for l in sta if re.match(r"^\s+\d+\s+\d+\s+\d+\s", l))
    log = (d / "job.log").read_text() if (d / "job.log").exists() else ""
    counts = re.findall(r"Number of contact spring elements=\s*(\d+)", log)
    out["contactCounts"] = counts[-6:]
    print(json.dumps(out, indent=None))


if __name__ == "__main__":
    {"write": write, "read": read}[sys.argv[1]](sys.argv[2])
