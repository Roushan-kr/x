import { errorResponse, isMessageEnvelope, MSG_TYPES, okResponse, type MessageEnvelope } from '../shared/messaging';
import { betaAuthManager } from '../modules/beta-auth';
import { executionManager } from './execution-manager';

async function routeMessage(msg: MessageEnvelope): Promise<unknown> {
  const payload = (msg.payload ?? {}) as Record<string, unknown>;

  switch (msg.type) {
    case MSG_TYPES.SCAN_GROUPS:
      return executionManager.scanGroups();

    case MSG_TYPES.START_EXECUTION:
      return executionManager.startExecution('start');

    case MSG_TYPES.RESUME_EXECUTION:
      return executionManager.startExecution('resume');

    case MSG_TYPES.STOP_EXECUTION:
      return executionManager.stopExecution();

    case MSG_TYPES.MANUAL_REPOST:
      return executionManager.manualRepost(String(payload.itemId ?? ''));

    case MSG_TYPES.RETRY_ITEM:
      return executionManager.queueManager.updateItemStatus(String(payload.itemId ?? ''), 'PENDING', {
        error: null,
        errorCode: null,
      });

    case MSG_TYPES.SKIP_ITEM:
      return executionManager.queueManager.updateItemStatus(String(payload.itemId ?? ''), 'SKIPPED');

    case MSG_TYPES.MARK_COMPLETED:
      return executionManager.queueManager.updateItemStatus(String(payload.itemId ?? ''), 'COMPLETED');

    case MSG_TYPES.CLEAR_QUEUE:
      await executionManager.queueManager.clearQueue();
      return { cleared: true };

    case MSG_TYPES.SEND_COMPLETION_MESSAGE:
      return executionManager.sendCompletionMessageNow(String(payload.groupId ?? ''));

    case MSG_TYPES.GET_STATUS:
      return executionManager.getExecutionState();

    case MSG_TYPES.OPEN_X_CHAT:
      return executionManager.openXChat();

    case MSG_TYPES.BETA_ACTIVATE:
      return betaAuthManager.activate(String(payload.activationCode ?? ''));

    case MSG_TYPES.BETA_DEACTIVATE:
      return betaAuthManager.deactivate();

    case MSG_TYPES.BETA_VALIDATE:
      return betaAuthManager.ensureAuthorized();

    case MSG_TYPES.BETA_GET_STATE:
      return betaAuthManager.getState();

    default:
      throw new Error(`Unknown message type: ${msg.type}`);
  }
}

chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse) => {
  if (!isMessageEnvelope(raw)) return false;

  routeMessage(raw)
    .then((data) => sendResponse(okResponse(data)))
    .catch((err) => sendResponse(errorResponse(err)));

  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  void executionManager.recoverOnStartup();
});

chrome.runtime.onStartup.addListener(() => {
  void executionManager.recoverOnStartup();
});

void executionManager.recoverOnStartup();
