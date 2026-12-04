# Windows manual test (about 10 minutes)

The Windows installer is built on a Mac and has never been run by its builders. This script is
how a person with a Windows 10 or 11 x64 PC tells us whether it works. Do the steps in order and
note the first one that fails, with a screenshot or the text it printed.

You need: `Loadpath-0.1.0-win.zip`, and the test part
[`examples/l-bracket.step`](../examples/l-bracket.step) from the repository, saved to your
Desktop. (The NSIS installer, `Loadpath Setup 0.1.0.exe`, is configured but was not built: see
the end of this file. If you have it instead, install it and use
`%LOCALAPPDATA%\Programs\Loadpath` wherever this script says `$app`.)

## 1. Unpack and start (2 minutes)

1. Right-click the zip, **Properties**, tick **Unblock** if it is shown, **OK**.
2. Extract it to `%LOCALAPPDATA%\Loadpath-test` (any folder works; that one keeps the paths
   below right).
3. Double-click `Loadpath.exe` in that folder. It is not signed, so Microsoft Defender
   SmartScreen may show "Windows protected your PC": click **More info**, check the publisher
   says "Unknown publisher", then **Run anyway**. This is expected until the app is
   code-signed.

Pass: Loadpath's window opens and shows its start screen.

In PowerShell, for the steps below:

```powershell
$app = "$env:LOCALAPPDATA\Loadpath-test"
```

## 2. The bundled tools run (2 minutes)

Open PowerShell and run:

```powershell
$t = "$app\resources\tools"
& "$t\Library\bin\ccx.exe" -v
& "$t\Library\bin\gmsh.exe" --version
& "$t\python.exe" -I -c "import numpy, gmsh; print(gmsh.__version__, numpy.__version__)"
```

Pass: `ccx` prints `Version 2.24`, `gmsh` prints `4.15.2`, and Python prints `4.15.2` and a
numpy version. A dialog about a missing DLL (for example `openblas.dll` or `libgfortran-5.dll`)
is a fail: note its name.

## 3. Import, mesh and solve (3 minutes)

1. In Loadpath, import `l-bracket.step` from your Desktop.
2. Fix one end and load the other, as you would in any study (or ask an agent to set it up).
3. Run the study.

Pass: the part shows its faces, meshing finishes, and the run finishes with a safety factor and
a stress plot. Note how long the solve took; the Windows build has no PaStiX solver, so large
studies are slower than on a Mac (see "What is not on Windows" below).

## 4. A folder with an accent in its name (1 minute)

1. Make a folder `C:\Users\<you>\Desktop\Pièce José` and copy `l-bracket.step` into it.
2. Import it from there and run the study again.

Pass: same result as step 3. A "No file at ..." error with garbled letters is a fail.

## 5. Stopping kills every tool (1 minute)

1. Start a run, and while it says it is meshing or solving, quit Loadpath (close the window).
2. Open Task Manager, Details tab, and sort by name.

Pass: no `ccx.exe`, `gmsh.exe` or `python.exe` from Loadpath is left running (check the
"Command line" column if you have other Pythons).

## 6. The agent token is private (1 minute)

1. In Loadpath's menu, turn on **Let AI Agents Connect**.
2. In PowerShell:

```powershell
icacls "$env:APPDATA\Loadpath\agent-token-7878"
```

Pass: exactly one entry is listed, your own account (for example `DESKTOP-1234\you:(F)`), and
no `(I)` (inherited) entries, no `Users`, no `Everyone`.

## 7. Licences are installed (30 seconds)

```powershell
dir "$app\resources\licenses"
dir "$app\resources\tools\licenses" | Measure-Object
```

Pass: the first folder holds `THIRD-PARTY-LICENSES.txt`, `SOURCE-OFFER.txt`, `NOTICE`,
`LICENSE-MIT` and `LICENSE-APACHE`; the second has about 55 entries.

## 8. Clean up (30 seconds)

Quit Loadpath and delete `$app`. Your studies in `Documents\Loadpath` stay. (With the NSIS
installer: Settings, Apps, Loadpath, Uninstall, and check `%LOCALAPPDATA%\Programs\Loadpath` is
gone.)

## What is not on Windows

- **PaStiX.** conda-forge has no Windows build of PaStiX (`libpastix` exists for linux-64 only),
  so the Windows installer ships conda-forge's CalculiX with SPOOLES and the iterative solvers.
  Studies near the 200k-element target solve several times slower than with the PaStiX build
  on macOS.
- **Code signing.** `Loadpath.exe` (and the NSIS installer) are unsigned, hence the
  SmartScreen warning in step 1. Signing needs a code-signing certificate the project does not
  have yet.
- **The NSIS installer on an Apple-silicon Mac.** electron-builder's `makensis` for macOS is an
  x86_64 binary; without Rosetta 2 it cannot start (`spawn ... -86`), so only the zip target
  was built. `softwareupdate --install-rosetta` on the build Mac, then
  `electron-builder --win nsis --x64`, builds it; nothing else changes.

## Report

Send the step number that failed (or "all passed"), your Windows version (`winver`), and for
step 3 the solve time.
