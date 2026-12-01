import Phaser from 'phaser';
import { ARENA_LEFT, ARENA_RIGHT, FONT_SLAB, GROUND_Y, HEIGHT, INK, INK_FAINT, INK_SOFT, PAPER, WIDTH, hex, setAccent, ACC } from '../game/constants';
import { SCHEMES, schemeAvailable, type SchemeId } from '../game/controls';
import { Dummy } from '../game/Dummy';
import { drawFigure, pose } from '../game/figure';
import { addGameKeys, keyboardInput, mergeTouch, type GameKeys } from '../game/keyInput';
import { NO_PERKS, Player, type PlayerHost, type Rect, type SwingKind } from '../game/Player';
import { sfx } from '../game/sfx';
import { storage } from '../game/storage';
import type { TouchInput } from '../game/TouchInput';
import { createTouch } from '../game/touchSchemes';

/**
 * The live practice ground under the Controls screen header: ground, one ledge, the hero and a dummy.
 * The controls of the scheme on screen are drawn where they are in the game, so you can try them at once.
 * The keyboard works here too (it always does). The Controls scene slides this one sideways.
 */

export interface PracticeData {
  scheme: SchemeId;
  /** Slide in from this side (-1 left, 1 right), 0 = just appear. */
  from?: number;
}

const LEDGE = { x: 330, y: 470, w: 240 };
const DUMMY_X = 900;
const overlap = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export class PracticeScene extends Phaser.Scene implements PlayerHost {
  private scheme: SchemeId = 'keyboard';
  private from = 0;
  private player?: Player;
  private dummy?: Dummy;
  private energyG?: Phaser.GameObjects.Graphics;
  private keys!: GameKeys;
  private touch?: TouchInput;
  private bloodR!: Phaser.GameObjects.Particles.ParticleEmitter;
  private bloodL!: Phaser.GameObjects.Particles.ParticleEmitter;
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  /** Sliding out or in: no input. */
  sliding = false;

  get touchControls() {
    return this.touch;
  }

  constructor() {
    super('Practice');
  }

  init(data: PracticeData) {
    this.scheme = data.scheme ?? 'keyboard';
    this.from = data.from ?? 0;
    this.player = undefined;
    this.dummy = undefined;
    this.energyG = undefined;
    this.touch = undefined;
    this.sliding = false;
  }

  create() {
    setAccent(0);
    const live = schemeAvailable(this.scheme);
    this.physics.world.setBounds(ARENA_LEFT, -400, ARENA_RIGHT - ARENA_LEFT, GROUND_Y + 400);
    this.physics.world.gravity.y = 2000;
    this.physics.world.timeScale = 1;
    const g = this.add.graphics();
    g.fillStyle(live ? PAPER : 0xcfcfca, 1);
    g.fillRect(-WIDTH, 0, WIDTH * 3, HEIGHT);
    // ground
    g.lineStyle(4, live ? INK : INK_SOFT, 1);
    g.lineBetween(0, GROUND_Y + 2, WIDTH, GROUND_Y + 2);
    g.fillStyle(live ? INK_FAINT : 0xb0b0aa, 0.5);
    g.fillRect(0, GROUND_Y + 4, WIDTH, HEIGHT - GROUND_Y);
    if (this.scheme === 'keyboard') this.drawKeys(live);
    if (this.scheme === 'simple') this.drawSimpleHints();
    if (this.scheme === 'joy1' || this.scheme === 'joy2') this.drawJoyHints(this.scheme);
    if (!live) {
      // a phone: the keyboard is only shown, there is nothing to try
      this.add.text(WIDTH / 2, 520, 'For computers', { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '40px', color: hex(INK_SOFT) }).setOrigin(0.5);
      this.slideIn();
      return;
    }
    // the ledge
    g.fillStyle(INK, 1);
    g.fillRect(LEDGE.x - LEDGE.w / 2, LEDGE.y, LEDGE.w, 10);
    g.lineStyle(3, INK_SOFT, 1);
    g.lineBetween(LEDGE.x - LEDGE.w / 2 + 20, LEDGE.y + 10, LEDGE.x - LEDGE.w / 2 + 40, GROUND_Y);
    g.lineBetween(LEDGE.x + LEDGE.w / 2 - 20, LEDGE.y + 10, LEDGE.x + LEDGE.w / 2 - 40, GROUND_Y);

    this.player = new Player(this, this, 520, storage.getWeapon() ?? 'sword', storage.getProfile());
    this.player.fx = { ...NO_PERKS };
    this.player.god = true;
    const zone = this.add.zone(LEDGE.x, LEDGE.y + 6, LEDGE.w, 12);
    this.physics.add.existing(zone, true);
    const b = zone.body as Phaser.Physics.Arcade.StaticBody;
    b.checkCollision.down = false;
    b.checkCollision.left = false;
    b.checkCollision.right = false;
    this.physics.add.collider(this.player.zone, zone);
    this.dummy = new Dummy(this, DUMMY_X);

    const blood = (angle: { min: number; max: number }) =>
      this.add.particles(0, 0, 'dot', {
        speed: { min: 120, max: 420 }, angle, gravityY: 1100, lifespan: { min: 500, max: 1000 },
        scale: { start: 1.1, end: 0.4 }, tint: [ACC.main, ACC.dark], emitting: false,
      }).setDepth(30);
    this.bloodR = blood({ min: -70, max: 15 });
    this.bloodL = blood({ min: 165, max: 250 });
    this.dust = this.add.particles(0, 0, 'dot', {
      speed: { min: 40, max: 160 }, angle: { min: -160, max: -20 }, gravityY: 500, lifespan: { min: 300, max: 700 },
      scale: { start: 0.9, end: 0.2 }, tint: INK_SOFT, alpha: { start: 0.6, end: 0 }, emitting: false,
    }).setDepth(25);

    this.keys = addGameKeys(this);
    // drawn on a computer too (to see how it looks); only fingers move it
    {
      this.touch = createTouch(this, { perkSlot: () => ({ x: -999, y: -999 }), perkSlots: 0, onPerk: () => {}, onPause: () => {}, pauseAt: null, inAir: () => !!this.player && !this.player.onGround }, this.scheme, { inWorld: true, editable: true });
    }
    this.slideIn();
    (window as unknown as { __practice?: PracticeScene }).__practice = this;
  }

  /** Hands switched on the Controls screen: the controls move over at once. */
  handsChanged() {
    this.touch?.reset();
  }

  private slideIn() {
    const cam = this.cameras.main;
    if (!this.from) return;
    cam.scrollX = -this.from * WIDTH;
    this.sliding = true;
    this.tweens.add({ targets: cam, scrollX: 0, duration: 260, ease: 'Cubic.easeOut', onComplete: () => (this.sliding = false) });
  }

  /** Flipping to the next (1) / previous (-1) scheme: this ground slides away left / right, then call done. */
  slideOut(dir: number, done: () => void) {
    this.sliding = true;
    this.touch?.reset();
    this.tweens.add({ targets: this.cameras.main, scrollX: dir * WIDTH, duration: 220, ease: 'Cubic.easeIn', onComplete: done });
  }

  /**
   * Simple: how to play it, drawn on the wall like a cave painting (still pictures, no animation):
   * a thumb swipes up-and-sideways on each side and the hero flips that way; a thumb taps and the hero swings.
   */
  private drawSimpleHints() {
    const g = this.add.graphics().setDepth(1);
    const c = 0x8a7f72; // dull ochre-grey, like paint on a rock
    const a = 0.55;
    const weapon = storage.getWeapon() ?? 'sword';
    const stand = pose({ lean: 0.06, fThigh: 0.16, fShin: 0.04, bThigh: -0.18, bShin: -0.06, fUpper: 0.55, fFore: 1.45, bUpper: -0.25, bFore: 0.35, weapon: 2.55 });
    const tuck = pose({ lean: 0.6, head: 0.3, fThigh: 2.0, fShin: 0.3, bThigh: 1.7, bShin: 0.0, fUpper: 1.2, fFore: 2.4, bUpper: 0.8, bFore: 2.2, weapon: 2.4 });
    const dashP = pose({ lean: 0.55, head: -0.25, fThigh: 1.15, fShin: -0.2, bThigh: -0.75, bShin: -0.55, fUpper: 1.25, fFore: 1.6, bUpper: -1.3, bFore: -0.9, weapon: 2.0 });
    const swing = pose({ lean: -0.12, fThigh: 0.35, fShin: 0.05, bThigh: -0.3, bShin: -0.1, fUpper: 2.6, fFore: 2.85, bUpper: -0.9, bFore: -0.6, weapon: 3.0 });
    const fig = (x: number, y: number, dir: number, p: ReturnType<typeof pose>, rot = 0) =>
      drawFigure(g, x, y, dir, 0.6, { ...p, rot }, { kind: 'player', weapon, ink: c, alpha: a });
    /** A thumb: a rounded finger with a nail, pointing up. */
    const thumb = (x: number, y: number) => {
      g.lineStyle(4, c, a);
      g.strokeRoundedRect(x - 15, y - 26, 30, 62, 14);
      g.strokeRoundedRect(x - 9, y - 20, 18, 18, 6);
    };
    const arrow = (x0: number, y0: number, x1: number, y1: number) => {
      g.lineStyle(5, c, a);
      g.lineBetween(x0, y0, x1, y1);
      const ang = Math.atan2(y1 - y0, x1 - x0);
      g.fillStyle(c, a);
      g.fillTriangle(
        x1 + Math.cos(ang) * 10, y1 + Math.sin(ang) * 10,
        x1 + Math.cos(ang + 2.5) * 16, y1 + Math.sin(ang + 2.5) * 16,
        x1 + Math.cos(ang - 2.5) * 16, y1 + Math.sin(ang - 2.5) * 16,
      );
    };
    /** Swipe up-and-sideways on one side → the hero flips that way (start, upside down, landing). */
    const flipPicture = (cx: number, dir: number) => {
      thumb(cx - dir * 130, 420);
      arrow(cx - dir * 130, 382, cx - dir * 80, 330);
      // the jump: a dashed arc with three hero figures along it
      const x0 = cx - 30 * dir, x1 = cx + 160 * dir, top = 300, base = 450;
      g.lineStyle(3, c, a * 0.8);
      for (let i = 0; i < 20; i += 2) {
        const t0 = i / 20, t1 = (i + 1) / 20;
        const p = (t: number) => ({ x: x0 + (x1 - x0) * t, y: base - (base - top) * 4 * t * (1 - t) });
        g.lineBetween(p(t0).x, p(t0).y, p(t1).x, p(t1).y);
      }
      fig(x0, base, dir, stand);
      fig((x0 + x1) / 2, top + 30, dir, tuck, Math.PI);
      fig(x1, base, dir, stand);
    };
    flipPicture(260, 1);
    flipPicture(WIDTH - 260, -1);
    // tap → swing
    const tx = WIDTH / 2;
    thumb(tx - 60, 420);
    g.lineStyle(3, c, a);
    for (let i = 0; i < 6; i++) {
      // little rays where the thumb hits the screen
      const ang = -Math.PI / 2 + (i - 2.5) * 0.45;
      g.lineBetween(tx - 60 + Math.cos(ang) * 40, 394 + Math.sin(ang) * 40, tx - 60 + Math.cos(ang) * 54, 394 + Math.sin(ang) * 54);
    }
    fig(tx + 40, 450, 1, swing);
    const label = (x: number, y: number, t: string) =>
      this.add.text(x, y, t, { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '20px', color: hex(c) }).setOrigin(0.5).setAlpha(0.85).setDepth(1);
    label(260, 272, 'swipe up-right: flip');
    label(WIDTH - 260, 272, 'swipe up-left: flip');
    label(tx, 272, 'tap: swing');
    // v10: swipe sideways → dash (a thumb in the middle, an arrow each way, the hero sliding off with speed lines)
    const dy = 238;
    thumb(tx, dy - 14);
    arrow(tx - 26, dy - 20, tx - 110, dy - 20);
    arrow(tx + 26, dy - 20, tx + 110, dy - 20);
    for (const d of [-1, 1]) {
      const fx = tx + d * 190;
      fig(fx, dy + 16, d, dashP);
      g.lineStyle(3, c, a * 0.8);
      for (let i = 0; i < 3; i++) g.lineBetween(fx - d * (34 + i * 6), dy - 30 + i * 14, fx - d * (70 + i * 10), dy - 30 + i * 14);
    }
    label(tx, 158, 'swipe left / right: dash');
  }

  /** Joysticks: how to flip and dash with the stick, written on the wall. */
  private drawJoyHints(id: 'joy1' | 'joy2') {
    const c = 0x8a7f72;
    const t = id === 'joy1'
      ? 'stick up: jump · ease off and up again in the air: flip\nstick to a side: walk · ease off and push again: dash'
      : 'stick up: jump · on up into the outer ring: flip\nstick to a side: walk · on into the outer ring: dash';
    this.add.text(WIDTH / 2, 215, t, { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '20px', color: hex(c), align: 'center', lineSpacing: 6 })
      .setOrigin(0.5, 0).setAlpha(0.85).setDepth(1);
  }

  /** The keys and what they do, on the wall behind the ground. */
  private drawKeys(live: boolean) {
    const ink = live ? INK : INK_SOFT;
    const g = this.add.graphics();
    const key = (x: number, y: number, label: string, w = 54) => {
      g.fillStyle(live ? 0xffffff : 0xdcdcd6, 1);
      g.fillRoundedRect(x - w / 2, y - 27, w, 54, 8);
      g.lineStyle(3, ink, 1);
      g.strokeRoundedRect(x - w / 2, y - 27, w, 54, 8);
      this.add.text(x, y, label, { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: label.length > 2 ? '18px' : '26px', color: hex(ink) }).setOrigin(0.5);
    };
    const note = (x: number, y: number, s: string) => this.add.text(x, y, s, { fontFamily: FONT_SLAB, fontSize: '19px', color: hex(ink), align: 'center' }).setOrigin(0.5, 0);
    // movement: arrows + Space
    const ax = 250, ay = 250;
    key(ax, ay - 60, '↑');
    key(ax - 60, ay, '←');
    key(ax, ay, '↓');
    key(ax + 60, ay, '→');
    key(ax, ay + 70, 'Space', 170);
    note(ax, ay + 108, '← → walk · double-tap = dash\n↑ / Space jump · ↑ again in the air = flip\n↓ duck');
    // fighting: W S A D
    const wx = 640, wy = 250;
    key(wx, wy - 60, 'W');
    key(wx - 60, wy, 'A');
    key(wx, wy, 'S');
    key(wx + 60, wy, 'D');
    note(wx, wy + 48, 'W swing up · S swing down\nA / D block (hold)');
    // the rest
    const rx = 1010, ry = 220;
    key(rx - 90, ry, '1…0', 90);
    note(rx + 40, ry - 12, 'perks').setOrigin(0, 0);
    key(rx - 90, ry + 70, 'Esc', 90);
    note(rx + 40, ry + 58, 'pause').setOrigin(0, 0);
    key(rx - 90, ry + 140, 'M', 90);
    note(rx + 40, ry + 128, 'sound').setOrigin(0, 0);
  }

  update(_t: number, deltaMs: number) {
    const p = this.player;
    if (!p) return;
    const dt = Math.min(deltaMs, 50) / 1000;
    this.touch?.draw();
    const input = keyboardInput(this.keys);
    if (this.touch) mergeTouch(input, this.touch.read());
    if (this.sliding) {
      input.left = input.right = input.down = input.jumpPressed = input.swingHigh = input.swingLow = input.block = false;
      input.dash = 0;
    }
    p.update(dt, input);
    this.dummy?.update(dt, p.x);
    this.drawEnergy(p);
  }

  /** Dash energy (v10): small cells over the hero's head, only while it isn't full. */
  private drawEnergy(p: Player) {
    const g = (this.energyG ??= this.add.graphics().setDepth(40));
    g.clear();
    if (p.energy >= p.maxEnergy) return;
    const cells = Math.round(p.maxEnergy / p.dashCost);
    const cw = 26, gap = 4, h = 6;
    const x0 = p.x - (cells * cw + (cells - 1) * gap) / 2;
    const y = p.hurtbox().top - 22;
    for (let i = 0; i < cells; i++) {
      const x = x0 + i * (cw + gap);
      const f = Phaser.Math.Clamp((p.energy - i * p.dashCost) / p.dashCost, 0, 1);
      g.fillStyle(0xffffff, 1);
      g.fillRect(x, y, cw, h);
      g.fillStyle(f >= 1 ? ACC.main : 0x999999, 1);
      g.fillRect(x, y, cw * f, h);
      g.lineStyle(2, INK, 1);
      g.strokeRect(x, y, cw, h);
    }
  }

  // ---- PlayerHost
  playerSwing(player: Player, kind: SwingKind, box: Rect, hitOnce: Set<unknown>) {
    const d = this.dummy;
    if (!d || hitOnce.has(d) || !overlap(box, d.hurtbox())) return;
    hitOnce.add(d);
    const dir = player.flipping ? Math.sign(d.x - player.x) || player.facing : player.facing;
    d.hit(kind, dir);
    const at = d.hitPoint(kind, dir);
    (dir > 0 ? this.bloodR : this.bloodL).explode(12, at.x, at.y);
    sfx.hit(false);
  }

  playerDied() {
    /* the hero is god here */
  }

  dustAt(x: number, y: number, n: number) {
    this.dust.explode(n, x, y);
  }

  nearestAhead(x: number, dir: number): number | null {
    const d = this.dummy;
    if (!d) return null;
    const hb = d.hurtbox();
    const edge = dir > 0 ? hb.left - x : x - hb.right;
    return edge >= 0 ? edge : null;
  }

  throwSpear() {
    /* no spears here */
  }

  /** A dash rams the dummy: it swings back on its spring, and the hero slides through. */
  ram(_player: Player, box: Rect, dir: number, rammed: Set<unknown>, charge: number) {
    const d = this.dummy;
    if (!d || !overlap(box, d.hurtbox())) return { charge, touching: false };
    if (!rammed.has(d)) {
      rammed.add(d);
      d.hit('high', dir);
      sfx.block();
      charge -= 12;
    }
    return { charge, touching: true };
  }

  static titleOf(id: SchemeId) {
    return SCHEMES.find((s) => s.id === id)?.title ?? id;
  }
}
