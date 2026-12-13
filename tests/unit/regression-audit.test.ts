import { describe, expect, it } from 'vitest';
import { isGroupConversationRow } from '../../src/content/group-reader';
import {
  extractLinksFromMessage,
  mergeChronologicalMessages,
  selectMessagesInBoundary,
} from '../../src/modules/repost/link-parser';
import { QueueManager } from '../../src/background/queue-manager';
import { InMemoryStorageAdapter } from '../../src/modules/storage';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../../src/shared/constants';
import type { ChatMessage, QueueItem } from '../../src/shared/types';

function makeMsg(key: string, own: boolean, text: string, ts: number | null = null): ChatMessage {
  return {
    key,
    kind: 'message',
    own,
    text,
    fullText: text,
    anchors: [],
    ts,
    tsLow: ts,
    senderHandle: own ? null : '@user',
  };
}

describe('Phase 1.5 regression & edge-case validation', () => {
  it('distinguishes group conversations from 1-on-1 DMs and ambiguous rows', () => {
    // 1. One-to-one DM with two participants
    expect(isGroupConversationRow('12345-67890', 'Alice, 2 people', 2)).toBe(false);
    // 2. Group conversation with multiple participants (>= 3)
    expect(isGroupConversationRow('999888', 'Design Team, 5 members', 5)).toBe(true);
    // 3. Group with explicit group-chat aria label
    expect(isGroupConversationRow('999888', 'Alpha, Group chat with 2 people', 2)).toBe(true);
    // 4. Conversation with g<digits> ID
    expect(isGroupConversationRow('g987654321', 'Alpha', null)).toBe(true);
    // 5. Ambiguous conversation with insufficient metadata
    expect(isGroupConversationRow('abc123', 'Unknown chat', null)).toBe(false);
  });

  it('does not persist private DM message text in storage when enqueuing', async () => {
    const mem = new InMemoryStorageAdapter();
    const qm = new QueueManager(mem);

    await qm.enqueueGroupExtraction(
      'g987654321',
      {
        posts: [
          {
            link: {
              type: 'post',
              tweetId: '55555',
              handle: 'alice',
              handleDisplay: 'Alice',
              canonicalUrl: 'https://x.com/Alice/status/55555',
            },
            messageKey: 'msg-555',
            sharedAt: 1700000000000,
          },
        ],
        shortlinks: [],
      },
      DEFAULT_SETTINGS,
    );

    const stored = await mem.get<Record<string, QueueItem>>(STORAGE_KEYS.QUEUE, {});
    expect(stored['55555'].sourceMessageKey).toBe('msg-555');
    expect(stored['55555'].sharedAt).toBe(1700000000000);
    expect('dmText' in stored['55555']).toBe(false);
  });

  it('preserves chronological order when merging upward scroll batches without timestamps', () => {
    // First batch (bottom of chat): m3 (newest)
    const batch1 = [makeMsg('m3', false, 'https://x.com/a/status/300003')];
    // Second batch (scrolled up): m1, m2 (own Done), m3
    const batch2 = [
      makeMsg('m1', false, 'https://x.com/a/status/100001'),
      makeMsg('m2', true, 'Done All ✅'),
      makeMsg('m3', false, 'https://x.com/a/status/300003'),
    ];

    const merged = mergeChronologicalMessages(batch1, batch2);
    expect(merged.map((m) => m.key)).toEqual(['m1', 'm2', 'm3']);

    const bounded = selectMessagesInBoundary(merged, {
      fallbackMs: Date.now() - 25 * 3600_000,
    });
    expect(bounded.map((m) => m.key)).toEqual(['m3']);
  });

  it('handles boundary edge cases: no own message, own URL message, consecutive own messages', () => {
    const now = 1_700_000_000_000;
    const msgs = [
      makeMsg('m1', false, 'https://x.com/a/status/100001', now - 5000),
      makeMsg('m2', true, 'https://x.com/me/status/100002', now - 4000),
      makeMsg('m3', false, 'https://x.com/b/status/100003', now - 3000),
    ];

    // Own message containing a status URL is NOT a completion boundary
    const selected = selectMessagesInBoundary(msgs, {
      fallbackMs: now - 60_000,
      includeOwnMessages: false,
    });
    expect(selected.map((m) => m.key)).toEqual(['m1', 'm3']);
  });

  it('extracts multiple URLs in one message and ignores unrelated links', () => {
    const res = extractLinksFromMessage({
      anchors: [
        { href: 'https://google.com', text: 'google' },
        { href: 'https://x.com/u1/status/111111', text: 'p1' },
        { href: 'https://vxtwitter.com/u2/status/222222', text: 'p2' },
      ],
      text: 'Check https://x.com/u1/status/111111 and https://vxtwitter.com/u2/status/222222 and https://example.org',
      fullText: '',
    });

    expect(res.posts.map((p) => p.tweetId)).toEqual(['111111', '222222']);
  });

  it('recovers interrupted PROCESSING items as PENDING with interruptedRecovery flag', async () => {
    const mem = new InMemoryStorageAdapter();
    const qm = new QueueManager(mem);

    const initialQueue: Record<string, QueueItem> = {
      '11111': {
        id: '11111',
        postUrl: 'https://x.com/a/status/11111',
        tweetId: '11111',
        handle: 'a',
        sourceGroupId: 'g1',
        sourceGroupIds: ['g1'],
        sharedBy: null,
        sharedAt: 1000,
        sourceMessageKey: 'msg-1',
        status: 'COMPLETED',
        createdAt: 1000,
        processedAt: 2000,
        retryCount: 0,
        error: null,
        errorCode: null,
      },
      '22222': {
        id: '22222',
        postUrl: 'https://x.com/b/status/22222',
        tweetId: '22222',
        handle: 'b',
        sourceGroupId: 'g1',
        sourceGroupIds: ['g1'],
        sharedBy: null,
        sharedAt: 1500,
        sourceMessageKey: 'msg-2',
        status: 'PROCESSING',
        createdAt: 1500,
        processedAt: null,
        retryCount: 0,
        error: null,
        errorCode: null,
      },
    };

    await mem.set(STORAGE_KEYS.QUEUE, initialQueue);
    const resetCount = await qm.resetInterruptedItems();
    expect(resetCount).toBe(1);

    const recovered = await qm.getQueue();
    expect(recovered['11111'].status).toBe('COMPLETED');
    expect(recovered['22222'].status).toBe('PENDING');
    expect(recovered['22222'].interruptedRecovery).toBe(true);
  });
});
