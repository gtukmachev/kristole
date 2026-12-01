// v10: dash (double-tap ← / →): rams through zombies, spends energy, stops in a crowd; dash attack.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const PORT = 5203;
const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
let ready = false; server.stdout.on('data', (d) => { if (String(d).includes('Local')) ready = true; });
for (let i = 0; i < 100 && !ready; i++) await sleep(100);
if (!ready) { server.kill(); console.error('FAIL vite did not start'); process.exit(1); }
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const ok = (cond, msg) => { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + msg); };
const tap = async (k, ms = 30) => { await page.keyboard.down(k); await sleep(ms); await page.keyboard.up(k); };
const dash = async (k) => { await tap(k); await sleep(60); await tap(k); };
/** Fresh level: only our frozen test zombies at these x. */
const setup = async (zs, playerX = 300) => {
  await page.goto(`http://localhost:${PORT}/?scene=game&god=1&chapter=0&level=0`);
  await sleep(900);
  await page.evaluate(([zs, px]) => {
    const s = window.__scene;
    setInterval(() => { s.spawnQueue = []; for (const z of s.zombies) if (!z.__test && z.alive) z.crumble(); }, 30);
    s.player.body.reset(px, 500);
    for (const [size, x] of zs) s.spawnRise(size, x);
    const iv = setInterval(() => {
      for (const z of s.zombies) if (!z.__test && z.alive && zs.some(([sz, x]) => sz === z.size && Math.abs(z.x - x) < 8)) z.__test = true;
      if (s.zombies.filter((z) => z.__test).length === zs.length) clearInterval(iv);
    }, 5);
  }, [zs, playerX]);
  await sleep(1800);
  await page.evaluate(() => { for (const z of window.__scene.zombies) if (z.__test) z.freeze(30); });
};
const state = () => page.evaluate(() => { const p = window.__scene.player; return { x: p.x, energy: p.energy, dashing: p.dashing, hp: window.__scene.zombies.filter((z) => z.__test).map((z) => z.hp) }; });
try {
  // 1. open floor: a quick long slide, one cell of energy
  await setup([]);
  let a = await state();
  await dash('ArrowRight');
  await sleep(20);
  const mid = await state();
  await sleep(450);
  let b = await state();
  ok(mid.dashing && b.x - a.x > 180, `double-tap → dashes right (moved ${Math.round(b.x - a.x)} px)`);
  ok(Math.abs(a.energy - mid.energy - 50) < 3, `a dash takes one cell (${Math.round(a.energy)} → ${Math.round(mid.energy)})`);
  for (let i = 0; i < 3; i++) { await dash(i % 2 ? 'ArrowRight' : 'ArrowLeft'); await sleep(320); }
  const fourth = await state();
  ok(fourth.energy < 50, `four dashes in a row use the whole bar (energy ${Math.round(a.energy)} → ${Math.round(fourth.energy)})`);
  await dash('ArrowRight');
  await sleep(40);
  ok(!(await state()).dashing, 'a fifth one right away: no energy, no dash');
  // 2. through two medium zombies
  await setup([['medium', 420], ['medium', 470]]);
  a = await state();
  await dash('ArrowRight');
  await sleep(500);
  b = await state();
  ok(b.x > 520, `rams through two medium zombies (x ${Math.round(a.x)} → ${Math.round(b.x)})`);
  // 3. a giant stops it
  await setup([['giant', 470]]);
  a = await state();
  await dash('ArrowRight');
  await sleep(500);
  b = await state();
  ok(b.x < 470, `a giant stops the dash (x ${Math.round(a.x)} → ${Math.round(b.x)})`);
  // 4. dash attack: swing while dashing hits
  await setup([['medium', 470]]);
  a = await state();
  await dash('ArrowRight');
  await tap('KeyW');
  await sleep(500);
  b = await state();
  await page.screenshot({ path: 'tests/shots/v10-dash.png' });
  ok(b.hp[0] < a.hp[0], `swing in a dash hits (hp ${a.hp[0]} → ${b.hp[0]})`);
  ok(errors.length === 0, `no page errors ${errors.join('; ')}`);
} catch (e) {
  fails++;
  console.log('FAIL ' + e.message);
} finally {
  await browser.close();
  server.kill();
}
process.exit(fails ? 1 : 0);
