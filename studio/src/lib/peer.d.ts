// Types for peer.js (plain JavaScript so Node shares it with the page).
export const RELAY: string;
export const ICE: { urls: string }[];
export function makeCode(): string;
export function normCode(c: unknown): string;

export type Args = Record<string, unknown>;
export type Handler = (args: Args, peer: Peer) => unknown;

export class Peer extends EventTarget {
  constructor(channel: RTCDataChannel, pc: RTCPeerConnection, label: string);
  static bytes(u8: Uint8Array | ArrayBuffer): { $bytes: string };
  static unbytes(x: unknown): unknown;
  readonly open: boolean;
  readonly label: string;
  handle(name: string, fn: Handler): this;
  call(name: string, args?: Args, timeoutMs?: number): Promise<unknown>;
  note(type: string, detail?: Args): void;
  close(): void;
}

type Common = { RTC?: typeof RTCPeerConnection; WS?: typeof WebSocket; relay?: string; onStatus?: (s: string) => void };
export function offer(code: string, opts?: Common & { timeoutMs?: number; signal?: AbortSignal }): Promise<Peer>;
export function answer(code: string, opts?: Common & { name?: string; onPeer?: (p: Peer) => void }): Promise<{ close: () => void }>;
