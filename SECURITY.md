# Security

Please report security problems privately, not in a public issue. Email tyler@graydyne.com with what you found, how to reproduce it and the version or commit you tested. You can also open a private security advisory on the repository.

You'll get a reply within a few working days. We'll agree a disclosure date with you once a fix is ready, and credit you unless you'd rather we didn't.

Loadpath is pre-release, so only the latest commit on `main` is supported.

In scope: the agent server and its token, the MCP and CLI interfaces, file handling (study files, STEP import, report export), and the desktop app.

An approval in Loadpath means the change was accepted in the Loadpath window. Agents, scripts and the command line can't approve. It isn't proof against a program running as you, which can edit a study file or drive the screen; [Who is acting](docs/ARCHITECTURE.md#who-is-acting) says exactly what an approval does and doesn't mean.
