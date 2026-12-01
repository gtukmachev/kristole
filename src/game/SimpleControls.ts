import Phaser from 'phaser';
import { FONT_SLAB, HEIGHT, INK, WIDTH, hex } from './constants';
import { setSimpleLines, simpleLines, simpleSwing, type SimpleLines } from './controls';
import { CSS_PX_PER_CM, blockLineY, fingerKind, isTap, swipeDir } from './gestures';
import { TOP_BAR_Y, TouchInput, emptyTouch, type TouchHost, type TouchOptions, type TouchState } from './TouchInput';

/**
 * Simple (v9): no stick, just thumbs, anywhere in the control strip at the bottom.
 *  - hold a finger on the right half: walk right; on the left half: walk left (at once, from the touch);
 *  - swipe up: jump; swipe up-and-sideways: jump and flip the way of the swipe (even against the walk);
 *  - swipe down: duck and stay down until you jump or walk;
 *  - swipe left / right (v10): dash that way;
 *  - as the ghost (v10): swipe up / down = fly up / down while the finger stays on the glass (and a moment
 *    after); with "by height" swings a tap in the lower zone also flies down a bit;
 *  - tap: swing (alternately up / down, or by height: upper half of the strip = up, lower = down);
 *  - press above the strip: block, while held.
 * One thumb walks, the other swipes or taps; either hand can do anything (it's symmetric).
 * In the air a short touch only swings (it doesn't turn you); holding still steers.
 * On the Controls screen the zone borders are dashed lines with a ▲▼ handle: drag them up and down
 * (they push each other, so the zones keep their order).
 */

const LINE_HANDLE_R = 30;
const MIN_ZONE = 50;

interface Finger {
  x0: number;
  y0: number;
  x: number;
  y: number;
  t0: number;
  kind: 'pending' | 'hold' | 'swipe' | 'block';
}

/** How long the flip keeps its direction held (the player needs a side pressed for it). */
const FLIP_DIR_MS = 250;
/** Ghost: a swipe flies on this long after the finger leaves the glass; a low tap flies down this long. */
const GHOST_FLY_MS = 250;
const GHOST_TAP_MS = 300;

export class SimpleControls extends TouchInput {
  private fingers = new Map<number, Finger>();
  private jumps = 0;
  private flipDir = 0;
  private flipDirUntil = 0;
  private flipNext = false;
  private swings: ('high' | 'low')[] = [];
  private nextHigh = true;
  private ducked = false;
  private dash = 0;
  /** Ghost flight from a swipe / low tap: -1 up, 1 down; while `finger` is held, then until `until`. */
  private ghostFly: { dir: number; finger: Finger | null; until: number } | null = null;
  private flash: { x: number; y: number; at: number } | null = null;

  private lines: SimpleLines = simpleLines();
  private editable: boolean;
  private lineDrag: { id: number; which: 'block' | 'split' } | null = null;

  constructor(scene: Phaser.Scene, host: TouchHost, opts: TouchOptions = {}) {
    super(scene, host, opts);
    this.editable = !!opts.editable;
  }

  override reset() {
    super.reset();
    this.fingers.clear();
    this.jumps = 0;
    this.flipNext = false;
    this.flipDirUntil = 0;
    this.swings = [];
    this.ducked = false;
    this.dash = 0;
    this.ghostFly = null;
    this.lineDrag = null;
    this.lines = simpleLines();
  }

  /** Game units per centimetre of the real screen. */
  private unitsPerCm() {
    const h = this.scene.game.canvas.getBoundingClientRect().height || HEIGHT;
    return (CSS_PX_PER_CM * HEIGHT) / h;
  }

  /** Control strip / block zone border (game y; above = block). */
  private blockLine() {
    const v = this.lines.block ?? blockLineY(this.scene.game.canvas.getBoundingClientRect().height || HEIGHT, HEIGHT, TOP_BAR_Y);
    return Phaser.Math.Clamp(v, TOP_BAR_Y + MIN_ZONE, HEIGHT - 2 * MIN_ZONE);
  }

  /** "By height": swing up above this line, swing down below. */
  private splitLine() {
    const b = this.blockLine();
    const v = this.lines.split ?? b + (HEIGHT - b) / 2;
    return Phaser.Math.Clamp(v, b + MIN_ZONE, HEIGHT - MIN_ZONE);
  }

  private showSplit() {
    return simpleSwing() === 'height';
  }

  /** The ▲▼ handles of the zone lines (Controls screen). */
  private handles() {
    const hx = WIDTH / 2;
    const out: { which: 'block' | 'split'; x: number; y: number }[] = [{ which: 'block', x: hx, y: this.blockLine() }];
    if (this.showSplit()) out.push({ which: 'split', x: hx + 2 * LINE_HANDLE_R + 24, y: this.splitLine() }); // side by side: two close lines keep both handles reachable
    return out;
  }

  /** Move a line; it pushes the other one so the zones keep their order. */
  private moveLine(which: 'block' | 'split', y: number) {
    let b = this.blockLine();
    let sp = this.splitLine();
    if (which === 'block') {
      b = Phaser.Math.Clamp(y, TOP_BAR_Y + MIN_ZONE, HEIGHT - 2 * MIN_ZONE);
      sp = Math.max(sp, b + MIN_ZONE);
    } else {
      sp = Phaser.Math.Clamp(y, TOP_BAR_Y + 2 * MIN_ZONE, HEIGHT - MIN_ZONE);
      b = Math.min(b, sp - MIN_ZONE);
    }
    this.lines = { block: b, split: this.showSplit() || this.lines.split !== null ? sp : null };
  }

  /** Back to the default zones. */
  resetLines() {
    setSimpleLines(null);
    this.lines = simpleLines();
  }

  private now() {
    return this.scene.time.now;
  }

  protected override acceptsMouse() {
    return this.editable;
  }

  protected onDown(id: number, { x, y }: { x: number; y: number }) {
    if (this.editable) {
      const h = this.handles().find((p) => Math.hypot(x - p.x, y - p.y) < LINE_HANDLE_R + 10);
      if (h) {
        this.lineDrag = { id, which: h.which };
        return;
      }
    }
    const kind = y < this.blockLine() ? 'block' : 'pending';
    this.fingers.set(id, { x0: x, y0: y, x, y, t0: this.now(), kind });
  }

  protected onMove(id: number, { x, y }: { x: number; y: number }) {
    if (this.lineDrag?.id === id) {
      this.moveLine(this.lineDrag.which, y);
      return;
    }
    const f = this.fingers.get(id);
    if (!f) return;
    f.x = x;
    f.y = y;
    this.classify(f);
  }

  protected onUp(id: number) {
    if (this.lineDrag?.id === id) {
      this.lineDrag = null;
      setSimpleLines(this.lines);
      return;
    }
    const f = this.fingers.get(id);
    this.fingers.delete(id);
    if (!f || f.kind !== 'pending') return;
    const moved = Math.hypot(f.x - f.x0, f.y - f.y0) / this.unitsPerCm();
    if (isTap(moved)) this.tap(f);
  }

  /** Pending finger: a swipe yet, or a hold? */
  private classify(f: Finger) {
    if (f.kind !== 'pending') return;
    const moved = Math.hypot(f.x - f.x0, f.y - f.y0) / this.unitsPerCm();
    const k = fingerKind(moved, this.now() - f.t0);
    if (k === 'swipe') {
      f.kind = 'swipe';
      this.swipe(swipeDir(f.x - f.x0, f.y - f.y0), f);
    } else if (k === 'hold') {
      f.kind = 'hold';
      this.ducked = false; // walking stands you up
    }
  }

  /**
   * Which way to walk. A finger walks from the moment it touches (no waiting to tell a tap from a hold:
   * a tap just turns you, swings, and makes a tiny step). While a finger already holds the walk,
   * a new touch from the other hand doesn't turn you: it's a tap or a swipe.
   */
  private walkDir(): number {
    const side = (kind: Finger['kind']) => {
      let l = false;
      let r = false;
      for (const f of this.fingers.values()) {
        if (f.kind !== kind) continue;
        if (f.x < WIDTH / 2) l = true;
        else r = true;
      }
      return l === r ? 0 : l ? -1 : 1;
    };
    const held = [...this.fingers.values()].some((f) => f.kind === 'hold');
    // in the air a short touch doesn't steer (it's a swing): only a finger held still does
    if (held || this.host.inAir?.()) return side('hold');
    return side('pending');
  }

  private swipe(dir: ReturnType<typeof swipeDir>, f: Finger) {
    if (!dir) return;
    if (dir === 'left' || dir === 'right') {
      this.dash = dir === 'left' ? -1 : 1;
      return;
    }
    if (this.host.ghost?.()) {
      // the ghost flies, while the finger stays on the glass
      this.ducked = false;
      this.ghostFly = { dir: dir === 'down' ? 1 : -1, finger: f, until: 0 };
      return;
    }
    if (dir === 'down') {
      this.ducked = true;
      return;
    }
    this.ducked = false;
    this.jumps++;
    if (dir === 'upLeft' || dir === 'upRight') {
      // jump, and flip in the next frame (a second "up" right after take-off is a flip)
      this.flipNext = true;
      // always the way of the swipe, even against the walk (the walking thumb takes over again after the flip)
      this.flipDir = dir === 'upLeft' ? -1 : 1;
      this.flipDirUntil = this.now() + FLIP_DIR_MS;
    }
  }

  private tap(f: Finger) {
    let high: boolean;
    if (simpleSwing() === 'height') {
      high = f.y0 < this.splitLine();
    } else {
      high = this.nextHigh;
      this.nextHigh = !this.nextHigh;
    }
    this.swings.push(high ? 'high' : 'low');
    // the ghost: a tap in the lower zone also flies down a bit
    if (!high && simpleSwing() === 'height' && this.host.ghost?.()) this.ghostFly = { dir: 1, finger: null, until: this.now() + GHOST_TAP_MS };
    this.flash = { x: f.x0, y: f.y0, at: this.now() };
  }

  read(): TouchState {
    const st = emptyTouch();
    // fingers that were held still long enough become walking even without a move event
    for (const f of this.fingers.values()) this.classify(f);
    const walk = this.walkDir();
    st.left = walk < 0;
    st.right = walk > 0;
    if (this.now() < this.flipDirUntil) {
      st.left = this.flipDir < 0;
      st.right = this.flipDir > 0;
    }
    if (this.jumps > 0) {
      st.jumpPressed = true;
      st.up = true;
      this.jumps--;
      if (this.flipNext && this.jumps === 0) {
        // the flip: one more "up" in the next frame
        this.flipNext = false;
        this.jumps = 1;
      }
    }
    st.down = this.ducked;
    if (this.dash) {
      st.dash = this.dash;
      this.dash = 0;
    }
    const gf = this.ghostFly;
    if (gf) {
      // the swipe's finger let go: fly on a moment, then stop
      if (gf.finger && ![...this.fingers.values()].includes(gf.finger)) {
        gf.finger = null;
        gf.until = this.now() + GHOST_FLY_MS;
      }
      if (!gf.finger && this.now() >= gf.until) this.ghostFly = null;
      else if (gf.dir < 0) st.up = true;
      else st.down = true;
    }
    for (const f of this.fingers.values()) if (f.kind === 'block') st.block = true;
    for (const s of this.swings.splice(0)) {
      if (s === 'high') st.swingHigh = true;
      else st.swingLow = true;
    }
    return st;
  }

  draw() {
    const g = this.g;
    g.clear();
    // in the game the zones are not drawn (they're shown and set on the Controls screen); only the tap ring
    if (!this.editable) {
      this.drawTapRing();
      return;
    }
    const line = this.blockLine();
    const blocking = [...this.fingers.values()].some((f) => f.kind === 'block');
    const lx = WIDTH / 2 - 300; // zone names, left of the handles
    // block zone: a faint band above the control strip
    g.fillStyle(INK, blocking ? 0.16 : 0.05);
    g.fillRect(0, TOP_BAR_Y, WIDTH, line - TOP_BAR_Y);
    this.dashed(line, 0.55);
    this.label('BLOCK', lx, (TOP_BAR_Y + line) / 2, blocking ? 0.7 : 0.35);
    if (this.showSplit()) {
      const mid = this.splitLine();
      this.dashed(mid, 0.55);
      this.label('tap: swing up', lx, (line + mid) / 2, 0.35);
      this.label('tap: swing down', lx, (mid + HEIGHT) / 2, 0.35);
    } else this.hideLabel('tap: swing up').hideLabel('tap: swing down');
    // walking sides
    const walk = this.walkDir();
    this.label('◀ hold', 70, HEIGHT - 26, walk < 0 ? 0.8 : 0.3);
    this.label('hold ▶', WIDTH - 70, HEIGHT - 26, walk > 0 ? 0.8 : 0.3);
    // the lines' handles: round, with ▲▼ like lift buttons
    if (this.editable) {
      for (const h of this.handles()) {
        const lit = this.lineDrag?.which === h.which;
        g.fillStyle(lit ? INK : 0xffffff, 0.95);
        g.fillCircle(h.x, h.y, LINE_HANDLE_R);
        g.lineStyle(3, INK, 1);
        g.strokeCircle(h.x, h.y, LINE_HANDLE_R);
        g.fillStyle(lit ? 0xffffff : INK, 1);
        g.fillTriangle(h.x, h.y - 20, h.x - 9, h.y - 6, h.x + 9, h.y - 6);
        g.fillTriangle(h.x, h.y + 20, h.x - 9, h.y + 6, h.x + 9, h.y + 6);
      }
    }
    this.drawTapRing();
  }

  /** A ring where a tap landed. */
  private drawTapRing() {
    const g = this.g;
    const fl = this.flash;
    if (fl && this.now() - fl.at < 160) {
      g.lineStyle(5, INK, 0.5 * (1 - (this.now() - fl.at) / 160));
      g.strokeCircle(fl.x, fl.y, 34);
    }
  }

  private dashed(y: number, alpha: number) {
    const g = this.g;
    g.lineStyle(3, INK, alpha);
    for (let x = 0; x < WIDTH; x += 28) g.lineBetween(x, y, x + 14, y);
  }

  private hideLabel(s: string) {
    this.labels.get(s)?.setVisible(false);
    return this;
  }

  private labels = new Map<string, Phaser.GameObjects.Text>();

  private label(s: string, x: number, y: number, alpha: number) {
    let t = this.labels.get(s);
    if (!t) {
      t = this.scene.add.text(x, y, s, { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '22px', color: hex(INK) }).setOrigin(0.5).setDepth(150)
        .setScrollFactor(this.g.scrollFactorX);
      this.labels.set(s, t);
    }
    t.setPosition(x, y).setAlpha(alpha).setVisible(true);
  }

  override destroy() {
    super.destroy();
    for (const t of this.labels.values()) t.destroy();
  }
}
