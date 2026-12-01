import type { PerkId } from './perks';

/**
 * Player upgrades (v11, plan/v11.md): experience → player levels → upgrade points.
 * Points go into the hero (attack, health, dash slots, dash power) and into perks (duration, power).
 * Points can only be spent, never taken back. All numbers are a first draft (plan/ideas/H-upgrades-2/03-balance.md).
 */

export const MAX_LEVEL = 300;
export const POINTS_PER_LEVEL = 5;

/** Experience for a kill: the zombie's max health / 10. Later chapters have tougher zombies, so more XP. */
export const killXp = (maxHp: number) => Math.max(1, Math.round(maxHp / 10));
/** Level bonus: ×2 the kill XP of the level, ×3 on the chapter's last level (added to it). */
export const levelBonusMul = (lastOfChapter: boolean) => (lastOfChapter ? 3 : 2);

/** XP to go from `level` to `level + 1`: 100 × level^1.3 (rounded to 50) up to level 50, then flat. */
export function xpToNext(level: number) {
  const l = Math.min(Math.max(1, level), 50);
  return Math.max(50, Math.round((100 * Math.pow(l, 1.3)) / 50) * 50);
}

export interface LevelInfo {
  level: number;
  /** XP gathered inside the current level. */
  into: number;
  /** XP the current level needs (0 at the max level). */
  need: number;
}

let memo: { xp: number; info: LevelInfo } | null = null;
/** Player level from total XP (the last answer is kept: the HUD asks every frame). */
export function levelOf(totalXp: number): LevelInfo {
  if (memo && memo.xp === totalXp) return memo.info;
  const info = computeLevel(totalXp);
  memo = { xp: totalXp, info };
  return info;
}

function computeLevel(totalXp: number): LevelInfo {
  let level = 1;
  let left = Math.max(0, Math.floor(totalXp));
  while (level < MAX_LEVEL) {
    const need = xpToNext(level);
    if (left < need) return { level, into: left, need };
    left -= need;
    level++;
  }
  return { level: MAX_LEVEL, into: 0, need: 0 };
}

// ---- what points buy ----------------------------------------------------

export type HeroStat = 'atk' | 'hp' | 'slots' | 'dash';
export type PerkStat = 'time' | 'power';

export interface Upgrades {
  atk: number;
  hp: number;
  /** Points in dash slots: every 5 = one more slot. */
  slots: number;
  /** Points in dash power: more charge per dash. */
  dash: number;
  perks: Partial<Record<PerkId, { time: number; power: number }>>;
}

export const emptyUpgrades = (): Upgrades => ({ atk: 0, hp: 0, slots: 0, dash: 0, perks: {} });

export const BASE_SLOTS = 4;
export const MAX_SLOTS = 10;
export const POINTS_PER_SLOT = 5;
export const PERK_STAT_MAX = 30;

/** Max points a hero stat takes (Infinity = no limit). */
export const heroCap = (s: HeroStat) => (s === 'slots' ? (MAX_SLOTS - BASE_SLOTS) * POINTS_PER_SLOT : Infinity);

export const HERO_STATS: { id: HeroStat; name: string; info: (pts: number) => string }[] = [
  { id: 'atk', name: 'ATTACK', info: (p) => `+${p}% damage` },
  { id: 'hp', name: 'HEALTH', info: (p) => `${100 + p} HP` },
  { id: 'slots', name: 'DASH SLOTS', info: (p) => `${dashSlots(p)} dashes` + (p < heroCap('slots') ? ` (${p % POINTS_PER_SLOT}/${POINTS_PER_SLOT} to next)` : ' (max)') },
  { id: 'dash', name: 'DASH POWER', info: (p) => `${dashCharge(p)} charge` },
];

/** Attack: 1 point = +1% weapon damage. */
export const attackMul = (pts: number) => 1 + pts / 100;
/** Health: 1 point = +1 HP (base 100). */
export const maxHpOf = (pts: number) => 100 + pts;
/** Dash slots: 4 + one per 5 points, up to 10. */
export const dashSlots = (pts: number) => Math.min(MAX_SLOTS, BASE_SLOTS + Math.floor(pts / POINTS_PER_SLOT));
/** Dash power: 50 charge + 5 per point. */
export const dashCharge = (pts: number) => 50 + 5 * pts;

/** Perk duration: +1 s per 2 points. */
export const perkExtraSec = (pts: number) => Math.floor(Math.min(pts, PERK_STAT_MAX) / 2);
/** Perk power: ×2 at 10 points, ×3 at 20, ×4 at 30. */
export const perkPower = (pts: number) => 1 + Math.floor(Math.min(pts, PERK_STAT_MAX) / 10);

export function spentPoints(u: Upgrades) {
  let s = u.atk + u.hp + u.slots + u.dash;
  for (const p of Object.values(u.perks)) if (p) s += p.time + p.power;
  return s;
}
export const earnedPoints = (level: number) => (Math.min(level, MAX_LEVEL) - 1) * POINTS_PER_LEVEL;

/** A clean copy (old or broken saves). */
export function sanitize(u: Partial<Upgrades> | undefined): Upgrades {
  const n = (v: unknown) => (typeof v === 'number' && v > 0 ? Math.floor(v) : 0);
  const out = emptyUpgrades();
  if (!u) return out;
  out.atk = n(u.atk);
  out.hp = n(u.hp);
  out.slots = Math.min(heroCap('slots'), n(u.slots));
  out.dash = n(u.dash);
  for (const [id, p] of Object.entries(u.perks ?? {})) {
    if (p) out.perks[id as PerkId] = { time: Math.min(PERK_STAT_MAX, n(p.time)), power: Math.min(PERK_STAT_MAX, n(p.power)) };
  }
  return out;
}

/** What the upgrades do in a fight: computed once per level from the save. */
export interface PerkBoost {
  /** Extra seconds. */
  extra: number;
  /** Power multiplier, 1..4. */
  power: number;
}
export const perkBoost = (u: Upgrades, id: PerkId): PerkBoost => {
  const p = u.perks[id];
  return { extra: perkExtraSec(p?.time ?? 0), power: perkPower(p?.power ?? 0) };
};
