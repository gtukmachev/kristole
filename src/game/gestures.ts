/**
 * Pure touch-gesture logic (no Phaser): easy to check with a fast test without a browser
 * (tests/gestures.mjs runs this file directly in Node).
 */

/** Joystick 2: the thumb goes this far up (× stick travel) to enter the outer ring… */
export const OUTER_IN = 1.25;
/** …and must come back below this to leave it (a little gap, so a shaky thumb doesn't flicker). */
export const OUTER_OUT = 1.0;
/** How far the knob may go into the outer ring (× stick travel). */
export const OUTER_MAX = 1.9;

/**
 * Is the thumb in the upper part of the outer ring? `wasIn` = it was there last frame.
 * `outerK` = outer ring size (× travel): a bigger ring starts a little further out.
 */
export function inOuterUp(dx: number, dy: number, travel: number, wasIn: boolean, outerK = OUTER_MAX): boolean {
  if (wasIn) return dy < -travel * OUTER_OUT;
  const start = 1 + (OUTER_IN - 1) * ((outerK - 1) / (OUTER_MAX - 1));
  return dy < -travel * start && -dy > Math.abs(dx) * 0.8;
}

/**
 * Joystick 2 (v10): is the thumb in the side part of the outer ring? -1 left, 1 right, 0 no.
 * Same in / out gap as up, and clearly sideways (not the up part, which is the flip).
 */
export function inOuterSide(dx: number, dy: number, travel: number, wasIn: number, outerK = OUTER_MAX): number {
  if (wasIn) return dx * wasIn > travel * OUTER_OUT ? wasIn : 0;
  const start = 1 + (OUTER_IN - 1) * ((outerK - 1) / (OUTER_MAX - 1));
  if (Math.abs(dx) > travel * start && Math.abs(dx) > Math.abs(dy) * 1.2) return dx < 0 ? -1 : 1;
  return 0;
}

/**
 * Joystick 1 (v10): a sideways flick = a dash, like the second jump upward: the thumb holds a side,
 * eases off a bit (or goes back to the middle) and pushes that way again soon. Pure state machine.
 */
export interface SideFlick {
  /** Side being held (-1 / 1) or 0. */
  side: number;
  /** Furthest the thumb went that way (|dx|) since the last push. */
  peak: number;
  /** Eased off: lowest |dx| since, and when (ms); null = not eased off. */
  trough: number | null;
  troughAt: number;
}
export const newSideFlick = (): SideFlick => ({ side: 0, peak: 0, trough: null, troughAt: 0 });
/** Walk threshold (× travel): past it the thumb holds a side. */
export const SIDE_WALK = 0.3;
/** Ease off this much (× travel) to arm the flick… */
export const SIDE_REARM = 0.15;
/** …and push again this much past the lowest point, within this time. */
export const SIDE_FLICK = 0.2;
export const SIDE_FLICK_MS = 380;

/** Feed one frame of the thumb (dx from the stick centre). Returns -1 / 1 on a dash, else 0. */
export function sideFlick(s: SideFlick, dx: number, dy: number, travel: number, now: number): number {
  const sideNow = Math.abs(dx) > travel * SIDE_WALK && Math.abs(dx) > Math.abs(dy) ? Math.sign(dx) : 0;
  const a = Math.abs(dx);
  if (s.trough !== null) {
    if (now - s.troughAt > SIDE_FLICK_MS && a <= s.trough + travel * SIDE_FLICK) {
      // too slow: a fresh start
      s.trough = null;
      s.side = sideNow;
      s.peak = sideNow ? a : 0;
      return 0;
    }
    if (Math.sign(dx) === s.side && sideNow === s.side && a > s.trough + travel * SIDE_FLICK) {
      s.trough = null;
      s.peak = a;
      return s.side;
    }
    if (sideNow === -s.side) {
      // the other way: that is just walking back
      s.side = sideNow;
      s.trough = null;
      s.peak = a;
      return 0;
    }
    if (Math.sign(dx) === s.side || a < travel * SIDE_WALK) {
      if (a < s.trough) {
        s.trough = a;
      }
    }
    return 0;
  }
  if (sideNow && sideNow !== s.side) {
    s.side = sideNow;
    s.peak = a;
    return 0;
  }
  if (!s.side) return 0;
  if (Math.sign(dx) === s.side) s.peak = Math.max(s.peak, a);
  // eased off (or let go to the middle): armed
  const along = Math.sign(dx) === s.side ? a : 0;
  if (along < s.peak - travel * SIDE_REARM) {
    s.trough = along;
    s.troughAt = now;
  }
  return 0;
}

// ---- Simple scheme: taps, holds and swipes anywhere (sizes in centimetres of the real screen)

/** CSS pixels per centimetre on phones and tablets (about; browsers don't tell the real size). */
export const CSS_PX_PER_CM = 56;
/** A finger that moves less than this is still a tap / a hold. */
export const TAP_MOVE_CM = 0.35;
/** A quick move this long is a swipe… */
export const SWIPE_CM = 0.7;
/** …if it happens this soon after touching. */
export const SWIPE_MS = 320;
/** Held this long without a swipe: walking. Released sooner: a tap. */
export const HOLD_MS = 170;
/** Height of the control strip at the bottom; above it is the block zone. */
export const CONTROL_STRIP_CM = 4.5;

export type SwipeDir = 'up' | 'upLeft' | 'upRight' | 'down' | 'left' | 'right';

/** Direction of a swipe (screen coordinates: y grows down). Flat sideways (v10) = a dash. */
export function swipeDir(dx: number, dy: number): SwipeDir | null {
  if (dy < 0 && -dy > Math.abs(dx) * 0.45) {
    // up: straight (within ~25° of vertical) or up-and-sideways
    if (Math.abs(dx) < -dy * 0.47) return 'up';
    return dx < 0 ? 'upLeft' : 'upRight';
  }
  if (dy > 0 && dy > Math.abs(dx)) return 'down';
  if (dx === 0) return null;
  return dx < 0 ? 'left' : 'right';
}

/** What one finger is, so far. `moved` and `swipe` in centimetres, `ms` since it touched. */
export type FingerKind = 'pending' | 'hold' | 'swipe';

export function fingerKind(movedCm: number, ms: number): FingerKind {
  if (movedCm >= SWIPE_CM && ms <= SWIPE_MS) return 'swipe';
  if (ms >= HOLD_MS && movedCm < SWIPE_CM) return 'hold';
  return 'pending';
}

/** A finger let go while still pending: was it a tap? */
export function isTap(movedCm: number): boolean {
  return movedCm < TAP_MOVE_CM;
}

/**
 * Where the block zone ends (game y; above = block), from the canvas height in CSS pixels.
 * Phone: a thin band under the top bar; iPad: everything above the thumbs.
 */
export function blockLineY(canvasCssH: number, gameH = 720, topBar = 135): number {
  const strip = (CONTROL_STRIP_CM * CSS_PX_PER_CM * gameH) / canvasCssH;
  return Math.max(topBar + 90, Math.min(gameH * 0.62, gameH - strip));
}
