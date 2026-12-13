export const MSG_TYPES = {
  // Popup -> Background
  SCAN_GROUPS: 'AGR_SCAN_GROUPS',
  START_EXECUTION: 'AGR_START_EXECUTION',
  STOP_EXECUTION: 'AGR_STOP_EXECUTION',
  RESUME_EXECUTION: 'AGR_RESUME_EXECUTION',
  MANUAL_REPOST: 'AGR_MANUAL_REPOST',
  RETRY_ITEM: 'AGR_RETRY_ITEM',
  SKIP_ITEM: 'AGR_SKIP_ITEM',
  MARK_COMPLETED: 'AGR_MARK_COMPLETED',
  CLEAR_QUEUE: 'AGR_CLEAR_QUEUE',
  SEND_COMPLETION_MESSAGE: 'AGR_SEND_COMPLETION_MESSAGE',
  GET_STATUS: 'AGR_GET_STATUS',
  OPEN_X_CHAT: 'AGR_OPEN_X_CHAT',
  PROBE_SELECTORS: 'AGR_PROBE_SELECTORS',

  // Beta Authorization
  BETA_ACTIVATE: 'AGR_BETA_ACTIVATE',
  BETA_DEACTIVATE: 'AGR_BETA_DEACTIVATE',
  BETA_VALIDATE: 'AGR_BETA_VALIDATE',
  BETA_GET_STATE: 'AGR_BETA_GET_STATE',

  // Background -> Content
  CS_PING: 'AGR_CS_PING',
  CS_SCAN_GROUPS: 'AGR_CS_SCAN_GROUPS',
  CS_READ_GROUP: 'AGR_CS_READ_GROUP',
  CS_REPOST_POST: 'AGR_CS_REPOST_POST',
  CS_SEND_COMPLETION: 'AGR_CS_SEND_COMPLETION',
  CS_STOP: 'AGR_CS_STOP',
  CS_PROBE_SELECTORS: 'AGR_CS_PROBE_SELECTORS',
} as const;

export type MsgType = (typeof MSG_TYPES)[keyof typeof MSG_TYPES];

export interface MessageEnvelope<T = unknown> {
  type: MsgType;
  payload?: T;
  requestId: string;
}

export interface MessageResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: string;
}

let seq = 0;

export function createMessage<T = unknown>(type: MsgType, payload?: T): MessageEnvelope<T> {
  seq = (seq + 1) % 1_000_000;
  return {
    type,
    payload,
    requestId: `${Date.now().toString(36)}-${seq.toString(36)}`,
  };
}

export function isMessageEnvelope(value: unknown): value is MessageEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as MessageEnvelope).type === 'string' &&
    (value as MessageEnvelope).type.startsWith('AGR_')
  );
}

export function okResponse<T>(data?: T): MessageResponse<T> {
  return { ok: true, data };
}

export function errorResponse(error: unknown, code?: string): MessageResponse<never> {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  return { ok: false, error: message, code };
}
