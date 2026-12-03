import { getBattle } from '@firstfall/sim/battle/engage';
import {
  BATTLE_STANCES,
  battleAbilities,
  battleAbilitiesError,
  battleOrdersError,
  hitChanceFrom,
  targetOf,
} from '@firstfall/sim/battle/query';
import { battleRoundError } from '@firstfall/sim/commands';
import { BALANCE } from '@firstfall/sim/data/balance';
import { UNITS } from '@firstfall/sim/data/units';
import type { BattleResult, BattleState, BattleStep, UnitOrder } from '@firstfall/sim/types';
import { battleLabel, plannedBattle, roundsLeft } from '../store/battle';
import { useGameStore } from '../store/gameStore';
import { Icon } from './icons';
import { Meter } from './SelectionPanel';

function resultText(r: BattleResult): string {
  const won = r.winner === 'player';
  if (r.reason === 'retreat') return 'Your troops retreated.';
  if (r.reason === 'timeout')
    return won ? 'Victory: the attackers withdrew.' : 'Defeat: time ran out.';
  return won ? 'Victory: the enemy is wiped out.' : 'Defeat: your troops are wiped out.';
}

function stepText(battle: BattleState, unitId: string, steps: BattleStep[], i: number): string {
  const s = steps[i] as BattleStep;
  if (s.kind === 'move') return `move ${s.path.length}`;
  const t = targetOf(battle, s.target);
  if (!t) return `${s.kind} (gone)`;
  // Hit chance from where the unit stands when it fires (after the moves before this step).
  const before = plannedBattle(battle, { unitId, stance: 'hold', steps: steps.slice(0, i) });
  const me = before.units.find((u) => u.id === unitId);
  const chance = me ? hitChanceFrom(battle.field, me.type, me.cell, t.cell) : 0;
  const target = battle.units.find((u) => u.id === t.id);
  const name = target ? UNITS[target.type].name : 'nest';
  return `${s.kind === 'melee' ? 'strike' : 'shoot'} ${name} ${chance}%`;
}

function sideLine(battle: BattleState, owner: 'player' | 'fauna'): string {
  const field = battle.units.filter((u) => u.owner === owner).length;
  const queued = battle.queues[owner].length;
  const nest = battle.structures.filter((s) => s.owner === owner);
  return `${field} on field · ${queued} queued${nest.length ? ` · nest ${nest[0]?.hp} hp` : ''}`;
}

export function BattlePanel() {
  const game = useGameStore((s) => s.game);
  const battleView = useGameStore((s) => s.battleView);
  const plan = useGameStore((s) => s.battlePlan);
  const playback = useGameStore((s) => s.battlePlayback);
  const store = useGameStore.getState;
  const battle = game && battleView ? getBattle(game, battleView.battleId) : undefined;
  const result = !battle ? playback?.result : undefined;

  if (!battle) {
    return (
      <div className="panel side-panel wide battle-panel gold">
        <div className="panel-header">
          <Icon id="swords" />
          Battle over
        </div>
        <div className="panel-body">
          <div className={`battle-result ${result?.winner === 'player' ? 'won' : 'lost'}`}>
            {result ? resultText(result) : 'This battle has ended.'}
          </div>
          <div className="battle-actions">
            <button className="primary" onClick={() => store().closeBattle()}>
              <Icon id="planet" size={16} /> Return to map
            </button>
            {playback && <button onClick={() => store().replayBattleRound()}>Replay round</button>}
          </div>
        </div>
      </div>
    );
  }

  const orders: UnitOrder[] = Object.values(plan?.orders ?? {}).filter((o) =>
    battle.units.some((u) => u.id === o.unitId),
  );
  const blocked =
    battleRoundError(game as NonNullable<typeof game>, battle.id) ??
    battleOrdersError(battle, 'player', orders) ??
    battleAbilitiesError(battle, 'player', Object.values(plan?.abilities ?? {}));
  const abilities = battleAbilities(battle, 'player');
  const mine = battle.units.filter((u) => u.owner === 'player');
  const left = roundsLeft(battle);

  return (
    <div className="panel side-panel wide battle-panel">
      <div className="panel-header">
        <Icon id="swords" />
        Round {battle.round + 1}
        <span
          className="round-pips"
          title={`${left} of ${BALANCE.battleRoundsPerTurn} rounds left this turn`}
        >
          {Array.from({ length: BALANCE.battleRoundsPerTurn }, (_, i) => (
            <span key={i} className={i < left ? 'on' : ''} />
          ))}
        </span>
      </div>
      <div className="panel-body">
        <div className="battle-sides">
          <div className="side player">
            <b>Colony</b>
            {sideLine(battle, 'player')}
          </div>
          <div className="side fauna">
            <b>Fauna</b>
            {sideLine(battle, 'fauna')}
          </div>
        </div>
        <div className="battle-units">
          {mine.map((u) => {
            const order = plan?.orders[u.id];
            const apLeft = plannedBattle(battle, order).units.find((x) => x.id === u.id)?.ap ?? 0;
            const stance = order?.stance ?? u.stance;
            return (
              <div
                key={u.id}
                className={`battle-unit ${plan?.selected === u.id ? 'selected' : ''}`}
                onClick={() => store().selectBattleUnit(u.id)}
              >
                <div className="row">
                  <b>{UNITS[u.type].name}</b>
                  <span className="hint">
                    {u.hp}/{UNITS[u.type].maxHp} HP
                  </span>
                  <span className="ap-pips" title={`AP ${apLeft}/${u.ap}`}>
                    {Array.from({ length: u.ap }, (_, i) => (
                      <span key={i} className={i < apLeft ? 'on' : ''} />
                    ))}
                  </span>
                </div>
                <Meter value={u.hp} max={UNITS[u.type].maxHp} />
                <div className="stances" onClick={(e) => e.stopPropagation()}>
                  {BATTLE_STANCES.map((s) => (
                    <button
                      key={s}
                      className={s === stance ? 'on' : ''}
                      onClick={() => store().setBattleStance(u.id, s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                {order && order.steps.length > 0 && (
                  <div className="steps">
                    <span>
                      {order.steps
                        .map((_, i) => stepText(battle, u.id, order.steps, i))
                        .join(' → ')}
                    </span>
                    <button
                      className="link"
                      onClick={(e) => (e.stopPropagation(), store().clearBattleOrders(u.id))}
                    >
                      clear
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {abilities.length > 0 && (
          <div className="battle-abilities">
            {abilities.map(({ trait, def, readyIn }) => {
              const planned = Boolean(plan?.abilities[trait.id]);
              const aiming = plan?.aiming === trait.id;
              let label = def.name;
              if (readyIn > 0) label += ` (ready in ${readyIn})`;
              else if (aiming) label += ': pick a target';
              else if (planned) label += ' ✓';
              return (
                <button
                  key={trait.id}
                  className={planned || aiming ? 'on' : ''}
                  disabled={readyIn > 0 && !planned}
                  title={`${def.description} Cooldown ${def.cooldown} rounds.`}
                  onClick={() => store().toggleBattleAbility(trait.id)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
        <div className="hint">
          Select a unit, click a blue cell to move, a red enemy to attack. Drag turns the camera,
          right drag pans, the wheel zooms.
        </div>
        {blocked && <div className="hint warn">{blocked}</div>}
        <div className="battle-actions">
          <button
            className="primary"
            disabled={Boolean(blocked)}
            onClick={() => store().submitBattleOrders()}
          >
            <Icon id="play" size={16} /> Execute round
          </button>
          <button disabled={left === 0} onClick={() => store().autoResolveBattle()}>
            Auto-resolve
          </button>
          <button onClick={() => store().clearBattleOrders()}>Clear orders</button>
          <button disabled={!playback} onClick={() => store().replayBattleRound()}>
            Replay round
          </button>
          <button onClick={() => store().retreatBattle()}>Retreat</button>
          <button onClick={() => store().closeBattle()}>Map</button>
        </div>
      </div>
    </div>
  );
}

/** Battles on the map: a small list (each opens its view) and the end-of-turn warning. */
export function BattlesList() {
  const battles = useGameStore((s) => s.game?.battles);
  const openBattle = useGameStore((s) => s.openBattle);
  if (!battles || battles.length === 0) return null;
  return (
    <div className="panel battles-list">
      <div className="panel-header">
        <Icon id="swords" size={16} />
        Battles
        <span className="spacer" />
        <span className="pulse-dot" />
      </div>
      <div className="panel-body">
        {battles.map((b) => (
          <button key={b.id} onClick={() => openBattle(b.id)}>
            {battleLabel(b)}
            {roundsLeft(b) > 0 && <small>{roundsLeft(b)} rounds left</small>}
          </button>
        ))}
      </div>
    </div>
  );
}
