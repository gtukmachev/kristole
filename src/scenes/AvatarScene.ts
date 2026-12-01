import Phaser from 'phaser';
import { hint as keyHint, isTouch } from '../game/touch';
import { menuScene } from '../game/menuChoice';
import { FONT_IMPACT, FONT_SLAB, MENU_ORANGE, MENU_PALE, MENU_WHITE, MENU_YELLOW, PAPER, WIDTH, hex } from '../game/constants';
import { drawFigure, pose } from '../game/figure';
import { sfx } from '../game/sfx';
import { storage, type Headgear, type Profile } from '../game/storage';
import { GridNav, backButton, buttonItem, makeButton, pointsBadge, shake, type Button } from '../game/ui';
import { HERO_STATS, heroCap, levelOf, type HeroStat } from '../game/upgrades';

export interface AvatarSceneData {
  /** v11: where it was opened: the main menu, the pause menu or the chapter's camp (returns there). */
  from?: 'menu' | 'pause' | 'camp';
}
import { menuBackdrop } from './MenuScene';

const HEADGEAR: { id: Headgear; label: string }[] = [
  { id: 'headband', label: 'Headband' },
  { id: 'hood', label: 'Hood' },
  { id: 'hat', label: 'Hat' },
  { id: 'none', label: 'Nothing' },
];

const PREVIEW_POSE = pose({ lean: 0.06, fThigh: 0.2, fShin: 0.05, bThigh: -0.2, bShin: -0.08, fUpper: 0.55, fFore: 1.45, bUpper: -0.25, bFore: 0.35, weapon: 2.75 });

export class AvatarScene extends Phaser.Scene {
  private profile!: Profile;
  private preview!: Phaser.GameObjects.Graphics;
  private nameText!: Phaser.GameObjects.Text;
  private gearText!: Phaser.GameObjects.Text;
  private editEndedAt = -1e9;
  private nameInput?: HTMLInputElement;
  private editingName = false;
  private t = 0;
  private editStartedAt = 0;
  private nameBefore = 'PLAYER';
  private switchText?: Phaser.GameObjects.Text;
  private from: 'menu' | 'pause' | 'camp' = 'menu';
  private statTexts = new Map<HeroStat, { pts: Phaser.GameObjects.Text; info: Phaser.GameObjects.Text }>();
  private badge?: () => void;
  private lvlText?: Phaser.GameObjects.Text;
  private xpBar?: Phaser.GameObjects.Graphics;

  constructor() {
    super('Avatar');
  }

  init(data: AvatarSceneData) {
    this.from = data?.from ?? 'menu';
    this.statTexts = new Map();
  }

  create() {
    // over the paused game (v11: opened from the pause menu or the camp)
    this.scene.bringToTop();
    if (this.from === 'menu') sfx.playMusic('menu');
    this.profile = storage.getProfile();
    menuBackdrop(this);
    this.add.text(WIDTH / 2, 60, 'AVATAR', { fontFamily: FONT_IMPACT, fontSize: '64px', color: hex(MENU_ORANGE) }).setOrigin(0.5);

    // Preview on a paper card, the way the fighter looks in the game.
    const card = this.add.graphics();
    card.fillStyle(PAPER, 1);
    card.fillRect(60, 130, 290, 420);
    card.lineStyle(5, MENU_WHITE, 1);
    card.strokeRect(60, 130, 290, 420);
    card.lineStyle(4, 0x111111, 1);
    card.lineBetween(80, 510, 330, 510);
    this.preview = this.add.graphics();
    // v11: the player level and experience under the card
    this.lvlText = this.add.text(205, 572, '', { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '26px', color: hex(MENU_YELLOW), align: 'center' }).setOrigin(0.5, 0);
    this.xpBar = this.add.graphics();
    this.badge = pointsBadge(this, WIDTH - 80, 64, true, () => storage.freePoints());

    const label = (y: number, s: string) =>
      this.add.text(400, y, s, { fontFamily: FONT_SLAB, fontSize: '18px', color: '#aaaaaa' });
    label(128, 'NAME (for the leaderboard)');
    this.nameText = this.add.text(400, 150, '', { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '38px', color: hex(MENU_YELLOW) });
    label(212, 'HEADGEAR');
    this.gearText = this.add.text(400, 234, '', { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '38px', color: hex(MENU_YELLOW) });

    // a new name switches player: only from the main menu, not in the middle of a run (pause / camp)
    const nameBtn = makeButton(this, {
      x: 1110, y: 172, w: 190, h: 56, label: 'Rename', fontSize: 26, enabled: this.from === 'menu', onClick: () => this.toggleEdit(),
      onDisabled: () => this.showNote('Rename in the main menu (a new name = a new player)'),
    });
    const gearBtn = makeButton(this, { x: 1110, y: 256, w: 190, h: 56, label: '◀  ▶', fontSize: 26, onClick: () => this.cycleGear(1) });

    // v11: hero upgrades — one point per press, points can't be taken back
    this.add.text(400, 304, 'UPGRADES  ·  1 point per press  ·  spent points stay spent', { fontFamily: FONT_SLAB, fontSize: '18px', color: '#aaaaaa' });
    const statBtns: Button[] = [];
    HERO_STATS.forEach((st, k) => {
      const y = 360 + k * 56;
      this.add.text(400, y, st.name, { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '28px', color: hex(MENU_WHITE) }).setOrigin(0, 0.5);
      const info = this.add.text(640, y, '', { fontFamily: FONT_SLAB, fontSize: '24px', color: hex(MENU_PALE) }).setOrigin(0, 0.5);
      const pts = this.add.text(1010, y, '', { fontFamily: FONT_SLAB, fontStyle: 'bold', fontSize: '24px', color: hex(MENU_YELLOW) }).setOrigin(1, 0.5);
      this.statTexts.set(st.id, { pts, info });
      statBtns.push(makeButton(this, { x: 1110, y, w: 120, h: 46, label: '+1', fontSize: 26, onClick: () => this.spend(st.id, statBtns[k]) }));
    });
    const perksBtn = makeButton(this, { x: 760, y: 640, w: 300, h: 66, label: 'Perks  ▶', fontSize: 32, onClick: () => this.toPerks() });
    const back = makeButton(this, { x: 1070, y: 640, w: 240, h: 66, label: 'Done', fontSize: 34, onClick: () => this.leave() });
    backButton(this, () => this.leave(), true);

    this.add.text(400, 690, keyHint('Rename: type letters, Enter to finish  ·  Headgear: ← →  ·  ↑ ↓ choose, Enter = +1', 'Rename: tap Rename, type, then Done  ·  Headgear: tap ◀ ▶  ·  +1 spends a point'), { fontFamily: FONT_SLAB, fontSize: '16px', color: hex(MENU_PALE) });

    const gearItem = { ...buttonItem(gearBtn), left: () => this.cycleGear(-1), right: () => this.cycleGear(1) };
    new GridNav(this, [[buttonItem(nameBtn)], [gearItem], ...statBtns.map((b) => [buttonItem(b)]), [buttonItem(perksBtn), buttonItem(back)]], () => this.leave(), () => this.editingName);

    this.input.keyboard!.on('keydown', (e: KeyboardEvent) => {
      if (!this.editingName || this.nameInput || performance.now() - this.editStartedAt < 60) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        this.toggleEdit();
      } else if (e.key === 'Backspace') {
        this.profile.name = this.profile.name.slice(0, -1);
      } else if (/^[a-zA-Z0-9 _-]$/.test(e.key) && this.profile.name.length < 12) {
        this.profile.name += e.key.toUpperCase();
        sfx.click();
      }
      this.refresh();
    });
    this.refresh();
  }

  private toggleEdit() {
    if (this.from !== 'menu') return;
    // phone: a tap on "Rename" first blurs the text field (that ends the edit) — don't start a new one
    if (!this.editingName && performance.now() - this.editEndedAt < 500) return;
    if (this.editingName) this.editEndedAt = performance.now();
    this.editingName = !this.editingName;
    if (this.editingName) {
      this.nameBefore = this.profile.name;
      this.profile.name = '';
      this.editStartedAt = performance.now();
      if (isTouch()) this.openNameInput();
    } else {
      this.closeNameInput();
      if (!this.profile.name.trim()) this.profile.name = this.nameBefore;
      // a new name = a new player; a known name loads that player
      const r = storage.setProfile(this.profile);
      if (r !== 'same') this.showSwitch(r === 'loaded');
      this.profile = storage.getProfile();
    }
    this.refresh();
  }

  /**
   * Phones have no keyboard until a text field gets focus: an (almost invisible) input over the name
   * brings up the phone keyboard. Focus must happen inside the tap, so this runs from the button handler.
   */
  private openNameInput() {
    const el = document.createElement('input');
    el.type = 'text';
    el.maxLength = 12;
    el.autocapitalize = 'characters';
    el.autocomplete = 'off';
    el.spellcheck = false;
    el.enterKeyHint = 'done';
    Object.assign(el.style, { position: 'fixed', left: '50%', top: '30%', width: '200px', fontSize: '16px', opacity: '0.01', zIndex: '10' });
    document.body.appendChild(el);
    this.nameInput = el;
    el.addEventListener('input', () => {
      const v = el.value.toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0, 12);
      if (v !== el.value) el.value = v;
      this.profile.name = v;
      this.refresh();
    });
    const finish = () => {
      if (this.nameInput === el && this.editingName) this.toggleEdit();
    };
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish();
    });
    el.addEventListener('blur', finish);
    el.focus();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.closeNameInput());
  }

  private closeNameInput() {
    const el = this.nameInput;
    if (!el) return;
    this.nameInput = undefined;
    el.blur();
    el.remove();
  }

  private showSwitch(known: boolean) {
    this.showNote(known ? 'Welcome back! Your progress is loaded.' : 'New player — a fresh start!');
  }

  private showNote(text: string) {
    this.switchText?.destroy();
    this.switchText = this.add.text(640, 196, text, {
      fontFamily: FONT_SLAB, fontSize: '16px', color: hex(MENU_PALE),
    });
  }

  private cycleGear(d: number) {
    const i = HEADGEAR.findIndex((h) => h.id === this.profile.headgear);
    this.profile.headgear = HEADGEAR[(i + d + HEADGEAR.length) % HEADGEAR.length].id;
    storage.setProfile(this.profile);
    sfx.click();
    this.refresh();
  }

  private refresh() {
    const cursor = this.editingName ? (Math.floor(this.t * 2) % 2 ? '_' : ' ') : '';
    this.nameText.setText(this.profile.name + cursor);
    this.gearText.setText(HEADGEAR.find((h) => h.id === this.profile.headgear)!.label);
    // v11: upgrades, level, experience
    const u = storage.getUpgrades();
    for (const st of HERO_STATS) {
      const t = this.statTexts.get(st.id);
      if (!t) continue;
      const p = u[st.id];
      t.info.setText(st.info(p));
      t.pts.setText(heroCap(st.id) < Infinity ? `${p}/${heroCap(st.id)}` : String(p));
    }
    const info = levelOf(storage.getXp());
    this.lvlText?.setText(`LEVEL ${info.level}\n${info.need ? `${info.into} / ${info.need} XP` : 'MAX'}`);
    const g = this.xpBar;
    if (g) {
      g.clear();
      g.fillStyle(0x333333, 1);
      g.fillRect(80, 560, 250, 8);
      g.fillStyle(MENU_ORANGE, 1);
      g.fillRect(80, 560, 250 * (info.need ? info.into / info.need : 1), 8);
    }
    this.badge?.();
  }

  private spend(stat: HeroStat, btn: Button) {
    if (!storage.spend({ hero: stat })) {
      sfx.denied();
      shake(this, btn.container);
      return;
    }
    this.tweens.killTweensOf(btn.container);
    btn.container.setScale(1);
    this.tweens.add({ targets: btn.container, scale: 1.12, duration: 80, yoyo: true });
    this.refresh();
  }

  private toPerks() {
    if (this.editingName) return;
    storage.setProfile(this.profile);
    this.scene.start('Perks', { from: 'avatar', back: this.from });
  }

  private leave() {
    if (this.editingName) return;
    storage.setProfile(this.profile);
    if (this.from === 'pause') {
      this.scene.stop();
      this.scene.launch('Pause');
    } else if (this.from === 'camp') {
      this.scene.stop();
      this.scene.resume('Game');
    } else this.scene.start(menuScene());
  }

  update(_t: number, dms: number) {
    this.t += dms / 1000;
    const g = this.preview;
    g.clear();
    const b = Math.sin(this.t * 3) * 0.04;
    drawFigure(g, 175, 510, 1, 1.65, { ...PREVIEW_POSE, lean: PREVIEW_POSE.lean + b, weapon: PREVIEW_POSE.weapon + b * 2 }, {
      kind: 'player',
      weapon: storage.getWeapon() ?? 'sword',
      headgear: this.profile.headgear,
      time: this.t,
    });
    if (this.editingName) this.refresh();
  }

}
