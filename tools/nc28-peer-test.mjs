#!/usr/bin/env node
// Pairs two Node peers through the relay with a fresh code (one plays the Studio page, one the agent's
// machine), then checks a call both ways and a 200 KB result in pieces. Exit 0 = the link works.
//   node tools/nc28-peer-test.mjs            (NC28_RELAY=wss://... for another relay)
import { answer, makeCode, offer, Peer } from '../studio/src/lib/peer.js';
import { rtc } from './peer-rtc.mjs';

const RTC = await rtc();
const relay = process.env.NC28_RELAY || undefined;
const code = makeCode();
const t0 = Date.now();
const fail = (why) => { console.error(`FAIL ${why}`); process.exit(1); };
setTimeout(() => fail('no link in 30 s'), 30000).unref();

let machinePeer = null;
const machine = await answer(code, {
  RTC, relay, name: 'test-machine',
  onPeer: (p) => {
    machinePeer = p;
    p.handle('echo', (a) => ({ got: a }));
    p.handle('big', ({ n }) => ({ data: Peer.bytes(new Uint8Array(Number(n)).fill(7)) }));
  },
});
const page = await offer(code, { RTC, relay });
page.handle('hello', () => ({ page: 'test-page' }));
const linkMs = Date.now() - t0;

const e = await page.call('echo', { hi: 'there' });
if (e?.got?.hi !== 'there') fail(`echo returned ${JSON.stringify(e)}`);
const t1 = Date.now();
const big = Peer.unbytes((await page.call('big', { n: 200000 })).data);
if (!(big instanceof Uint8Array) || big.length !== 200000 || big[199999] !== 7) fail('the 200 KB result came back wrong');
const bigMs = Date.now() - t1;
for (let k = 0; !machinePeer && k < 50; k++) await new Promise((r) => setTimeout(r, 20));
const back = await machinePeer.call('hello', {});
if (back?.page !== 'test-page') fail('the call from the machine to the page failed');

console.log(`PASS code ${code}: linked in ${linkMs} ms, echo ok, 200 KB in ${bigMs} ms, machine -> page ok`);
machine.close(); page.close();
process.exit(0);
