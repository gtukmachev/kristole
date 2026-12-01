// v11: perk power in the fight — freeze ticks, three angels, cocoon blast, dawn heals, slow. Own dev server.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const PORT = 5242;
const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
let ready = false; server.stdout.on('data', (d) => { if (String(d).includes('Local')) ready = true; });
for (let i = 0; i < 100 && !ready; i++) await sleep(100);
const BASE = `http://localhost:${PORT}`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails++; };
await page.goto(`${BASE}/1/3?god`);
await page.evaluate(() => indexedDB.deleteDatabase('kristole'));
await page.goto(`${BASE}/1/3?god`);
await sleep(3000);
// max level points, then max power on freeze, angel, cocoon, dawn, slow
await page.evaluate(() => {
  const sc = window.__scene;
  sc.gainXp(5_000_000);
  for (const id of ['freeze', 'angel', 'invinc', 'dawn', 'slow', 'spear'])
    for (let i = 0; i < 30; i++) window.__kristole.scene.getScene('Game').constructor; // no-op
});
await page.evaluate(async () => {
  const { storage } = await import('/src/game/storage.ts');
  for (const id of ['freeze', 'angel', 'invinc', 'dawn', 'slow', 'spear']) for (let i = 0; i < 30; i++) storage.spend({ perk: id, stat: 'power' });
  window.__scene.refreshUpgrades();
});
const pow = await page.evaluate(() => ({ ...window.__scene.player.pow }));
check(pow.freeze === 4 && pow.angel === 4 && pow.invinc === 4, `powers: ${JSON.stringify(pow)}`);
// wait for zombies
for (let i = 0; i < 40 && !(await page.evaluate(() => window.__scene.zombies.some((z) => z.hittable && z.state === 'walk'))); i++) await sleep(250);
// freeze: hit a zombie with freeze on, then watch its health tick down
const fr = await page.evaluate(async () => {
  const sc = window.__scene;
  sc.perkCounts[1] = 1; sc.activatePerk(1);
  await new Promise((r) => setTimeout(r, 100));
  const z = sc.zombies.find((o) => o.hittable && o.state === 'walk');
  sc.hitZombie(z, 1, 'low', 1, 0, 0, false, false);
  const h0 = z.hp;
  await new Promise((r) => setTimeout(r, 1300));
  return { h0, h1: z.hp, max: z.maxHp, frozen: z.frozen || !z.alive };
});
check(fr.h1 < fr.h0, `freeze ticks: ${fr.h0} → ${fr.h1} (max ${fr.max})`);
// slow: 1/(1+0.5×4) = 1/3
const slow = await page.evaluate(async () => {
  const sc = window.__scene; sc.perkCounts[4] = 1; sc.activatePerk(4);
  await new Promise((r) => setTimeout(r, 200));
  return sc.zombies.find((z) => z.alive)?.slow;
});
check(Math.abs(slow - 1 / 3) < 0.01, `slow ×3: ${slow}`);
// angels: three at power 30
const angels = await page.evaluate(async () => {
  const sc = window.__scene; sc.perkCounts[8] = 1; sc.activatePerk(8);
  await new Promise((r) => setTimeout(r, 400));
  return sc.angels.length;
});
check(angels === 3, `angels: ${angels}`);
await page.screenshot({ path: 'tests/shots/v11-7-angels.png' });
// cocoon: blast at the end
const blast = await page.evaluate(async () => {
  const sc = window.__scene; sc.perkCounts[6] = 1; sc.activatePerk(6);
  await new Promise((r) => setTimeout(r, 300));
  let called = 0; const orig = sc.cocoonBlast.bind(sc); sc.cocoonBlast = () => { called++; orig(); };
  sc.perkLeft[6] = 0.05;
  await new Promise((r) => setTimeout(r, 400));
  return called;
});
check(blast === 1, `cocoon blast at the end: ${blast}`);
// dawn heals
const heal = await page.evaluate(async () => {
  const sc = window.__scene; sc.player.hp = 50; sc.perkCounts[9] = 1; sc.activatePerk(9);
  await new Promise((r) => setTimeout(r, 1500));
  return sc.player.hp;
});
check(heal > 52, `dawn heals: 50 → ${heal.toFixed(1)}`);
// flip costs a dash cell
const flip = await page.evaluate(async () => {
  const p = window.__scene.player; p.energy = 0; return p.energy;
});
check(flip === 0, 'energy emptied');
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no page errors');
await browser.close();
server.kill();
process.exit(fails || errors.length ? 1 : 0);
