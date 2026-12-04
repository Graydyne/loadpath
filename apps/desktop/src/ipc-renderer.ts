import type {
  IpcArg,
  IpcKindOf,
  IpcName,
  RendererCall,
  RendererCalls,
} from "@loadpath/contracts/desktop"
import { DESKTOP_CHANNELS } from "@loadpath/contracts/desktop-channels"
import type { IpcRenderer } from "electron"

/*
 * The preload's side of the desktop IPC. It only forwards: main decodes arguments and the web
 * bridge decodes replies, so this imports the schema-free channel table and no effect code (a
 * test checks the preload bundle).
 */

type RendererIpc = Pick<IpcRenderer, "sendSync" | "invoke" | "send" | "on" | "off">

const callsFor = <A>(ipc: RendererIpc, channel: string): RendererCalls<A> => ({
  sync: () => ipc.sendSync(channel),
  invoke: (...args) => ipc.invoke(channel, ...args),
  send: (...args) => ipc.send(channel, ...args),
  push: (listener) => {
    const handler = (_event: unknown, value: unknown) => listener(value)
    ipc.on(channel, handler)
    return () => {
      ipc.off(channel, handler)
    }
  },
})

/** The preload's function for one entry. */
export const exposer =
  (ipc: RendererIpc) =>
  <N extends IpcName>(name: N): RendererCall<N> => {
    const entry: (typeof DESKTOP_CHANNELS)[N] = DESKTOP_CHANNELS[name]
    const kind: IpcKindOf<N> = entry.kind
    return callsFor<IpcArg<N>>(ipc, entry.channel)[kind]
  }
