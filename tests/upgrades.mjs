// v11: experience, levels, upgrades (Avatar + Perks screens), perk power. Own dev server.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const PORT = 5241;
const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
let ready = false; server.stdout.on('data', (d) => { if (String(d).includes('Local')) ready = true; });
for (let i = 0; i < 100 && !ready; i++) await sleep(100);
const BASE = `http://localhost:${PORT}`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails++; };
const snap = () => page.evaluate(() => window.__scene.snapshot());
const shot = (n) => page.screenshot({ path: `tests/shots/v11-${n}.png` });

await page.goto(`${BASE}/1/1?god`);
await page.evaluate(() => indexedDB.deleteDatabase('kristole'));
await page.goto(`${BASE}/1/1?god`);
await sleep(3500);
let s = await snap();
check(s.xp === 0 && s.heroLevel === 1, `fresh player: xp ${s.xp}, level ${s.heroLevel}`);
// kill every zombie that comes, until the level is cleared
for (let i = 0; i < 400; i++) {
  await page.evaluate(() => {
    const sc = window.__scene;
    for (const z of sc.zombies) if (z.hittable) sc.hitZombie(z, 99999, 'low', 1, 0, 0, false, false);
  });
  await sleep(250);
  s = await snap();
  if (s.phase === 'cleared') break;
}
check(s.phase === 'cleared', `level cleared (phase ${s.phase}, kills ${s.kills})`);
await sleep(400);
await shot('1-cleared');
const killXp = await page.evaluate(() => window.__scene.levelXp);
s = await snap();
check(killXp > 0 && s.xp === killXp * 3, `xp = kills ${killXp} ×3 (with level bonus) = ${s.xp}`);
check(s.heroLevel > 1, `player level went up: ${s.heroLevel}, free points ${s.freePoints}`);

// lots of XP: level-up flash in the fight
await page.goto(`${BASE}/1/2?god`);
await sleep(2500);
await page.evaluate(() => window.__scene.gainXp(60000));
await sleep(300);
await shot('2-levelup');
s = await snap();
check(s.heroLevel >= 20, `level after +60000 XP: ${s.heroLevel}, points ${s.freePoints}`);

// pause → Upgrades (Avatar): +1 attack, +1 health ×10, slots ×5
await page.keyboard.press('Escape');
await sleep(400);
await page.evaluate(() => {
  const g = window.__kristole;
  g.scene.getScene('Pause').scene.stop();
  g.scene.getScene('Game').scene.launch('Avatar', { from: 'pause' });
});
await sleep(600);
await shot('3-avatar');
const avatar = () => window.__kristole.scene.getScene('Avatar');
await page.evaluate(() => {
  const a = window.__kristole.scene.getScene('Avatar');
  a.spend('atk', { container: a.add.container(0, 0) });
  for (let i = 0; i < 10; i++) a.spend('hp', { container: a.add.container(0, 0) });
  for (let i = 0; i < 5; i++) a.spend('slots', { container: a.add.container(0, 0) });
  for (let i = 0; i < 4; i++) a.spend('dash', { container: a.add.container(0, 0) });
});
void avatar;
await sleep(200);
await shot('4-avatar-spent');
// to Perks: +power ×10 on Sharp Blade (key 1), +time ×4
await page.evaluate(() => window.__kristole.scene.getScene('Avatar').toPerks());
await sleep(600);
await page.evaluate(() => {
  const p = window.__kristole.scene.getScene('Perks');
  for (let i = 0; i < 10; i++) p.spend(0, 'power');
  for (let i = 0; i < 4; i++) p.spend(0, 'time');
});
await sleep(200);
await shot('5-perks');
// back: Perks → Avatar → Pause → Resume
await page.evaluate(() => window.__kristole.scene.getScene('Perks').close());
await sleep(400);
await page.evaluate(() => window.__kristole.scene.getScene('Avatar').leave());
await sleep(400);
check(await page.evaluate(() => window.__kristole.scene.isActive('Pause')), 'back from Avatar to the pause menu');
await page.keyboard.press('Escape');
await sleep(400);
s = await snap();
check(s.up.atk === 1 && s.up.hp === 10 && s.up.slots === 5 && s.up.dash === 4, `upgrades saved: ${JSON.stringify(s.up)}`);
check(s.maxHp === 110, `max health 110: ${s.maxHp}`);
check(s.maxEnergy === 5 * 50, `5 dash slots: ${s.maxEnergy / 50}`);
check((s.up.perks.sword?.power ?? 0) === 10 && (s.up.perks.sword?.time ?? 0) === 4, `sharp blade: power 10, time 4`);
const pw = await page.evaluate(() => [window.__scene.player.pow.sword, window.__scene.perkDur(0), window.__scene.player.dashCharge]);
check(pw[0] === 2 && pw[1] === 12 && pw[2] === 70, `sharp blade ×${pw[0]}, ${pw[1]} s; dash charge ${pw[2]}`);

// camp: the UPGRADES button
await page.goto(`${BASE}/2/0?god`);
await sleep(2500);
await shot('6-camp');
// flip costs energy
const e0 = await page.evaluate(() => window.__scene.player.energy);
check(e0 >= 50, `energy before flip ${e0}`);
console.log(errors.length ? 'ERRORS ' + errors.join('\n') : 'no page errors');
await browser.close();
server.kill();
process.exit(fails || errors.length ? 1 : 0);
