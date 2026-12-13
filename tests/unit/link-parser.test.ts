import { describe, expect, it } from 'vitest';
import {
  extractLinksFromMessage,
  parsePostUrl,
  parseTcoHtmlRedirect,
  selectMessagesInBoundary,
} from '../../src/modules/repost/link-parser';
import type { ChatMessage } from '../../src/shared/types';

describe('link-parser', () => {
  it('normalizes x.com, twitter.com, and mirror post URLs', () => {
    expect(parsePostUrl('https://twitter.com/AliceDev/status/1888888888888888888?s=20')?.canonicalUrl).toBe(
      'https://x.com/AliceDev/status/1888888888888888888',
    );
    expect(parsePostUrl('https://fxtwitter.com/bob/status/1999999999999999999')?.canonicalUrl).toBe(
      'https://x.com/bob/status/1999999999999999999',
    );
    expect(parsePostUrl('https://x.com/i/web/status/1777777777777777777')?.canonicalUrl).toBe(
      'https://x.com/i/status/1777777777777777777',
    );
    expect(parsePostUrl('https://x.com/explore')).toBeNull();
  });

  it('extracts posts and shortlinks while filtering self posts', () => {
    const res = extractLinksFromMessage(
      {
        anchors: [
          { href: 'https://x.com/myhandle/status/1111111111111111111', text: 'mine' },
          { href: 'https://x.com/otheruser/status/2222222222222222222', text: 'theirs' },
          { href: 'https://t.co/AbCdEf12', text: 'https://t.co/AbCdEf12' },
        ],
        text: 'check https://x.com/otheruser/status/2222222222222222222 and https://example.com/blog',
        fullText: '',
      },
      { selfHandle: '@myhandle', includeSelfPosts: false },
    );

    expect(res.selfFilteredCount).toBe(1);
    expect(res.posts).toHaveLength(1);
    expect(res.posts[0].tweetId).toBe('2222222222222222222');
    expect(res.shortlinks).toHaveLength(1);
    expect(res.shortlinks[0].url).toBe('https://t.co/AbCdEf12');
  });

  it('parses t.co HTML refresh and JS redirects', () => {
    expect(
      parseTcoHtmlRedirect('<meta http-equiv="refresh" content="0;URL=https://x.com/user/status/1234567890">'),
    ).toBe('https://x.com/user/status/1234567890');
    expect(
      parseTcoHtmlRedirect('<script>location.replace("https:\\/\\/x.com\\/user\\/status\\/9876543210")</script>'),
    ).toBe('https://x.com/user/status/9876543210');
  });

  it('stops reading at own completion message boundary', () => {
    const now = 1_700_000_000_000;
    const messages: ChatMessage[] = [
      {
        key: 'm1',
        kind: 'message',
        own: false,
        text: 'old https://x.com/a/status/100001',
        fullText: '',
        anchors: [],
        ts: now - 3600_000,
        tsLow: now - 3600_000,
        senderHandle: '@a',
      },
      {
        key: 'm2',
        kind: 'message',
        own: true,
        text: 'Done All ✅',
        fullText: 'Done All ✅',
        anchors: [],
        ts: now - 1800_000,
        tsLow: now - 1800_000,
        senderHandle: null,
      },
      {
        key: 'm3',
        kind: 'message',
        own: false,
        text: 'new https://x.com/b/status/100002',
        fullText: '',
        anchors: [],
        ts: now - 600_000,
        tsLow: now - 600_000,
        senderHandle: '@b',
      },
    ];

    const selected = selectMessagesInBoundary(messages, {
      fallbackMs: now - 25 * 3600_000,
    });
    expect(selected.map((m) => m.key)).toEqual(['m3']);
  });
});
