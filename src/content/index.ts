import {
  errorResponse,
  isMessageEnvelope,
  MSG_TYPES,
  okResponse,
  type MessageEnvelope,
} from '../shared/messaging';
import {
  detectPageHealth,
  detectSelfHandle,
  scanInboxGroups,
  scrollAndReadGroupMessages,
  sendCompletionInChat,
} from './group-reader';
import { extractEligibleLinksFromMessages } from './post-extractor';
import { performRepostOnPage } from './repost-controller';
import { probeSelectors } from './selectors';

let aborted = false;

async function handleContentMessage(msg: MessageEnvelope): Promise<unknown> {
  const payload = (msg.payload ?? {}) as Record<string, unknown>;

  switch (msg.type) {
    case MSG_TYPES.CS_PING:
      return {
        ready: true,
        url: location.href,
        health: detectPageHealth(),
        handle: detectSelfHandle(),
      };

    case MSG_TYPES.CS_STOP:
      aborted = true;
      return { stopped: true };

    case MSG_TYPES.CS_SCAN_GROUPS: {
      aborted = false;
      const groups = await scanInboxGroups({
        delayLevel: Number(payload.delayLevel ?? 3),
        shouldAbort: () => aborted,
      });
      return { groups };
    }

    case MSG_TYPES.CS_READ_GROUP: {
      aborted = false;
      const messages = await scrollAndReadGroupMessages({
        maxMessages: Number(payload.maxMessages ?? 1500),
        maxScrollSeconds: Number(payload.maxScrollSeconds ?? 180),
        delayLevel: Number(payload.delayLevel ?? 3),
        shouldAbort: () => aborted,
      });
      const extracted = extractEligibleLinksFromMessages(messages, {
        fallbackHours: Number(payload.fallbackHours ?? 25),
        lastProcessedAt: typeof payload.lastProcessedAt === 'number' ? payload.lastProcessedAt : null,
        includeOwnMessages: Boolean(payload.includeOwnMessages),
        includeSelfPosts: Boolean(payload.includeSelfPosts),
        selfHandle: detectSelfHandle(),
      });
      return extracted;
    }

    case MSG_TYPES.CS_REPOST_POST: {
      aborted = false;
      const tweetId = String(payload.tweetId ?? '');
      if (!tweetId) throw new Error('Missing tweetId');
      return performRepostOnPage({
        tweetId,
        redoReposted: Boolean(payload.redoReposted),
        shouldAbort: () => aborted,
      });
    }

    case MSG_TYPES.CS_SEND_COMPLETION: {
      const text = String(payload.text ?? '');
      if (!text.trim()) throw new Error('Completion message is empty.');
      return sendCompletionInChat(text);
    }

    case MSG_TYPES.CS_PROBE_SELECTORS:
      return {
        url: location.href,
        health: detectPageHealth(),
        results: probeSelectors(document),
      };

    default:
      throw new Error(`Unsupported content message: ${msg.type}`);
  }
}

chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse) => {
  if (!isMessageEnvelope(raw)) return false;

  handleContentMessage(raw)
    .then((data) => sendResponse(okResponse(data)))
    .catch((err) => {
      const code = (err as { code?: string })?.code;
      sendResponse(errorResponse(err, code));
    });

  return true;
});
