import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { IpcArgs, IpcChannel, IpcReply } from '../../shared/ipcContract'

/** A channel's payload and result must match the preload bridge's contract. */
export function handle<C extends IpcChannel>(
  channel: C,
  listener: (event: IpcMainInvokeEvent, ...args: IpcArgs<C>) => IpcReply<C> | Promise<IpcReply<C>>
): void {
  ipcMain.handle(channel, listener)
}
