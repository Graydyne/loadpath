/*
 * The .deb's maintainer scripts: electron-builder's own (they link the app into /usr/bin, set up
 * Chromium's sandbox and AppArmor), each with Loadpath's lines added at the end, which put the
 * `loadpath` command (cli-launcher.ts) on every user's PATH and take it away again. dist.ts
 * writes them for each Linux build from the electron-builder it runs, so its fixes are kept.
 *
 * The link is made only where nothing else is called loadpath, and removed only while it still
 * points into this app. Upgrading runs the old package's after-remove, then the new one's
 * after-install, so the command is back once the upgrade ends.
 */
import { CLI_DIR } from "./cli-launcher.ts"

/** Where the command goes; electron-builder's templates fill in `${sanitizedProductName}`. */
export const DEB_COMMAND_LINK = "/usr/bin/loadpath"
const LAUNCHER = `/opt/\${sanitizedProductName}/resources/${CLI_DIR}/loadpath`

const ADD = `
# Loadpath: the loadpath command, for terminals and AI agents (packaging/src/deb-scripts.ts).
if [ ! -e '${DEB_COMMAND_LINK}' ] && [ ! -L '${DEB_COMMAND_LINK}' ]; then
  ln -s '${LAUNCHER}' '${DEB_COMMAND_LINK}'
fi
`

const REMOVE = `
# Loadpath: remove the loadpath command while it is still this app's (packaging/src/deb-scripts.ts).
if [ "$(readlink '${DEB_COMMAND_LINK}' 2>/dev/null)" = '${LAUNCHER}' ]; then
  rm -f '${DEB_COMMAND_LINK}'
fi
`

/** electron-builder's after-install and after-remove templates, with Loadpath's lines added. */
export const debScripts = (templates: {
  readonly afterInstall: string
  readonly afterRemove: string
}): { readonly afterInstall: string; readonly afterRemove: string } => ({
  afterInstall: `${templates.afterInstall.trimEnd()}\n${ADD}`,
  afterRemove: `${templates.afterRemove.trimEnd()}\n${REMOVE}`,
})
