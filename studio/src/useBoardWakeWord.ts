// The wake word the board at `device` listens for (its GET /wakeword.json), for the Flow stage's wake word wire.
// Asked when the address changes and every minute. undefined: no address, no answer, or a page served over https
// (a browser does not let an https page call a board on plain http).
import { useEffect, useState } from "react";
import { isObj } from "./lib/model";

export function useBoardWakeWord(device: string, tick = 0): string | undefined {
  const [wake, setWake] = useState<string>();
  useEffect(() => {
    const addr = device.trim();
    setWake(undefined);
    if (!addr) return;
    const base = (/^https?:\/\//.test(addr) ? addr : `http://${addr}`).replace(/\/$/, "");
    let stop = false;
    const ask = async () => {
      try {
        const j: unknown = await (await fetch(`${base}/wakeword.json`, { signal: AbortSignal.timeout(4000) })).json();
        if (!stop && isObj(j) && isObj(j.active) && typeof j.active.title === "string") setWake(j.active.title);
      } catch { /* not this firmware, not reachable: the wire says the default */ }
    };
    const t = setTimeout(ask, 800);   // after the address stops changing
    const iv = setInterval(ask, 60000);
    return () => { stop = true; clearTimeout(t); clearInterval(iv); };
  }, [device, tick]);   // tick: ask again after the Studio changed it
  return wake;
}
