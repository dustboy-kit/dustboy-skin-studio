// "New version · Reload": the site was rebuilt while this tab was open. A tab keeps running the code it
// loaded and asks for its chunks (the engine worker, the code view) by the names its build gave them; after
// a rebuild those can be gone (seen 2026-12-01: an old tab asked 12 times for skin.worker-CX2ZvOo1.js, 404,
// and no preview could be drawn). The check compares the script this page runs with the one the server's
// index.html names now: when the tab comes back into view, and every minute while it is visible.
import { useEffect, useState } from "react";

const mine = (document.querySelector('script[type="module"][src]') as HTMLScriptElement | null)?.src ?? "";

async function newer(): Promise<boolean> {
  const r = await fetch(new URL("./", location.href), { cache: "no-store" });
  if (!r.ok) return false;
  const src = /<script[^>]*\stype="module"[^>]*\ssrc="([^"]+)"/.exec(await r.text())?.[1];
  return !!src && new URL(src, r.url).href !== mine;
}

export default function UpdatePill() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!mine || ready) return;
    let last = 0, stop = false;
    const check = () => {
      if (stop || document.visibilityState !== "visible" || Date.now() - last < 20_000) return;
      last = Date.now();
      newer().then((n) => { if (n && !stop) setReady(true); }, () => { /* offline: ask again later */ });
    };
    const t = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => { stop = true; clearInterval(t); document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); };
  }, [ready]);
  if (!ready) return null;
  return <button onClick={() => location.reload()}
    title="The Studio on this site was rebuilt after this tab opened. Your design is kept in the browser: reload to use the new version."
    className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-warn/60 bg-raise px-2.5 text-warn hover:border-warn">
    New version · Reload
  </button>;
}
