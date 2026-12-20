import { z } from 'zod';

/** Name of the HttpOnly cookie that carries the local access token after the first exchange. */
export const SESSION_COOKIE = 'factory_session';

export const HealthResponse = z.object({
  status: z.literal('ok'),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Body of `POST /api/session`: exchanges the access token printed by the server for a cookie. */
export const SessionRequest = z.object({
  token: z.string().min(1),
});
export type SessionRequest = z.infer<typeof SessionRequest>;

export const User = z.object({
  id: z.number().int(),
  name: z.string(),
});
export type User = z.infer<typeof User>;

export const Settings = z.object({
  allowedRoots: z.array(z.string()),
  worktreesDir: z.string().nullable(),
  defaultModel: z.string().nullable(),
  /** Runs that write code use Claude Code's auto mode instead of asking the user (ADR 0008). */
  autoPermissions: z.boolean(),
});
export type Settings = z.infer<typeof Settings>;

/** Body of `PATCH /api/settings`. Allowed roots must be existing absolute folders. */
export const UpdateSettingsRequest = z
  .object({
    allowedRoots: z.array(z.string().min(1)).max(50),
    worktreesDir: z.string().min(1).nullable(),
    defaultModel: z.string().min(1).nullable(),
    autoPermissions: z.boolean(),
  })
  .partial();
export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequest>;

export const MeResponse = z.object({
  user: User,
  settings: Settings,
});
export type MeResponse = z.infer<typeof MeResponse>;

export const ApiErrorCode = z.enum([
  'bad_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'internal',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCode>;

export const ApiError = z.object({
  error: ApiErrorCode,
  message: z.string(),
});
export type ApiError = z.infer<typeof ApiError>;

/** First message the server sends on a new WebSocket connection. */
export const WsHello = z.object({
  type: z.literal('hello'),
  version: z.string(),
});
export type WsHello = z.infer<typeof WsHello>;
