import {
  CreateGameBodySchema,
  GameIdParamsSchema,
  PostActionsBodySchema,
  type ApiError,
} from '@firstfall/protocol';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { z } from 'zod';
import type { Auth } from '../auth/auth';
import { requireUser } from '../auth/plugin';
import type { Db } from '../db/client';
import { applyActions, createGame, deleteGame, getGame, listGames } from './service';

function sendError(reply: FastifyReply, status: number, body: ApiError) {
  return reply.status(status).send(body);
}

function parse<T extends z.ZodType>(
  schema: T,
  value: unknown,
  reply: FastifyReply,
): z.output<T> | undefined {
  const result = schema.safeParse(value);
  if (!result.success) {
    void sendError(reply, 400, {
      error: result.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; '),
      code: 'bad_request',
    });
    return undefined;
  }
  return result.data;
}

const NOT_FOUND: ApiError = { error: 'Game not found.', code: 'not_found' };

export function registerGameRoutes(app: FastifyInstance, deps: { db: Db; auth: Auth }): void {
  const { db } = deps;
  const auth = { preHandler: requireUser(deps.auth) };
  const userId = (req: { user?: { id: string } }) => (req.user as { id: string }).id;

  app.get('/api/games', auth, async (req) => ({ games: await listGames(db, userId(req)) }));

  app.post('/api/games', auth, async (req, reply) => {
    const body = parse(CreateGameBodySchema, req.body ?? {}, reply);
    if (!body) return reply;
    return reply.status(201).send(await createGame(db, userId(req), body));
  });

  app.get('/api/games/:id', auth, async (req, reply) => {
    const params = parse(GameIdParamsSchema, req.params, reply);
    if (!params) return reply;
    const game = await getGame(db, userId(req), params.id);
    return game ?? sendError(reply, 404, NOT_FOUND);
  });

  app.delete('/api/games/:id', auth, async (req, reply) => {
    const params = parse(GameIdParamsSchema, req.params, reply);
    if (!params) return reply;
    return (await deleteGame(db, userId(req), params.id))
      ? reply.status(204).send()
      : sendError(reply, 404, NOT_FOUND);
  });

  app.post('/api/games/:id/actions', auth, async (req, reply) => {
    const params = parse(GameIdParamsSchema, req.params, reply);
    if (!params) return reply;
    const body = parse(PostActionsBodySchema, req.body, reply);
    if (!body) return reply;
    const result = await applyActions(db, userId(req), params.id, body.expectedSeq, body.actions);
    switch (result.kind) {
      case 'ok':
        return result.value;
      case 'not_found':
        return sendError(reply, 404, NOT_FOUND);
      case 'seq_conflict':
        return sendError(reply, 409, {
          error: 'Game state is out of date; reload it.',
          code: 'seq_conflict',
          seq: result.seq,
        });
      case 'sim_version_mismatch':
        return sendError(reply, 409, {
          error: `This game was created with rules v${result.simVersion} and can no longer be continued.`,
          code: 'sim_version_mismatch',
        });
      case 'rejected':
        return sendError(reply, 422, {
          error: result.error,
          code: 'action_rejected',
          failedAt: result.failedAt,
        });
    }
  });
}
