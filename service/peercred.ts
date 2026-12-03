/** SO_PEERCRED on Linux Unix sockets via bun:ffi. */
import { dlopen, FFIType, ptr } from 'bun:ffi';
import type net from 'node:net';

const SOL_SOCKET = 1;
const SO_PEERCRED = 17;

type GetSockOpt = (
  fd: number,
  level: number,
  name: number,
  val: ReturnType<typeof ptr>,
  len: ReturnType<typeof ptr>,
) => number;
let getsockopt: GetSockOpt | null = null;

function load() {
  if (getsockopt || process.platform !== 'linux') return getsockopt;
  const lib = dlopen('libc.so.6', {
    getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  });
  getsockopt = lib.symbols.getsockopt as unknown as GetSockOpt;
  return getsockopt;
}

export interface PeerCred {
  pid: number;
  uid: number;
  gid: number;
}

/** Kernel-reported credentials of the connected peer, or null when unavailable. */
export function peerCred(socket: net.Socket): PeerCred | null {
  const fd = (socket as unknown as { _handle?: { fd?: number } })._handle?.fd;
  const fn = load();
  if (typeof fd !== 'number' || fd < 0 || !fn) return null;
  const buf = new Int32Array(3);
  const len = new Uint32Array([12]);
  if (fn(fd, SOL_SOCKET, SO_PEERCRED, ptr(buf), ptr(len)) !== 0 || len[0] !== 12) return null;
  return { pid: buf[0]!, uid: buf[1]!, gid: buf[2]! };
}
