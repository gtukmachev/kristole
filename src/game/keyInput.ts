import Phaser from 'phaser';
import type { PlayerInput } from './Player';
import type { TouchState } from './TouchInput';

export type GameKeys = Record<'w' | 'a' | 's' | 'd' | 'up' | 'down' | 'left' | 'right' | 'space' | 'esc' | 'm', Phaser.Input.Keyboard.Key>;

export function addGameKeys(scene: Phaser.Scene): GameKeys {
  const kb = scene.input.keyboard!;
  kb.addCapture('UP,DOWN,LEFT,RIGHT,SPACE');
  return kb.addKeys({
    w: 'W', a: 'A', s: 'S', d: 'D',
    up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT',
    space: 'SPACE', esc: 'ESC', m: 'M',
  }) as GameKeys;
}

/** Two presses of the same arrow this close together (ms): a dash. */
export const DOUBLE_TAP_MS = 260;
const lastPress = new WeakMap<Phaser.Input.Keyboard.Key, number>();

/** Second press of ← / → soon after the first one (the first press still just walks). */
function doubleTap(key: Phaser.Input.Keyboard.Key, justDown: boolean): boolean {
  if (!justDown) return false;
  const now = performance.now();
  const prev = lastPress.get(key);
  if (prev !== undefined && now - prev < DOUBLE_TAP_MS) {
    lastPress.delete(key); // a third press starts over
    return true;
  }
  lastPress.set(key, now);
  return false;
}

/** Arrows (+ Space) move, WASD fights: W / S swing, A / D guard. Double-tap ← / →: dash. */
export function keyboardInput(k: GameKeys): PlayerInput {
  const JD = Phaser.Input.Keyboard.JustDown;
  const dashL = doubleTap(k.left, JD(k.left));
  const dashR = doubleTap(k.right, JD(k.right));
  return {
    dash: dashR ? 1 : dashL ? -1 : 0,
    left: k.left.isDown,
    right: k.right.isDown,
    down: k.down.isDown,
    jumpPressed: JD(k.up) || JD(k.space),
    swingHigh: JD(k.w),
    swingLow: JD(k.s),
    block: k.a.isDown || k.d.isDown,
    up: k.up.isDown || k.space.isDown,
  };
}

/** Add the touch controls on top of the keys (both work at once). */
export function mergeTouch(input: PlayerInput, t: TouchState) {
  if (!input.dash && t.dash) input.dash = t.dash;
  input.left ||= t.left;
  input.right ||= t.right;
  input.down ||= t.down;
  input.up ||= t.up;
  input.jumpPressed ||= t.jumpPressed;
  input.swingHigh ||= t.swingHigh;
  input.swingLow ||= t.swingLow;
  input.block ||= t.block;
}
