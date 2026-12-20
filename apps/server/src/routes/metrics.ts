import type { UpdateMetrics } from '@factory/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db';
import { parseInput } from '../http/errors';
import { updateMetrics } from '../services/metrics';
import { getOwner } from '../services/owner';
import { findUpdate } from '../services/updates';

const IdParams = z.object({ id: z.coerce.number().int().positive() });

export interface MetricsRoutesOptions {
  db: Db;
}

/** Read-only figures about one update, from the factory's own logs. */
export async function metricsRoutes(
  app: FastifyInstance,
  { db }: MetricsRoutesOptions,
): Promise<void> {
  app.get('/api/updates/:id/metrics', async (request): Promise<UpdateMetrics> => {
    const owner = getOwner(db);
    const { id } = parseInput(IdParams, request.params);
    return updateMetrics(db, owner.id, findUpdate(db, owner.id, id).update);
  });
}
