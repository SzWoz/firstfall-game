/**
 * Wire contract between the web client and the API server.
 * Runtime validation (zod) lives here, not in @firstfall/sim, so the simulation stays dependency-free.
 */
import type { GameAction } from '@firstfall/sim/actions';
import { BALANCE } from '@firstfall/sim/data/balance';
import { BUILDING_IDS } from '@firstfall/sim/data/buildings';
import { DISTRICT_IDS } from '@firstfall/sim/data/districts';
import { UNITS } from '@firstfall/sim/data/units';
import {
  BATTLE_STANCES,
  MAX_ABILITY_USES,
  MAX_ORDER_STEPS,
  MAX_PATH_CELLS,
} from '@firstfall/sim/battle/query';
import { BATTLE_ABILITY_IDS } from '@firstfall/sim/data/battlefield';
import type {
  AbilityUse,
  BattleAbilityId,
  BattleStep,
  BuildingId,
  DistrictId,
  GameState,
  QueueOrder,
  QueueSite,
  UnitTypeId,
} from '@firstfall/sim/types';
import { z } from 'zod';

const UNIT_TYPE_IDS = Object.keys(UNITS) as [UnitTypeId, ...UnitTypeId[]];
const id = z.string().min(1).max(64);
const queueIndex = z.number().int().min(0).max(BALANCE.queueMax);

/** A CellId on a planet's geodesic grid (range-checked against the map by the sim). */
export const CellIdSchema = z.number().int().min(0).max(1_000_000);

/** A city (by id) or a district (by planet and cell) with a production queue. */
export const QueueSiteSchema: z.ZodType<QueueSite> = z.union([
  z.object({ cityId: id }),
  z.object({ planetId: id, at: CellIdSchema }),
]);

export const QueueOrderSchema: z.ZodType<QueueOrder> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('building'),
    building: z.enum(BUILDING_IDS as [BuildingId, ...BuildingId[]]),
  }),
  z.object({ kind: z.literal('unit'), unit: z.enum(UNIT_TYPE_IDS) }),
  z.object({
    kind: z.literal('district'),
    district: z.enum(DISTRICT_IDS as [DistrictId, ...DistrictId[]]),
    at: CellIdSchema,
  }),
  z.object({ kind: z.literal('level') }),
]);

/** The units of one army (at most `BALANCE.armySize`, no duplicates). */
const unitIds = z
  .array(id)
  .min(1)
  .max(BALANCE.armySize)
  .refine((ids) => new Set(ids).size === ids.length, 'duplicate unit id');

/** A cell of a battlefield (range-checked against the field by the sim). */
const BattleCellIdSchema = z.number().int().min(0).max(100_000);

export const BattleStepSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('move'),
    path: z.array(BattleCellIdSchema).min(1).max(MAX_PATH_CELLS),
  }),
  z.object({ kind: z.literal('shoot'), target: id }),
  z.object({ kind: z.literal('melee'), target: id }),
]);

export const UnitOrderSchema = z.object({
  unitId: id,
  stance: z.enum(BATTLE_STANCES),
  steps: z.array(BattleStepSchema).max(MAX_ORDER_STEPS),
});

const battleOrders = z
  .array(UnitOrderSchema)
  .max(BALANCE.battleMaxUnits)
  .refine((o) => new Set(o.map((x) => x.unitId)).size === o.length, 'duplicate unit id');

export const AbilityUseSchema = z.object({
  ability: z.enum(BATTLE_ABILITY_IDS as [BattleAbilityId, ...BattleAbilityId[]]),
  source: id,
  target: BattleCellIdSchema.optional(),
});

const battleAbilities = z
  .array(AbilityUseSchema)
  .max(MAX_ABILITY_USES)
  .refine((a) => new Set(a.map((x) => x.source)).size === a.length, 'duplicate ability source');

export const GameActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('enqueue'), site: QueueSiteSchema, order: QueueOrderSchema }),
  z.object({ type: z.literal('dequeue'), site: QueueSiteSchema, index: queueIndex }),
  z.object({
    type: z.literal('moveQueueItem'),
    site: QueueSiteSchema,
    from: queueIndex,
    to: queueIndex,
  }),
  z.object({ type: z.literal('moveUnits'), unitIds: unitIds, to: CellIdSchema }),
  z.object({ type: z.literal('attack'), unitIds: unitIds, target: CellIdSchema }),
  z.object({
    type: z.literal('battleOrders'),
    battleId: id,
    orders: battleOrders,
    abilities: battleAbilities.optional(),
  }),
  z.object({ type: z.literal('battleAutoResolve'), battleId: id }),
  z.object({ type: z.literal('battleRetreat'), battleId: id }),
  z.object({ type: z.literal('endTurn') }),
]);

// Compile-time guarantee that the schema and the sim type describe exactly the same actions.
type Parsed = z.output<typeof GameActionSchema>;
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const actionSchemaMatchesSim: Exact<Parsed, GameAction> = true;
void actionSchemaMatchesSim;
const stepSchemaMatchesSim: Exact<z.output<typeof BattleStepSchema>, BattleStep> = true;
void stepSchemaMatchesSim;
const abilitySchemaMatchesSim: Exact<z.output<typeof AbilityUseSchema>, AbilityUse> = true;
void abilitySchemaMatchesSim;

export const MAX_ACTIONS_PER_REQUEST = 200;

export const CreateGameBodySchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  seed: z.string().trim().min(1).max(64).optional(),
});
export type CreateGameBody = z.infer<typeof CreateGameBodySchema>;

export const PostActionsBodySchema = z.object({
  /** Number of actions the client believes the server has applied (optimistic concurrency). */
  expectedSeq: z.number().int().min(0),
  actions: z.array(GameActionSchema).min(1).max(MAX_ACTIONS_PER_REQUEST),
});
export type PostActionsBody = z.infer<typeof PostActionsBodySchema>;

export const GameIdParamsSchema = z.object({ id: z.uuid() });

export interface GameSummary {
  id: string;
  name: string;
  seed: string;
  turn: number;
  seq: number;
  simVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface GameDetail {
  game: GameSummary;
  state: GameState;
}

export interface PostActionsResponse {
  seq: number;
  state: GameState;
}

export type ApiErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'not_found'
  | 'seq_conflict'
  | 'action_rejected'
  | 'sim_version_mismatch'
  | 'internal';

export interface ApiError {
  error: string;
  code: ApiErrorCode;
  /** For action_rejected: index of the rejected action within the request. */
  failedAt?: number;
  /** For seq_conflict: the server's current seq. */
  seq?: number;
}
