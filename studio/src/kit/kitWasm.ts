// A Kit design as a .kit.wasm, and sending it to a Kit over Bluetooth (Chrome / Edge: Web Bluetooth).
// Same idea as the NC28's .skin.wasm: a valid WebAssembly module that is only a container. Its one data
// segment holds "DBKKIT01" | u32 LE json length | u32 LE CRC-32 | design JSON. The Kit never runs it:
// its screen engine (kit_engine in esp32c3-pm25-monitor) checks the CRC, keeps the design and draws it.
import type { KitDesign } from "./model";

const T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = T[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const leb = (n: number) => { const o: number[] = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; o.push(b); } while (n); return o; };
const cat = (...p: (Uint8Array | number[])[]) => { const o = new Uint8Array(p.reduce((a, x) => a + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const sec = (id: number, body: Uint8Array) => cat([id], leb(body.length), body);

export function kitWasm(d: KitDesign): Uint8Array {
  const js = new TextEncoder().encode(JSON.stringify(d));
  const head = new DataView(new ArrayBuffer(8));
  head.setUint32(0, js.length, true); head.setUint32(4, crc32(js), true);
  const payload = cat(new TextEncoder().encode("DBKKIT01"), new Uint8Array(head.buffer), js);
  const name = new TextEncoder().encode("dustboy-kit-design"), label = new TextEncoder().encode((d.name || "design").slice(0, 64));
  return cat([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    sec(5, new Uint8Array([1, 0, ...leb(Math.max(1, Math.ceil(payload.length / 65536)))])),
    sec(11, cat([1, 0, 0x41, 0, 0x0b], leb(payload.length), payload)),
    sec(0, cat(leb(name.length), name, label)));
}

export const KIT_SVC = "d8b70020-5b1e-4c3a-9f2e-00d0b0000001";
const CTRL = "d8b70021-5b1e-4c3a-9f2e-00d0b0000001", DATA = "d8b70022-5b1e-4c3a-9f2e-00d0b0000001", STAT = "d8b70023-5b1e-4c3a-9f2e-00d0b0000001";
type Bt = { requestDevice(o: unknown): Promise<{ name?: string; gatt: { connect(): Promise<Gatt>; disconnect(): void } }> };
type Chr = { writeValueWithResponse(b: BufferSource): Promise<void>; writeValueWithoutResponse(b: BufferSource): Promise<void>; readValue(): Promise<DataView> };
type Gatt = { getPrimaryService(u: string): Promise<{ getCharacteristic(u: string): Promise<Chr> }>; disconnect(): void };
export const hasBluetooth = () => typeof navigator !== "undefined" && "bluetooth" in navigator;

/** Ask the person to pick a Kit, send the file (or "CLEAR"), return the Kit's status line. */
export async function sendToKit(file: Uint8Array | "CLEAR", pass: string, log: (s: string) => void): Promise<string> {
  const bt = (navigator as unknown as { bluetooth: Bt }).bluetooth;
  const dev = await bt.requestDevice({ filters: [{ namePrefix: "DBK" }, { namePrefix: "dbk" }], optionalServices: [KIT_SVC] });
  log(`connecting to ${dev.name ?? "the kit"}…`);
  const g = await dev.gatt.connect();
  try {
    const s = await g.getPrimaryService(KIT_SVC);
    const [ctrl, data, stat] = await Promise.all([s.getCharacteristic(CTRL), s.getCharacteristic(DATA), s.getCharacteristic(STAT)]);
    const enc = (t: string) => new TextEncoder().encode(t);
    if (file === "CLEAR") await ctrl.writeValueWithResponse(enc(`CLEAR ${pass}`));
    else {
      const t0 = performance.now();
      await ctrl.writeValueWithResponse(enc(`BEGIN ${file.length} ${crc32(file).toString(16).padStart(8, "0")} ${pass}`));
      for (let i = 0, k = 0; i < file.length; i += 180, k++) {
        const part = file.slice(i, i + 180);
        if (k % 8 === 7) await data.writeValueWithResponse(part); else await data.writeValueWithoutResponse(part);
        log(`sending ${Math.min(file.length, i + 180)} / ${file.length} bytes`);
      }
      await ctrl.writeValueWithResponse(enc("END"));
      log(`sent ${file.length} bytes in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    await new Promise((r) => setTimeout(r, 500));   // the kit copies its status to GATT every 100 ms
    return new TextDecoder().decode(await stat.readValue());
  } finally { g.disconnect(); }
}
