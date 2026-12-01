import Phaser from 'phaser';
import { backButton, makeButton, pointsBadge, shake } from '../game/ui';
import { storage } from '../game/storage';
import { PERK_STAT_MAX, perkBoost, type PerkStat } from '../game/upgrades';
import { isTouch, hint as keyHint } from '../game/touch';
import { menuScene } from '../game/menuChoice';
import { ACC, FONT_HAND, FONT_IMPACT, FONT_SLAB, HEIGHT, INK, INK_FAINT, INK_SOFT, PAPER, WIDTH, hex } from '../game/constants';
import { DEMO_H, DEMO_W, drawPerkDemo } from '../game/perkDemo';
import { PERKS, drawPerkIcon } from '../game/perks';
import { sfx } from '../game/sfx';

export interface PerksSceneData {
  /** Opened from the pause screen (returns there), the main menu, or the Avatar screen (v11: back to it). */
  from?: 'menu' | 'pause' | 'avatar';
  /** From the Avatar screen: where the Avatar screen itself was opened. */
  back?: 'menu' | 'pause' | 'camp';
}

const VIEW_TOP = 118;
const VIEW_H = 500;
const PANEL_H = 152;
const STRIDE = 166;
const PANEL_X = 70;
const PANEL_W = WIDTH - 140;

interface Panel {
  frame: Phaser.GameObjects.Graphics;
  demo: Phaser.GameObjects.Graphics;
  top: number;
}

/**
 * Scrolling list of panels, one per perk: icon + key, what it does, and a small live scene of the hero
 * fighting a zombie with that perk on. ↑ / ↓ move between panels; the chosen one plays its scene.
 * Fingers: drag the list up and down (it keeps rolling a little), tap a panel to choose it;
 * ▲ / ▼ at the edges show there is more (tap them to scroll a panel).
 */
export class PerksScene extends Phaser.Scene {
  private from: 'menu' | 'pause' | 'avatar' = 'menu';
  private back: 'menu' | 'pause' | 'camp' = 'menu';
  private secsTexts: Phaser.GameObjects.Text[] = [];
  private upTexts: { time: Phaser.GameObjects.Text; power: Phaser.GameObjects.Text }[] = [];
  private badge?: () => void;
  private panels: Panel[] = [];
  private focus = 0;
  private list!: Phaser.GameObjects.Container;
  private t = 0;
  /** How far the list is scrolled (px) and how fast it rolls after a flick (px/s). */
  private scroll = 0;
  private vel = 0;
  private drag: { y0: number; s0: number; lastY: number; lastT: number; moved: boolean } | null = null;
  /** The last touch was a drag, not a tap: don't choose the panel under it. */
  private dragged = false;
  private arrows: Phaser.GameObjects.Text[] = [];

  constructor() {
    super('Perks');
  }

  init(data: PerksSceneData) {
    this.from = data?.from ?? 'menu';
    this.back = data?.back ?? 'menu';
    this.secsTexts = [];
    this.upTexts = [];
    this.panels = [];
    this.focus = 0;
    this.t = 0;
    this.scroll = 0;
    this.vel = 0;
    this.drag = null;
    this.arrows = [];
  }

  create() {
    // over the paused game (v11: opened from the pause menu or the camp)
    this.scene.bringToTop();
    const bg = this.add.graphics();
    bg.fillStyle(PAPER, this.from === 'menu' ? 1 : 0.97);
    bg.fillRect(0, 0, WIDTH, HEIGHT);
    // header and footer bands sit above the scrolling list
    const bands = this.add.graphics().setDepth(10);
    bands.fillStyle(PAPER, 1);
    bands.fillRect(0, 0, WIDTH, VIEW_TOP - 8);
    bands.fillRect(0, VIEW_TOP + VIEW_H + 6, WIDTH, HEIGHT);
    this.add.text(WIDTH / 2, 44, 'PERKS', { fontFamily: FONT_IMPACT, fontSize: '60px', color: hex(INK) }).setOrigin(0.5).setDepth(11);
    this.add.text(WIDTH / 2, 92, keyHint('Press 1 … 9, 0 in the game to switch a perk on. Each one is used up and works for a few seconds.', 'In the game, tap a perk at the top of the screen to switch it on. Each one is used up and works for a few seconds.'), {
      fontFamily: FONT_SLAB, fontSize: '18px', color: hex(INK_SOFT),
    }).setOrigin(0.5).setDepth(11);

    this.list = this.add.container(0, VIEW_TOP);

    PERKS.forEach((p, i) => {
      const top = i * STRIDE;
      const frame = this.add.graphics();
      const icon = this.add.graphics();
      const cx = PANEL_X + 66, cy = top + PANEL_H / 2 - 8;
      icon.fillStyle(0xffffff, 1);
      icon.fillCircle(cx, cy, 40);
      icon.lineStyle(3.5, INK, 1);
      icon.strokeCircle(cx, cy, 40);
      icon.lineStyle(2, ACC.main, 0.9);
      icon.strokeCircle(cx, cy, 34);
      drawPerkIcon(icon, p.id, cx, cy, 28, ACC.main);
      const key = this.add.text(cx, cy + 46, `key ${p.key}`, { fontFamily: FONT_IMPACT, fontSize: '18px', color: hex(INK_SOFT) }).setOrigin(0.5, 0);
      const name = this.add.text(PANEL_X + 140, top + 20, p.name, { fontFamily: FONT_IMPACT, fontSize: '32px', color: hex(INK) });
      const secs = this.add.text(name.x + name.width + 14, top + 28, `${Math.round(p.durationMs / 1000)} seconds`, {
        fontFamily: FONT_SLAB, fontSize: '19px', color: hex(ACC.main),
      });
      const info = this.add.text(PANEL_X + 140, top + 66, p.info, { fontFamily: FONT_SLAB, fontSize: '19px', color: hex(INK), wordWrap: { width: 410 }, lineSpacing: 4 });
      // v11: two upgrade buttons — duration and power (added above the panel's tap zone)
      const upObjs: Phaser.GameObjects.GameObject[] = [];
      const ups = (['time', 'power'] as PerkStat[]).map((stat, k) => {
        const bx = PANEL_X + PANEL_W - DEMO_W - 8 - 14 - 105, by = top + 38 + k * 62;
        const b = makeButton(this, {
          x: bx, y: by, w: 210, h: 44, label: stat === 'time' ? '+1  TIME' : '+1  POWER', fontSize: 20, color: INK, border: INK,
          onClick: () => {
            // a button scrolled under the header / footer is hidden but still there: only taps inside the view count
            const py = this.input.activePointer.y;
            if (!this.dragged && py >= VIEW_TOP && py <= VIEW_TOP + VIEW_H) this.spend(i, stat, b.container);
          },
        });
        const t = this.add.text(bx, by + 24, '', { fontFamily: FONT_SLAB, fontSize: '13px', color: hex(INK_SOFT) }).setOrigin(0.5, 0);
        upObjs.push(b.container, t);
        return t;
      });
      this.upTexts.push({ time: ups[0], power: ups[1] });
      this.secsTexts.push(secs);
      const demo = this.add.graphics();
      const hit = this.add.zone(PANEL_X + PANEL_W / 2, top + PANEL_H / 2, PANEL_W, PANEL_H).setInteractive({ useHandCursor: true });
      hit.on('pointerup', () => {
        if (!this.dragged) this.setFocus(i);
      });
      this.list.add([frame, icon, key, name, secs, info, demo, hit, ...upObjs]);
      this.panels.push({ frame, demo, top });
      this.drawDemo(i, 1.3); // a still frame until the panel is chosen
    });

    this.add.text(WIDTH / 2, HEIGHT - 70,
      'Get perks: one free pick on level 0 of every chapter  ·  break things that wobble, put out candles, scare birds  ·  big zombies sometimes drop one, giants drop three', {
        fontFamily: FONT_HAND, fontSize: '18px', color: hex(INK), align: 'center', wordWrap: { width: 1180 },
      }).setOrigin(0.5).setDepth(11);
    if (!isTouch()) this.add.text(WIDTH / 2, HEIGHT - 30, '↑ ↓  choose     ←  +1 time     →  +1 power     Esc  back', { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '22px', color: hex(INK) }).setOrigin(0.5).setDepth(11);
    backButton(this, () => this.close(), false);
    this.badge = pointsBadge(this, WIDTH - 80, 56, false, () => storage.freePoints());
    this.refreshUps();

    // ▲ / ▼: there is more above / below
    this.arrows = [-1, 1].map((d) => {
      const t = this.add.text(WIDTH - 34, d < 0 ? VIEW_TOP + 18 : VIEW_TOP + VIEW_H - 18, d < 0 ? '▲' : '▼', {
        fontFamily: FONT_SLAB, fontSize: '30px', color: hex(INK),
      }).setOrigin(0.5).setDepth(12).setPadding(14, 10, 14, 10).setInteractive({ useHandCursor: true });
      t.on('pointerup', () => this.setFocus(this.focus + d));
      return t;
    });
    // drag to scroll
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.dragged = false;
      if (p.y < VIEW_TOP || p.y > VIEW_TOP + VIEW_H) return;
      this.tweens.killTweensOf(this);
      this.vel = 0;
      this.drag = { y0: p.y, s0: this.scroll, lastY: p.y, lastT: this.time.now, moved: false };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const d = this.drag;
      if (!d || !p.isDown) return;
      if (!d.moved && Math.abs(p.y - d.y0) > 10) {
        d.moved = true;
        this.dragged = true; // set now: the panel's own pointerup fires before the scene's
      }
      if (!d.moved) return;
      const now = this.time.now;
      const dt = Math.max(1, now - d.lastT);
      this.vel = (-(p.y - d.lastY) / dt) * 1000 * 0.6 + this.vel * 0.4;
      d.lastY = p.y;
      d.lastT = now;
      this.setScroll(d.s0 - (p.y - d.y0));
    });
    this.input.on('pointerup', () => {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (!d.moved) this.vel = 0;
    });

    const kb = this.input.keyboard!;
    kb.on('keydown-UP', () => this.setFocus(this.focus - 1));
    kb.on('keydown-DOWN', () => this.setFocus(this.focus + 1));
    kb.on('keydown-W', () => this.setFocus(this.focus - 1));
    kb.on('keydown-S', () => this.setFocus(this.focus + 1));
    kb.on('keydown-ESC', () => this.close());
    // v11: ← = +1 duration, → = +1 power on the chosen perk
    // (a held key repeats: only the first press spends — points can't be taken back)
    const once = (stat: PerkStat) => (e: KeyboardEvent) => {
      if (!e.repeat) this.spend(this.focus, stat);
    };
    kb.on('keydown-LEFT', once('time'));
    kb.on('keydown-RIGHT', once('power'));
    kb.on('keydown-A', once('time'));
    kb.on('keydown-D', once('power'));
    kb.on('keydown-BACKSPACE', () => this.close());
    this.input.on('wheel', (_p: unknown, _o: unknown, _dx: number, dy: number) => this.setFocus(this.focus + Math.sign(dy)));
    this.setFocus(0, true);
  }

  private setFocus(i: number, instant = false, noScroll = false) {
    const n = Phaser.Math.Clamp(i, 0, this.panels.length - 1);
    if (n !== this.focus && !instant) sfx.click();
    this.drawDemo(this.focus, 1.3);
    this.focus = n;
    this.t = 0;
    this.panels.forEach((p, k) => this.drawFrame(p, k === n));
    if (noScroll) return;
    // keep the chosen panel in view (centred when possible)
    const target = Phaser.Math.Clamp(this.panels[n].top + PANEL_H / 2 - VIEW_H / 2, 0, this.maxScroll());
    this.tweens.killTweensOf(this);
    this.vel = 0;
    if (instant) this.setScroll(target);
    else this.tweens.add({ targets: this, scroll: target, duration: 220, ease: 'Cubic.Out', onUpdate: () => this.setScroll(this.scroll) });
  }

  private maxScroll() {
    return Math.max(0, this.panels.length * STRIDE - (STRIDE - PANEL_H) - VIEW_H);
  }

  private setScroll(v: number) {
    this.scroll = Phaser.Math.Clamp(v, 0, this.maxScroll());
    this.list.y = VIEW_TOP - this.scroll;
    this.arrows[0]?.setAlpha(this.scroll > 4 ? 0.85 : 0);
    this.arrows[1]?.setAlpha(this.scroll < this.maxScroll() - 4 ? 0.85 : 0);
  }

  /** After a drag: the panel nearest the middle of the view plays its scene. */
  private focusMiddle() {
    const mid = this.scroll + VIEW_H / 2;
    let best = 0;
    this.panels.forEach((p, i) => {
      if (Math.abs(p.top + PANEL_H / 2 - mid) < Math.abs(this.panels[best].top + PANEL_H / 2 - mid)) best = i;
    });
    if (best !== this.focus) this.setFocus(best, true, true); // quietly: no click while rolling
  }

  private drawFrame(p: Panel, focused: boolean) {
    const g = p.frame;
    g.clear();
    g.fillStyle(0xffffff, focused ? 1 : 0.6);
    g.fillRoundedRect(PANEL_X, p.top, PANEL_W, PANEL_H, 14);
    if (focused) {
      g.lineStyle(9, ACC.main, 0.25);
      g.strokeRoundedRect(PANEL_X - 4, p.top - 4, PANEL_W + 8, PANEL_H + 8, 17);
    }
    g.lineStyle(focused ? 4 : 2, focused ? INK : INK_FAINT, 1);
    g.strokeRoundedRect(PANEL_X, p.top, PANEL_W, PANEL_H, 14);
    // the demo window
    const dx = PANEL_X + PANEL_W - DEMO_W - 8, dy = p.top + 6;
    g.fillStyle(0xf7f6f1, 1);
    g.fillRect(dx, dy, DEMO_W, DEMO_H);
    g.lineStyle(2, focused ? INK : INK_FAINT, 1);
    g.strokeRect(dx, dy, DEMO_W, DEMO_H);
  }

  private drawDemo(i: number, time: number) {
    const p = this.panels[i];
    if (!p) return;
    p.demo.clear();
    drawPerkDemo(p.demo, PERKS[i].id, time, PANEL_X + PANEL_W - DEMO_W - 8, p.top + 6);
  }

  update(_t: number, dms: number) {
    const dt = Math.min(dms, 50) / 1000;
    this.t += dt;
    // a flick keeps the list rolling for a moment
    if (!this.drag && Math.abs(this.vel) > 1) {
      this.setScroll(this.scroll + this.vel * dt);
      this.vel *= Math.pow(0.04, dt);
      if (Math.abs(this.vel) < 30 || this.scroll <= 0 || this.scroll >= this.maxScroll()) {
        this.vel = 0;
        this.focusMiddle();
      }
    } else if (this.drag?.moved) this.focusMiddle();
    this.drawDemo(this.focus, this.t);
  }

  /** v11: one point into a perk's duration or power (can't be taken back). */
  private spend(i: number, stat: PerkStat, target?: Phaser.GameObjects.Container) {
    if (!storage.spend({ perk: PERKS[i].id, stat })) {
      sfx.denied();
      if (target) shake(this, target);
      return;
    }
    if (!target) sfx.click(); // a button plays its own click
    if (target) {
      this.tweens.killTweensOf(target);
      target.setScale(1);
      this.tweens.add({ targets: target, scale: 1.1, duration: 80, yoyo: true });
    }
    if (i !== this.focus) this.setFocus(i);
    this.refreshUps();
  }

  private refreshUps() {
    const u = storage.getUpgrades();
    PERKS.forEach((p, i) => {
      const b = perkBoost(u, p.id);
      const pts = u.perks[p.id] ?? { time: 0, power: 0 };
      this.secsTexts[i]?.setText(`${Math.round(p.durationMs / 1000) + b.extra} seconds` + (b.power > 1 ? `  ·  power ×${b.power}` : ''));
      this.upTexts[i]?.time.setText(`${pts.time}/${PERK_STAT_MAX}  ·  +1 s per 2 points`);
      this.upTexts[i]?.power.setText(`${pts.power}/${PERK_STAT_MAX}  ·  ×${b.power}` + (b.power < 4 ? `, ×${b.power + 1} at ${b.power * 10}` : ' (max)'));
    });
    this.badge?.();
  }

  private close() {
    sfx.click();
    if (this.from === 'avatar') {
      this.scene.start('Avatar', { from: this.back });
      return;
    }
    if (this.from === 'pause') {
      this.scene.stop();
      this.scene.launch('Pause');
    } else this.scene.start(menuScene());
  }
}
