import { z } from 'zod';
import { ChatTurn } from './chats';
import { Run, RunEvent } from './runs';

/** Topics a WebSocket client can subscribe to. */
export const WsTopic = z.string().regex(/^(update|project|chat):[1-9]\d*$/);
export type WsTopic = z.infer<typeof WsTopic>;

export const WsClientMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('subscribe'), topic: WsTopic }),
  z.object({ type: z.literal('unsubscribe'), topic: WsTopic }),
]);
export type WsClientMessage = z.infer<typeof WsClientMessage>;

/** Server → client messages on a subscribed topic. */
export const WsTopicMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run.event'),
    topic: WsTopic,
    runId: z.number().int(),
    /** Null for streaming deltas, activity and setup output, which are sent live but not stored. */
    seq: z.number().int().nullable(),
    event: RunEvent,
    at: z.string(),
  }),
  z.object({ type: z.literal('run.changed'), topic: WsTopic, run: Run }),
  /** On `project:<id>`: a run of one of its updates started or ended. Load the list again. */
  z.object({ type: z.literal('project.changed'), topic: WsTopic }),
  /** On `chat:<id>`: a turn started, used a tool or ended. */
  z.object({ type: z.literal('chat.turn'), topic: WsTopic, turn: ChatTurn }),
  /** Streaming text of the agent's answer. Deltas with the same `messageId` belong together. */
  z.object({
    type: z.literal('chat.delta'),
    topic: WsTopic,
    turnId: z.number().int(),
    messageId: z.string(),
    text: z.string(),
  }),
]);
export type WsTopicMessage = z.infer<typeof WsTopicMessage>;
