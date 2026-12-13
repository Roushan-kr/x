import { describe, expect, it } from 'vitest';
import {
  enqueueExtractedPosts,
  getGroupCompletion,
  getQueueCounts,
  nextPendingItem,
  renderCompletionTemplate,
  transitionQueueItem,
} from '../../src/modules/queue';
import type { ProcessedPostRecord } from '../../src/shared/types';

describe('queue module', () => {
  it('deduplicates posts across groups and skips already processed posts', () => {
    const processed: Record<string, ProcessedPostRecord> = {
      '99999': { tweetId: '99999', status: 'COMPLETED', processedAt: Date.now() },
    };

    const first = enqueueExtractedPosts(
      {},
      [
        {
          id: '11111',
          postUrl: 'https://x.com/a/status/11111',
          tweetId: '11111',
          handle: 'a',
          sourceGroupId: 'g1',
          sharedBy: null,
          sharedAt: 1000,
          dmText: 'hi',
        },
        {
          id: '99999',
          postUrl: 'https://x.com/b/status/99999',
          tweetId: '99999',
          handle: 'b',
          sourceGroupId: 'g1',
          sharedBy: null,
          sharedAt: 2000,
          dmText: 'done already',
        },
      ],
      processed,
    );

    expect(first.added).toBe(1);
    expect(first.skippedProcessed).toBe(1);

    const second = enqueueExtractedPosts(
      first.queue,
      [
        {
          id: '11111',
          postUrl: 'https://x.com/a/status/11111',
          tweetId: '11111',
          handle: 'a',
          sourceGroupId: 'g2',
          sharedBy: null,
          sharedAt: 3000,
          dmText: 'hi again',
        },
      ],
      processed,
    );

    expect(second.added).toBe(0);
    expect(second.merged).toBe(1);
    expect(second.queue['11111'].sourceGroupIds).toEqual(['g1', 'g2']);
  });

  it('orders pending items by group order and tracks status transitions', () => {
    const { queue } = enqueueExtractedPosts(
      {},
      [
        {
          id: '22222',
          postUrl: 'https://x.com/a/status/22222',
          tweetId: '22222',
          handle: 'a',
          sourceGroupId: 'g2',
          sharedBy: null,
          sharedAt: 100,
          dmText: null,
        },
        {
          id: '11111',
          postUrl: 'https://x.com/b/status/11111',
          tweetId: '11111',
          handle: 'b',
          sourceGroupId: 'g1',
          sharedBy: null,
          sharedAt: 200,
          dmText: null,
        },
      ],
      {},
    );

    const next = nextPendingItem(queue, ['g1', 'g2']);
    expect(next?.id).toBe('11111');

    const completed = transitionQueueItem(queue['11111'], 'COMPLETED');
    const failed = transitionQueueItem(queue['22222'], 'NEEDS_ATTENTION', {
      error: 'Post unavailable',
      errorCode: 'unavailable',
      incrementRetry: true,
    });

    const updatedQueue = { '11111': completed, '22222': failed };
    const counts = getQueueCounts(updatedQueue);
    expect(counts.completed).toBe(1);
    expect(counts.needsAttention).toBe(1);
    expect(counts.pending).toBe(0);

    expect(getGroupCompletion(updatedQueue, 'g1').allHandled).toBe(true);
    expect(getGroupCompletion(updatedQueue, 'g2').allHandled).toBe(false);
  });

  it('renders completion template variables', () => {
    expect(
      renderCompletionTemplate('Done {count} in {group} ({date})', {
        count: 5,
        group: 'Alpha',
        date: '13 Dec',
      }),
    ).toBe('Done 5 in Alpha (13 Dec)');
  });
});
