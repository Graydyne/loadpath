import { describe, expect, it } from "vitest"
import { keepPythonFile, toolLayout } from "../src/layout.ts"

describe("keepPythonFile", () => {
  const mac = toolLayout("osx-arm64")
  const win = toolLayout("win-64")
  const keep = (rel: string) => keepPythonFile(mac, rel)

  it("keeps the stdlib, numpy and gmsh.py", () => {
    for (const rel of [
      "lib/python3.12/os.py",
      "lib/python3.12/encodings/utf_8.py",
      "lib/python3.12/lib-dynload/_ctypes.cpython-312-darwin.so",
      "lib/python3.12/site-packages/gmsh.py",
      "lib/python3.12/site-packages/numpy/__init__.py",
      "lib/python3.12/site-packages/numpy/_core/_multiarray_umath.cpython-312-darwin.so",
    ]) {
      expect(keep(rel), rel).toBe(true)
    }
  })

  it("drops tests, GUIs, installers, headers, stubs and other site-packages", () => {
    for (const rel of [
      "lib/python3.12/test/test_os.py",
      "lib/python3.12/site-packages/numpy/linalg/tests/test_linalg.py",
      "lib/python3.12/tkinter/__init__.py",
      "lib/python3.12/ensurepip/__init__.py",
      "lib/python3.12/config-3.12-darwin/libpython3.12.a",
      "lib/python3.12/__pycache__/os.cpython-312.pyc",
      "lib/python3.12/lib-dynload/_tkinter.cpython-312-darwin.so",
      "lib/python3.12/lib-dynload/_ssl.cpython-312-darwin.so",
      "lib/python3.12/lib-dynload/_testcapi.cpython-312-darwin.so",
      "lib/python3.12/site-packages/pip/__init__.py",
      "lib/python3.12/site-packages/numpy/f2py/__init__.py",
      "lib/python3.12/site-packages/numpy/_core/include/numpy/ndarrayobject.h",
      "lib/python3.12/site-packages/numpy/__init__.pyi",
      "lib/libgmsh.4.15.dylib",
    ]) {
      expect(keep(rel), rel).toBe(false)
    }
  })

  it("applies the same rules to the Windows layout", () => {
    expect(keepPythonFile(win, "Lib/os.py")).toBe(true)
    expect(keepPythonFile(win, "DLLs/_ctypes.pyd")).toBe(true)
    expect(keepPythonFile(win, "DLLs/_sqlite3.pyd")).toBe(false)
    expect(keepPythonFile(win, "Lib/site-packages/setuptools/__init__.py")).toBe(false)
  })
})
