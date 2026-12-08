import {
  DESKTOP_IPC,
  type IpcArg,
  type IpcKindOf,
  type IpcNameOf,
  type IpcReply,
} from "@loadpath/contracts/desktop"
import type { WebContents } from "electron"
import { Option, Schema } from "effect"

/*
 * Main's side of the DESKTOP_IPC table (@loadpath/contracts/desktop): it checks the sender and
 * decodes every argument before a handler runs. The preload's side is ipc-renderer.ts.
 */

type Handler<N extends IpcNameOf<"sync" | "invoke" | "send">, E> = (
  arg: IpcArg<N>,
  event: E,
) => IpcKindOf<N> extends "send" ? void : IpcReply<N> | Promise<IpcReply<N>>

export interface IpcMainSide<E> {
  /** Serve one entry. A sender outside the renderer or a malformed argument gets null. */
  readonly handle: <N extends IpcNameOf<"sync" | "invoke" | "send">>(
    name: N,
    handler: Handler<N, E>,
  ) => void
}

/**
 * What main's side uses of ipcMain, generic in its events: Electron's ipcMain passes
 * IpcMainInvokeEvent and IpcMainEvent, a test's stand-in its own.
 */
export interface IpcMainLike<Invoke, Send extends { returnValue?: unknown }> {
  readonly handle: (channel: string, listener: (event: Invoke, raw: unknown) => unknown) => void
  readonly on: (channel: string, listener: (event: Send, raw: unknown) => void) => unknown
}

export const ipcMainSide = <Invoke, Send extends { returnValue?: unknown }>(
  ipcMain: IpcMainLike<Invoke, Send>,
  fromRenderer: (event: Invoke | Send) => boolean,
): IpcMainSide<Invoke | Send> => ({
  handle: (name, handler) => {
    const { channel, kind, arg, reply } = DESKTOP_IPC[name]
    const decode = Schema.decodeUnknownOption(arg)
    const encode = Schema.encodeUnknownSync(reply)
    const accept = (event: Invoke | Send, raw: unknown) =>
      fromRenderer(event) ? decode(raw) : Option.none()
    if (kind === "invoke") {
      ipcMain.handle(channel, async (event, raw: unknown) => {
        const input = accept(event, raw)
        return Option.isSome(input) ? encode(await handler(input.value, event)) : null
      })
    } else {
      ipcMain.on(channel, (event, raw: unknown) => {
        const input = accept(event, raw)
        const result = Option.isSome(input) ? handler(input.value, event) : null
        if (kind === "sync") event.returnValue = result === null ? null : encode(result)
      })
    }
  },
})

/** Main → renderer. */
export const push = <N extends IpcNameOf<"push">>(
  target: Pick<WebContents, "send">,
  name: N,
  value: IpcArg<N>,
) => {
  const { channel, arg } = DESKTOP_IPC[name]
  target.send(channel, Schema.encodeUnknownSync(arg)(value))
}
