/**
 * Turn-based combat. Damage = attack^2 / (attack + defense) * scale, rounded, plus a seeded
 * roll of -1..+1, minimum 1. Defense includes the defender's tile bonus (terrain and district
 * buildings such as walls).
 * Surviving units counterattack once.
 */
import { BALANCE } from './data/balance';
import { UNITS } from './data/units';
import { pushLog } from './draft';
import { BUILDINGS } from './data/buildings';
import { districtBuildings, getMap, neighborsOf, tileDefenseBonus } from './queries';
import { randomInt, type RngHolder } from './rng';
import type { GameState, Tile, Unit } from './types';

export function baseDamage(attack: number, defense: number): number {
  if (attack <= 0) return 0;
  return ((attack * attack) / (attack + Math.max(0, defense))) * BALANCE.damageScale;
}

export function rollDamage(rng: RngHolder, attack: number, defense: number): number {
  return Math.max(1, Math.round(baseDamage(attack, defense)) + randomInt(rng, -1, 1));
}

export function unitDefense(state: GameState, unit: Unit): number {
  const tile = getMap(state, unit.planetId)?.tiles[unit.pos];
  return UNITS[unit.type].defense + (tile ? tileDefenseBonus(state, unit.planetId, tile) : 0);
}

export interface AttackOutcome {
  damageDealt: number;
  damageTaken: number;
  targetDestroyed: boolean;
  attackerDestroyed: boolean;
}

function unitLabel(u: Unit): string {
  return UNITS[u.type].name;
}

/** Mutates the draft: applies damage, counterattack and removes dead units. */
export function resolveUnitAttack(
  draft: GameState,
  attackerId: string,
  defenderId: string,
): AttackOutcome {
  const attacker = draft.units[attackerId];
  const defender = draft.units[defenderId];
  if (!attacker || !defender) throw new Error('resolveUnitAttack: missing unit');
  const out: AttackOutcome = {
    damageDealt: 0,
    damageTaken: 0,
    targetDestroyed: false,
    attackerDestroyed: false,
  };

  out.damageDealt = rollDamage(draft, UNITS[attacker.type].attack, unitDefense(draft, defender));
  defender.hp -= out.damageDealt;
  if (defender.hp <= 0) {
    out.targetDestroyed = true;
    delete draft.units[defender.id];
  } else {
    out.damageTaken = rollDamage(draft, UNITS[defender.type].attack, unitDefense(draft, attacker));
    attacker.hp -= out.damageTaken;
    if (attacker.hp <= 0) {
      out.attackerDestroyed = true;
      delete draft.units[attacker.id];
    }
  }

  let text = `${unitLabel(attacker)} hits ${unitLabel(defender)} for ${out.damageDealt}`;
  if (out.targetDestroyed) text += ` and destroys it`;
  else text += `, takes ${out.damageTaken} in return`;
  if (out.attackerDestroyed) text += ` and is killed`;
  pushLog(draft, `${text}.`);
  return out;
}

/** Mutates the draft. Nests do not counterattack. Destroying one turns it into plains. */
export function resolveNestAttack(
  draft: GameState,
  attackerId: string,
  nestTile: Tile,
): AttackOutcome {
  const attacker = draft.units[attackerId];
  if (!attacker || !nestTile.nest) throw new Error('resolveNestAttack: invalid target');
  const damage = rollDamage(draft, UNITS[attacker.type].attack, BALANCE.nestDefense);
  nestTile.nest.hp -= damage;
  const destroyed = nestTile.nest.hp <= 0;
  if (destroyed) {
    nestTile.terrain = 'plains';
    delete nestTile.nest;
    pushLog(draft, `${unitLabel(attacker)} destroys an alien nest!`);
    if (!draft.milestones.firstNestDestroyed) {
      draft.milestones.firstNestDestroyed = true;
      pushLog(draft, 'Milestone reached: first alien nest destroyed.');
    }
  } else {
    pushLog(
      draft,
      `${unitLabel(attacker)} hits an alien nest for ${damage} (${nestTile.nest.hp} left).`,
    );
  }
  return {
    damageDealt: damage,
    damageTaken: 0,
    targetDestroyed: destroyed,
    attackerDestroyed: false,
  };
}

/**
 * Mutates the draft: every district turret fires once (fauna engaged in a battle excepted: the
 * battle is fought on its own field; a district whose patch is part of a battle stays silent) at the weakest fauna unit on or next to
 * its tile (lowest hp, then id), in (planet, cell, building) order. Turrets take no damage.
 */
export function runTurrets(draft: GameState): void {
  for (const planet of draft.system.planets) {
    const map = planet.map;
    if (!map) continue;
    for (const tile of map.tiles) {
      if (!tile.district || !tile.ownerCityId) continue;
      // While its patch is part of a battle, the turret fights only on the battlefield.
      const inBattle = (draft.battles ?? []).some(
        (b) => b.planetId === planet.id && b.field.patches.some((p) => p.mapCell === tile.cell),
      );
      if (inBattle) continue;
      for (const b of districtBuildings(tile)) {
        const attack = BUILDINGS[b].turretAttack;
        if (attack <= 0) continue;
        const reach = new Set([tile.cell, ...neighborsOf(map, tile.cell)]);
        const fighting = new Set((draft.battles ?? []).flatMap((b) => b.units.map((u) => u.id)));
        const target = Object.values(draft.units)
          .filter(
            (u) =>
              u.owner === 'fauna' &&
              u.planetId === planet.id &&
              reach.has(u.pos) &&
              !fighting.has(u.id),
          )
          .sort((a, b) => a.hp - b.hp || a.id.localeCompare(b.id, 'en', { numeric: true }))[0];
        if (!target) continue;
        const damage = rollDamage(draft, attack, unitDefense(draft, target));
        target.hp -= damage;
        if (target.hp <= 0) {
          delete draft.units[target.id];
          pushLog(draft, `A defense turret destroys a ${unitLabel(target)}.`);
        } else {
          pushLog(draft, `A defense turret hits a ${unitLabel(target)} for ${damage}.`);
        }
      }
    }
  }
}
