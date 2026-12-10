# Windows manual test (about 15 minutes)

The Windows installer is built on a Mac, in an emulated x86-64 Linux container, and has been run
only under Wine there ([PLATFORMS.md](PLATFORMS.md) says exactly what ran). This script is how a
person with a Windows 10 or 11 x64 PC tells us whether it works on Windows itself. Do the steps in
order and note the first one that fails, with a screenshot or the text it printed.

You need `Loadpath-Setup-<version>-x64.exe` (the installer) and
`Loadpath-<version>-x64-portable.exe` (the same app as one file), and the test part
[`examples/l-bracket.step`](../examples/l-bracket.step) from the repository, saved to your Desktop.

## 1. Install and start (2 minutes)

1. Double-click `Loadpath-Setup-<version>-x64.exe`. It is not signed, so Microsoft Defender
   SmartScreen shows "Windows protected your PC": click **More info**, check the publisher says
   "Unknown publisher", then **Run anyway**. This is expected until the app is code-signed.
2. It installs for you alone, with no administrator prompt, and starts Loadpath.

Pass: Loadpath's window opens and shows its start screen, and the app is in
`%LOCALAPPDATA%\Programs\loadpath`.

In PowerShell, for the steps below:

```powershell
$app = "$env:LOCALAPPDATA\Programs\loadpath"
```

## 2. The bundled tools run (2 minutes)

```powershell
$t = "$app\resources\tools"
& "$t\Library\bin\ccx.exe" -v
& "$t\Library\bin\gmsh.exe" --version
& "$t\python.exe" -I -c "import numpy, gmsh; print(gmsh.__version__, numpy.__version__)"
& "$app\resources\cli\loadpath.cmd" doctor
```

Pass: `ccx` prints `Version 2.24`, `gmsh` prints `4.15.2`, Python prints `4.15.2` and a numpy
version, and `doctor` passes ccx, gmsh and python. A dialog about a missing DLL (for example
`openblas.dll` or `libgfortran-5.dll`) is a fail: note its name.

## 3. Solve the samples (3 minutes)

1. In Loadpath, open the L-bracket sample, fix the two bolt holes, load the top face with 500 N
   downwards (or ask an agent to set it up), and run it. Then open the robot arm link sample and
   run it as it comes.
2. Import `l-bracket.step` from your Desktop and run it the same way.

Pass: meshing finishes and each run finishes with a verdict and a stress plot. The L-bracket's
safety factor reads 4.44 and the robot arm link's 3.72 (1 % either way is fine). Note how long
each solve took: Windows has no PaStiX solver, so it uses SPOOLES ("What is not on Windows").

## 4. A folder with an accent and a space in its name (1 minute)

1. Make a folder `C:\Users\<you>\Desktop\Pièce José` and copy `l-bracket.step` into it.
2. Import it from there, run it, save the study there, and export the report (HTML) there.

Pass: the same result as step 3, and the study and report files appear in that folder. A "No
file at ..." error with garbled letters is a fail.

## 5. Stopping kills every tool (2 minutes)

1. Start a run, and while it says it is meshing or solving, press Stop.
2. Start another, and while it solves, quit Loadpath (close the window).
3. Open Task Manager, Details tab, and sort by name.

Pass: both runs stop within a few seconds, and no `ccx.exe`, `gmsh.exe` or `python.exe` from
Loadpath is left running (check the "Command line" column if you have other Pythons).

## 6. The agent token is private (1 minute)

1. Open Loadpath (it opens the agent server at launch).
2. In PowerShell:

```powershell
icacls "$env:APPDATA\Loadpath\agent-token-7878"
```

Pass: exactly one entry is listed, your own account (for example `DESKTOP-1234\you:(F)`), and
no `(I)` (inherited) entries, no `Users`, no `Everyone`.

## 7. An AI agent connects (3 minutes; needs Claude Desktop, Cursor or Claude Code)

1. In Loadpath, click **Connect an agent** and **Connect** next to your agent.
2. Open its config (Claude Desktop: `%APPDATA%\Claude\claude_desktop_config.json`; Cursor:
   `%USERPROFILE%\.cursor\mcp.json`) and find the `loadpath` entry.
3. Restart the agent and ask it "List the Loadpath tools you have", then "Open the L-bracket
   sample in Loadpath".

Pass: the entry reads `"command": "cmd"` with `"args": ["/d", "/c", "<...>\\loadpath.cmd",
"mcp"]`, the agent lists tools such as study_run, and the sample opens in the Loadpath window.
If you installed Claude Desktop from the Microsoft Store, say so: it may read its config from
another folder.

## 8. The portable app (1 minute)

1. Quit Loadpath. Double-click `Loadpath-<version>-x64-portable.exe` (SmartScreen as in step 1).
2. Open the L-bracket sample and run it, then click **Connect an agent** and **Connect**.

Pass: the run gives the same verdict as step 3, and Connect refuses, saying the portable app
unpacks itself into a new temporary folder (an agent's config naming it would break).

## 9. Licences are installed (30 seconds)

```powershell
dir "$app\resources\licenses"
dir "$app\resources\tools\licenses" | Measure-Object
```

Pass: the first folder holds `THIRD-PARTY-LICENSES.txt`, `SOURCE-OFFER.txt`, `NOTICE`,
`LICENSE-MIT` and `LICENSE-APACHE`; the second has about 55 entries.

## 10. Uninstall (30 seconds)

Quit Loadpath. Settings, Apps, Loadpath, Uninstall.

Pass: `%LOCALAPPDATA%\Programs\loadpath` is gone. Your studies in `Documents\Loadpath` stay.

## What is not on Windows

- **PaStiX.** conda-forge has no Windows build of PaStiX (`libpastix` exists for linux-64 only),
  so the Windows installer ships conda-forge's CalculiX with SPOOLES and the iterative solvers.
  Studies near the 200k-element target solve several times slower than with the PaStiX build
  on macOS and Linux.
- **Code signing.** The installer and the portable app are unsigned, hence the SmartScreen
  warning in step 1. Signing needs a code-signing certificate (Microsoft Artifact Signing,
  docs/specs/DECISIONS.md) the project does not have yet.
- **Updates.** The Windows build does not update itself yet: install the next version over it.
- **The `loadpath` command on PATH.** There is no Install Command Line Tool on Windows yet; the
  command is `%LOCALAPPDATA%\Programs\loadpath\resources\cli\loadpath.cmd`, and Connect writes
  it into agents' configs for you.

## Report

Send the step number that failed (or "all passed"), your Windows version (`winver`), and for
step 3 the solve times.
