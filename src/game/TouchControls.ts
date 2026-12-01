import Phaser from 'phaser';
import { FONT_SLAB, HEIGHT, INK, PAPER, WIDTH, hex } from './constants';
import { LAYOUT_LIMITS, defaultLayout, joyLayout, setJoyLayout, type FightButton, type JoyLayout, type SchemeId } from './controls';
import { inOuterSide, inOuterUp, newSideFlick, sideFlick } from './gestures';
import { TOP_BAR_Y, TouchInput, emptyTouch, type TouchHost, type TouchOptions, type TouchState } from './TouchInput';

/**
 * Joystick 1 (v8): on-screen controls for phones and tablets.
 *  - one side: a floating stick (it appears where the thumb lands): sideways = walk, down = duck, up = jump;
 *  - the other side: two swing buttons (swing up, swing down) and the block button. A touch anywhere on
 *    that half goes to the nearest button — hard to miss.
 * Joystick 2 (v9): the same, plus an outer ring around the stick. Thumb up into the outer ring = a second
 * jump (flip in the air, wall bounce); back to the inner ring and up again = another one. The ring lights up.
 * The rings don't slide after the thumb; they can also stay in one place ("fixed").
 * Layout (v9): sizes and button places come from the scheme's saved layout. On the Controls screen it is
 * always editable while you play: one element is picked (dashed ring); drag its ✥ handle to move it,
 * − / + next to it or a two-finger pinch anywhere to resize it. Pause button and perk bar: see TouchInput.
 */

/** Second jump on Joystick 1: a tiny "down a bit, up again" of the thumb (× stick travel). */
const REARM_K = 0.15;
const FLICK_K = 0.2;
const KNOB_R = 28;
const BUTTON_IDS: FightButton[] = ['high', 'low', 'block'];
/** What the editor has picked up. */
export type EditPick = FightButton | 'stick';

export class JoystickControls extends TouchInput {
  private lay: JoyLayout;
  /** Joystick 2: thumb in the outer ring (upper part) / a flip waiting for the next frame. */
  private inOuter = false;
  private pendingJump = false;
  /** Joystick 2: thumb in the side part of the outer ring (-1 / 1, a dash) or 0. */
  private inOuterSide = 0;
  /** Joystick 1: the sideways flick (dash). */
  private flick = newSideFlick();
  private stick: { id: number; bx: number; by: number; x: number; y: number } | null = null;
  private held = new Map<number, FightButton>();
  private swings: FightButton[] = [];
  /** Jump edge from the stick: armed -> fires -> eases off a bit -> armed again. */
  private armed = true;
  /** Highest thumb point since the last jump (most negative dy). */
  private peakDy = 0;
  /** Lowest thumb point since re-arming (null = from rest: first jump). */
  private troughDy: number | null = null;
  private flash = new Map<FightButton, number>();
  // ---- layout editor (Controls screen only)
  private editable: boolean;
  picked: EditPick = 'stick';
  private drag: { id: number; dx: number; dy: number } | null = null;
  /** Two fingers that came down together: resizing the picked element. */
  private pinch: { a: number; b: number; d0: number; size0: number } | null = null;
  /** The last finger that came down (a second one soon after = a pinch). */
  private lastDown: { id: number; t: number; picked: EditPick } | null = null;
  private points = new Map<number, { x: number; y: number }>();
  private editLabel?: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, host: TouchHost, private rings: 1 | 2 = 1, opts: TouchOptions = {}, private scheme: SchemeId = rings === 2 ? 'joy2' : 'joy1') {
    super(scene, host, opts);
    this.lay = joyLayout(scheme);
    this.editable = !!opts.editable;
  }

  get layout(): JoyLayout {
    return this.lay;
  }

  /** Let go of everything (pause, resume, the level ends); re-reads hands and layout. */
  override reset() {
    super.reset();
    this.lay = joyLayout(this.scheme);
    this.stick = null;
    this.held.clear();
    this.swings = [];
    this.armed = true;
    this.troughDy = null;
    this.inOuter = false;
    this.inOuterSide = 0;
    this.flick = newSideFlick();
    this.pendingJump = false;
    this.drag = null;
    this.pinch = null;
    this.points.clear();
  }

  private get R() {
    return this.lay.stickR;
  }

  private get outerR() {
    return this.R * this.lay.outerK;
  }

  /** Is this point on the stick's half of the screen? */
  private stickSide(x: number) {
    return this.swap ? x > WIDTH / 2 : x < WIDTH / 2;
  }

  /** Fixed stick: its centre on screen. */
  private stickHome() {
    return { x: this.mx(this.lay.stick.x), y: this.lay.stick.y };
  }

  /** The fight button for a touch on the buttons' half: the nearest one. */
  private zoneAt(x: number, y: number): FightButton | null {
    if (y < TOP_BAR_Y || this.stickSide(x)) return null;
    let best: FightButton | null = null;
    let bestD = Infinity;
    for (const id of BUTTON_IDS) {
      const b = this.lay.buttons[id];
      // distance to the circle's edge, so a big button wins over a small one next to it
      const d = Math.hypot(x - this.mx(b.x), y - b.y) - b.r;
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }

  private press(id: FightButton) {
    if (id !== 'block') this.swings.push(id);
    this.flash.set(id, this.scene.time.now);
  }

  protected onDown(id: number, { x, y }: { x: number; y: number }) {
    if (this.editable && this.editDown(id, x, y)) return;
    if (this.stickSide(x)) {
      if (this.stick) return;
      const home = this.lay.fixed && this.rings === 2 ? this.stickHome() : { x, y };
      this.stick = { id, bx: home.x, by: home.y, x, y };
      // picked only by touching the stick itself, not anywhere on its half
      if (this.editable && Math.hypot(x - this.stickHome().x, y - this.stickHome().y) < this.elementBox('stick').r) this.picked = 'stick';
      return;
    }
    const b = this.zoneAt(x, y);
    if (!b) return;
    this.held.set(id, b);
    this.press(b);
    if (this.editable) this.picked = b;
  }

  protected onMove(id: number, { x, y }: { x: number; y: number }) {
    if (this.editable && this.editMove(id, x, y)) return;
    const s = this.stick;
    if (s && s.id === id) {
      s.x = x;
      s.y = y;
      // Joystick 2: the rings stay where they appeared — the outer ring must be reachable by moving the thumb.
      if (this.rings === 2) return;
      // Joystick 1: pulled past the edge sideways or down, the stick follows the thumb. Not up: then the
      // second push (flip) would need the thumb to travel all the way back first.
      const dx = x - s.bx;
      const dy = y - s.by;
      if (Math.abs(dx) > this.R) s.bx = x - Math.sign(dx) * this.R;
      if (dy > this.R) s.by = y - this.R;
      return;
    }
    // sliding the thumb from one button onto another presses that one
    const was = this.held.get(id);
    if (was) {
      const b = this.zoneAt(x, y);
      if (b && b !== was) {
        this.held.set(id, b);
        this.press(b);
      }
    }
  }

  protected onUp(id: number) {
    this.points.delete(id);
    if (this.drag?.id === id) {
      this.drag = null;
      setJoyLayout(this.scheme, this.lay);
    }
    if (this.pinch && (this.pinch.a === id || this.pinch.b === id)) {
      this.pinch = null;
      setJoyLayout(this.scheme, this.lay);
    }
    if (this.stick?.id === id) this.stick = null;
    this.held.delete(id);
  }

  // ---- layout editor (Controls screen): the picked element has a ✥ handle and − / + next to it

  protected override acceptsMouse() {
    return this.editable;
  }

  /** Centre and outer radius of an element on screen. */
  private elementBox(e: EditPick) {
    if (e === 'stick') {
      const h = this.stickHome();
      return { x: h.x, y: h.y, r: this.rings === 2 ? this.outerR + 24 : this.R + 18 };
    }
    const b = this.lay.buttons[e];
    return { x: this.mx(b.x), y: b.y, r: b.r };
  }

  /** Where the picked element's − ✥ + go: above it if there is room, else below, else beside. */
  tools() {
    const { x, y, r } = this.elementBox(this.picked);
    const T = 30; // tool circle radius
    const gap = 2 * T + 10;
    let cy = y - r - T - 12;
    if (cy < TOP_BAR_Y + T + 4) cy = y + r + T + 12;
    let cx = x;
    if (cy > HEIGHT - T - 4) {
      // no room above or below: beside it, towards the middle of the screen
      cy = Phaser.Math.Clamp(y, TOP_BAR_Y + T + 4, HEIGHT - T - 4);
      cx = x < WIDTH / 2 ? x + r + gap * 1.5 : x - r - gap * 1.5;
    }
    cx = Phaser.Math.Clamp(cx, gap + T, WIDTH - gap - T);
    return { minus: { x: cx - gap, y: cy }, move: { x: cx, y: cy }, plus: { x: cx + gap, y: cy }, r: T };
  }

  /** Size of the picked element (stick travel or button radius). */
  private pickedSize() {
    return this.picked === 'stick' ? this.lay.stickR : this.lay.buttons[this.picked].r;
  }

  private setPickedSize(v: number) {
    if (this.picked === 'stick') {
      const [lo, hi] = LAYOUT_LIMITS.stickR;
      this.lay.stickR = Math.round(Phaser.Math.Clamp(v, lo, hi));
    } else {
      const [lo, hi] = LAYOUT_LIMITS.buttonR;
      this.lay.buttons[this.picked].r = Math.round(Phaser.Math.Clamp(v, lo, hi));
    }
  }

  /** A touch on the editor (tools, or a second finger for a pinch): true = taken, not a game touch. */
  private editDown(id: number, x: number, y: number): boolean {
    this.points.set(id, { x, y });
    const now = this.scene.time.now;
    // two fingers down almost together: a pinch (resize the picked element), not a game touch
    const prev = this.lastDown;
    this.lastDown = { id, t: now, picked: this.picked };
    const pp = prev && this.points.get(prev.id);
    if (prev && pp && now - prev.t < 250 && !this.drag) {
      if (this.stick?.id === prev.id) this.stick = null;
      this.held.delete(prev.id);
      this.swings = [];
      // the first finger may have picked something else on its way down: the pinch is for the one picked before
      this.picked = prev.picked;
      this.pinch = { a: prev.id, b: id, d0: Math.max(20, Math.hypot(x - pp.x, y - pp.y)), size0: this.pickedSize() };
      return true;
    }
    const t = this.tools();
    const hit = (p: { x: number; y: number }) => Math.hypot(x - p.x, y - p.y) < t.r + 8;
    if (hit(t.move)) {
      const e = this.elementBox(this.picked);
      const src = this.picked === 'stick' ? this.lay.stick : this.lay.buttons[this.picked];
      // drag by the handle: the element keeps its offset from the finger
      this.drag = { id, dx: this.mx(src.x) - x + (e.x - this.mx(src.x)), dy: src.y - y };
      return true;
    }
    if (hit(t.minus) || hit(t.plus)) {
      const st = this.picked === 'stick' ? LAYOUT_LIMITS.stickR[2] : LAYOUT_LIMITS.buttonR[2];
      this.setPickedSize(this.pickedSize() + (hit(t.plus) ? st : -st));
      setJoyLayout(this.scheme, this.lay);
      return true;
    }
    return false;
  }

  private editMove(id: number, x: number, y: number): boolean {
    if (this.points.has(id)) this.points.set(id, { x, y });
    const pn = this.pinch;
    if (pn && (pn.a === id || pn.b === id)) {
      const a = this.points.get(pn.a);
      const b = this.points.get(pn.b);
      if (a && b) this.setPickedSize(pn.size0 * (Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) / pn.d0));
      return true;
    }
    const d = this.drag;
    if (!d || d.id !== id) return false;
    const pick = this.picked;
    const r = pick === 'stick' ? this.R + 18 : this.lay.buttons[pick].r;
    // keep it on its own half and on the screen
    let sx = this.mx(x + d.dx); // back to the right-hand layout
    const sy = Phaser.Math.Clamp(y + d.dy, TOP_BAR_Y + r * 0.6, HEIGHT - r * 0.4);
    if (pick === 'stick') sx = Phaser.Math.Clamp(sx, r * 0.5, WIDTH / 2 - r * 0.6);
    else sx = Phaser.Math.Clamp(sx, WIDTH / 2 + r * 0.6, WIDTH - r * 0.4);
    const p = pick === 'stick' ? this.lay.stick : this.lay.buttons[pick];
    p.x = sx;
    p.y = sy;
    return true;
  }

  /** The outer ring of Joystick 2 (− / + in the row under the header). */
  resizeOuter(dir: number) {
    const [lo, hi, st] = LAYOUT_LIMITS.outerK;
    this.lay.outerK = Math.round(Phaser.Math.Clamp(this.lay.outerK + dir * st, lo, hi) * 10) / 10;
    setJoyLayout(this.scheme, this.lay);
  }

  setFixed(on: boolean) {
    this.lay.fixed = on;
    setJoyLayout(this.scheme, this.lay);
  }

  resetLayout() {
    const fixed = this.lay.fixed;
    this.lay = defaultLayout();
    this.lay.fixed = fixed;
    setJoyLayout(this.scheme, this.lay);
    this.picked = 'stick';
  }

  /** What the fingers say this frame. Swing presses are handed out once. */
  read(): TouchState {
    const st: TouchState = emptyTouch();
    const R = this.R;
    const s = this.stick;
    if (s) {
      const dx = s.x - s.bx;
      const dy = s.y - s.by;
      st.left = dx < -R * 0.3;
      st.right = dx > R * 0.3;
      // up / down only when the thumb clearly goes that way (running with a wobbly thumb doesn't jump)
      st.up = dy < -R * 0.45 && -dy > Math.abs(dx) * 0.5;
      st.down = dy > R * 0.5 && dy > Math.abs(dx) * 0.8;
      if (this.rings === 2) {
        // Joystick 2: up = jump; on into the outer ring = second jump (flip, wall bounce)
        const outer = inOuterUp(dx, dy, R, this.inOuter, this.lay.outerK);
        if (this.pendingJump) {
          st.jumpPressed = true;
          this.pendingJump = false;
        }
        if (this.armed && st.up) {
          st.jumpPressed = true;
          this.armed = false;
        }
        if (outer && !this.inOuter) {
          // the whole way up in one frame: jump now, flip in the next one
          if (st.jumpPressed) this.pendingJump = true;
          else st.jumpPressed = true;
          this.armed = false;
        }
        this.inOuter = outer;
        if (dy > -R * 0.3) this.armed = true;
        // sideways into the outer ring: a dash that way
        const side = inOuterSide(dx, dy, R, this.inOuterSide, this.lay.outerK);
        if (side && !this.inOuterSide) st.dash = side;
        this.inOuterSide = side;
      }
      // jump: push up. Second jump (flip in the air, wall bounce): a tiny ease-off and push again.
      else if (this.armed) {
        const fire =
          this.troughDy === null
            ? st.up // from rest: clearly up
            : dy < this.troughDy - R * FLICK_K && dy < -R * 0.25; // again: a small flick, still in the upper part
        if (fire) {
          st.jumpPressed = true;
          this.armed = false;
          this.peakDy = dy;
        } else if (this.troughDy !== null) this.troughDy = Math.max(this.troughDy, dy);
      } else {
        this.peakDy = Math.min(this.peakDy, dy);
        if (dy > this.peakDy + R * REARM_K) {
          this.armed = true;
          this.troughDy = dy;
        }
      }
      // back near the middle: the next push is a first jump again
      if (dy > -R * 0.3 && this.armed) this.troughDy = null;
      // Joystick 1: a sideways flick (ease off, push again) = a dash
      if (this.rings === 1) st.dash = sideFlick(this.flick, dx, dy, R, this.scene.time.now);
    } else {
      this.armed = true;
      this.troughDy = null;
      this.inOuter = false;
      this.inOuterSide = 0;
      this.flick = newSideFlick();
    }
    for (const b of this.swings.splice(0)) {
      if (b === 'high') st.swingHigh = true;
      else st.swingLow = true;
    }
    for (const b of this.held.values()) if (b === 'block') st.block = true;
    return st;
  }

  draw() {
    const g = this.g;
    g.clear();
    const now = this.scene.time.now;
    const R = this.R;
    const ed = this.editable;
    // the stick
    const s = this.stick;
    const home = this.stickHome();
    const bx = s ? Phaser.Math.Clamp(s.bx, R, WIDTH - R) : home.x;
    const by = s ? Phaser.Math.Clamp(s.by, TOP_BAR_Y + 5 + R, HEIGHT - 20) : home.y;
    const on = !!s || ed;
    // a fixed stick is drawn where it stays; a floating one rests at home
    if (this.rings === 2) {
      // the outer ring: lit while the thumb is in it
      const outerR = this.outerR + 24;
      const lit = this.inOuter || !!this.inOuterSide;
      if (lit) {
        g.fillStyle(INK, 0.28);
        g.fillCircle(bx, by, outerR);
      }
      g.lineStyle(lit ? 6 : 3, INK, lit ? 0.75 : on ? 0.4 : 0.2);
      g.strokeCircle(bx, by, outerR);
    }
    g.fillStyle(PAPER, on ? 0.35 : 0.2);
    g.fillCircle(bx, by, R + 18);
    g.lineStyle(4, INK, on ? 0.45 : 0.22);
    g.strokeCircle(bx, by, R + 18);
    let kx = bx;
    let ky = by;
    if (s) {
      const dx = s.x - s.bx;
      const dy = s.y - s.by;
      const max = this.inOuter || this.inOuterSide ? this.outerR : R;
      const d = Math.min(max, Math.hypot(dx, dy)) / (Math.hypot(dx, dy) || 1);
      kx += dx * d;
      ky += dy * d;
    }
    g.fillStyle(INK, on ? 0.5 : 0.22);
    g.fillCircle(kx, ky, KNOB_R);
    if (ed && this.picked === 'stick') this.pickRing(home.x, home.y, this.elementBox('stick').r + 8);
    // the buttons
    const heldIds = new Set(this.held.values());
    for (const id of BUTTON_IDS) {
      const b = this.lay.buttons[id];
      const x = this.mx(b.x);
      const lit = heldIds.has(id) || now - (this.flash.get(id) ?? -1e9) < 120;
      g.fillStyle(lit ? INK : PAPER, lit ? 0.45 : ed ? 0.5 : 0.3);
      g.fillCircle(x, b.y, b.r);
      g.lineStyle(4, INK, lit ? 0.7 : ed ? 0.6 : 0.4);
      g.strokeCircle(x, b.y, b.r);
      this.icon(id, x, b.y, lit, b.r / 64);
      if (ed && this.picked === id) this.pickRing(x, b.y, b.r + 10);
    }
    if (ed) this.drawTools();
    else this.editLabel?.setVisible(false);
  }

  /** − ✥ + next to the picked element, and a hint line. */
  private drawTools() {
    const g = this.g;
    const t = this.tools();
    for (const [k, p] of Object.entries({ minus: t.minus, move: t.move, plus: t.plus })) {
      g.fillStyle(0xffffff, 0.95);
      g.fillCircle(p.x, p.y, t.r);
      g.lineStyle(3, INK, 0.9);
      g.strokeCircle(p.x, p.y, t.r);
      g.lineStyle(5, INK, 1);
      if (k !== 'move') g.lineBetween(p.x - 11, p.y, p.x + 11, p.y);
      if (k === 'plus') g.lineBetween(p.x, p.y - 11, p.x, p.y + 11);
      if (k === 'move') {
        // ✥: four arrows
        g.lineStyle(3, INK, 1);
        g.lineBetween(p.x - 15, p.y, p.x + 15, p.y);
        g.lineBetween(p.x, p.y - 15, p.x, p.y + 15);
        g.fillStyle(INK, 1);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ax = p.x + dx * 17, ay = p.y + dy * 17;
          g.fillTriangle(ax + dx * 4, ay + dy * 4, ax - dy * 6 - dx * 4, ay + dx * 6 - dy * 4, ax + dy * 6 - dx * 4, ay - dx * 6 - dy * 4);
        }
      }
    }
    if (!this.editLabel) {
      this.editLabel = this.scene.add.text(WIDTH / 2, TOP_BAR_Y + 34, 'Tap a control to pick it · drag ✥ to move · pinch or − / + to resize', {
        fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '20px', color: hex(INK),
      }).setOrigin(0.5).setDepth(151).setScrollFactor(this.g.scrollFactorX).setAlpha(0.7);
    }
    this.editLabel.setVisible(true);
  }

  /** A dashed ring around the picked element. */
  private pickRing(x: number, y: number, r: number) {
    const g = this.g;
    g.lineStyle(4, INK, 0.9);
    const n = 24;
    for (let i = 0; i < n; i += 2) {
      g.beginPath();
      g.arc(x, y, r, (i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2);
      g.strokePath();
    }
  }

  private icon(id: FightButton, x: number, y: number, lit: boolean, k: number) {
    const g = this.g;
    const c = lit ? PAPER : INK;
    const a = lit ? 0.95 : 0.6;
    g.lineStyle(7 * Math.min(1.2, Math.max(0.7, k)), c, a);
    if (id === 'block') {
      // a shield
      g.beginPath();
      g.moveTo(x - 24 * k, y - 26 * k);
      g.lineTo(x + 24 * k, y - 26 * k);
      g.lineTo(x + 22 * k, y + 4 * k);
      g.lineTo(x, y + 28 * k);
      g.lineTo(x - 22 * k, y + 4 * k);
      g.closePath();
      g.strokePath();
      return;
    }
    // a swing arc with an arrow head: up (swing up) or down (swing down)
    const dir = id === 'high' ? -1 : 1;
    const ex = x + 20 * k;
    const ey = y + dir * 22 * k;
    g.beginPath();
    g.moveTo(x - 24 * k, y - dir * 18 * k);
    g.lineTo(x - 4 * k, y - dir * 2 * k);
    g.lineTo(ex - 6 * k, ey - dir * 6 * k);
    g.strokePath();
    g.fillStyle(c, a);
    g.fillTriangle(ex + 6 * k, ey + dir * 6 * k, ex - 14 * k, ey + dir * 2 * k, ex + 2 * k, ey - dir * 14 * k);
  }

  override destroy() {
    super.destroy();
    this.editLabel?.destroy();
  }
}
