// WebRTC for Node: node-datachannel's RTCPeerConnection polyfill. Taken from node_modules when it
// resolves, else from ~/.cache/nc28-peer (or OraclePet's ~/.cache/oraclepet-peer), else installed
// there once with npm.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const NDC = 'node-datachannel@0.33.6';
const ENTRY = 'node_modules/node-datachannel/dist/esm/polyfill/index.mjs';

export async function rtc(log = (s) => process.stderr.write(`${s}\n`)) {
  try { return (await import('node-datachannel/polyfill')).RTCPeerConnection; } catch { /* not in node_modules */ }
  const mine = join(homedir(), '.cache/nc28-peer'), pet = join(homedir(), '.cache/oraclepet-peer');
  const found = [mine, pet].map((d) => join(d, ENTRY)).find((p) => existsSync(p));
  if (found) return (await import(pathToFileURL(found).href)).RTCPeerConnection;
  log(`installing ${NDC} (WebRTC for Node) into ${mine}, once`);
  mkdirSync(mine, { recursive: true });
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--prefix', mine, NDC], { stdio: ['ignore', 'ignore', 'inherit'] });
  return (await import(pathToFileURL(join(mine, ENTRY)).href)).RTCPeerConnection;
}
