// v9: touch gesture logic, without a browser (Node runs the .ts directly). Fast and stable: no timing.
import { blockLineY, fingerKind, inOuterSide, inOuterUp, isTap, newSideFlick, sideFlick, swipeDir } from '../src/game/gestures.ts';

let fails = 0;
const check = (ok, name) => {
  if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
};

// ---- Joystick 2: outer ring
const R = 60;
check(!inOuterUp(0, -R, R, false), 'thumb up inside the inner ring: not outer');
check(inOuterUp(0, -R * 1.4, R, false), 'thumb up past the inner ring: outer');
check(inOuterUp(R * 0.8, -R * 1.4, R, false), 'up and a bit sideways: outer');
check(!inOuterUp(R * 2, -R * 1.4, R, false), 'mostly sideways: not outer');
check(!inOuterUp(0, R * 1.5, R, false), 'down: not outer');
check(inOuterUp(0, -R * 1.1, R, true), 'eased back a little: still outer (no flicker)');
check(!inOuterUp(0, -R * 0.9, R, true), 'back in the inner ring: left the outer');

check(!inOuterUp(0, -R * 1.4, R, false, 2.6) && inOuterUp(0, -R * 1.5, R, false, 2.6), 'bigger outer ring starts further out');
check(inOuterUp(0, -R * 1.2, R, false, 1.5), 'smaller outer ring starts closer');

// ---- Simple: swipes
check(swipeDir(0, -100) === 'up', 'swipe straight up = up');
check(swipeDir(30, -100) === 'up', 'swipe up, a little off = up');
check(swipeDir(80, -100) === 'upRight', 'swipe up-right = upRight');
check(swipeDir(-80, -80) === 'upLeft', 'swipe up-left (45°) = upLeft');
check(swipeDir(0, 100) === 'down', 'swipe down = down');
check(swipeDir(100, -20) === 'right', 'swipe sideways right = right (dash)');
check(swipeDir(-100, 10) === 'left', 'swipe sideways left = left (dash)');

// ---- v10 Joystick 2: sideways into the outer ring = dash
check(inOuterSide(R * 1.4, 0, R, 0) === 1 && inOuterSide(-R * 1.4, 10, R, 0) === -1, 'thumb sideways past the inner ring: side outer');
check(inOuterSide(R * 0.9, 0, R, 0) === 0, 'walking inside the inner ring: no dash');
check(inOuterSide(R * 1.4, -R * 1.4, R, 0) === 0, 'diagonal up: not the side part');
check(inOuterSide(R * 1.1, 0, R, 1) === 1 && inOuterSide(R * 0.9, 0, R, 1) === 0, 'side outer: gap before leaving');

// ---- v10 Joystick 1: sideways flick = dash
{
  const run = (frames) => {
    const s = newSideFlick();
    const out = [];
    frames.forEach(([dx, t]) => out.push(sideFlick(s, dx, 0, R, t)));
    return out;
  };
  const walk = run([[0, 0], [R * 0.6, 16], [R, 32], [R, 48], [R, 400], [R, 800]]);
  check(walk.every((d) => d === 0), 'holding the stick to a side: just walks');
  const flick = run([[0, 0], [R, 16], [R, 32], [R * 0.75, 48], [R, 64]]);
  check(flick.at(-1) === 1, 'ease off and push again: dash right');
  const back = run([[0, 0], [-R, 16], [-R, 32], [0, 48], [-R, 96]]);
  check(back.at(-1) === -1, 'back to the middle and again the same way: dash left');
  const slow = run([[0, 0], [R, 16], [R * 0.7, 48], [R * 0.7, 600], [R, 616]]);
  check(slow.at(-1) === 0, 'eased off long ago: no dash');
  const turn = run([[0, 0], [R, 16], [0, 32], [-R, 48]]);
  check(turn.every((d) => d === 0), 'turning round: no dash');
}
// ---- Simple: tap / hold / swipe
check(fingerKind(0.1, 100) === 'pending', 'just touched: not decided yet');
check(fingerKind(0.1, 200) === 'hold', 'held still: hold (walk)');
check(fingerKind(1.0, 150) === 'swipe', 'quick move: swipe');
check(fingerKind(1.0, 600) === 'pending', 'slow drag is not a swipe');
check(isTap(0.1) && !isTap(0.6), 'tap = barely moved');
// ---- Simple: block zone
const phone = blockLineY(390), ipad = blockLineY(576);
check(phone > 135 && phone < 300, `phone: thin block band under the top bar (line at ${Math.round(phone)})`);
check(ipad > phone && ipad <= 720 * 0.62, `iPad: block zone bigger (line at ${Math.round(ipad)})`);

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
