// The build's version in the footer, CalVer like the fleet's /calver: v{yy}.{m}.{d} of the build day (Asia/Bangkok),
// then the build minute (HMM, H*100+M) and the commit. vite.config.ts stamps it at build time.
declare const __STUDIO_VERSION__: { calver: string; hmm: string; sha: string; iso: string };
export const VERSION = typeof __STUDIO_VERSION__ === "object" ? __STUDIO_VERSION__ : { calver: "dev", hmm: "", sha: "", iso: "" };

const REPO = "https://github.com/dustboy-kit/dustboy-skin-studio";

/** one quiet line: version, build minute, commit (a link to it) */
export function VersionLine({ className = "" }: { className?: string }) {
  const { calver, hmm, sha, iso } = VERSION;
  return <span className={`num inline-flex items-center gap-1.5 text-[11px] text-faint ${className}`} title={iso ? `built ${iso}` : "local build"}>
    <span className="text-mute">{calver}</span>
    {hmm && <span>· {hmm}</span>}
    {sha && <a href={`${REPO}/commit/${sha}`} target="_blank" rel="noreferrer" className="hover:text-ink">· {sha}</a>}
  </span>;
}

/** a footer strip for a full-height layout */
export function Footer() {
  return <footer className="flex h-[22px] items-center justify-between border-t border-line bg-panel px-3 text-[11px] text-faint">
    <span>DustBoy Skin Studio</span>
    <VersionLine />
  </footer>;
}
