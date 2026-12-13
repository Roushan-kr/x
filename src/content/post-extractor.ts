import type { ChatMessage } from '../shared/types';
import {
  extractLinksFromMessage,
  selectMessagesInBoundary,
  type ParsedPostLink,
  type ShortlinkCandidate,
} from '../modules/repost/link-parser';

export interface ExtractedGroupLinks {
  posts: Array<{
    link: ParsedPostLink;
    messageKey: string;
    sharedAt: number | null;
    dmText: string;
  }>;
  shortlinks: Array<{
    shortlink: ShortlinkCandidate;
    messageKey: string;
    sharedAt: number | null;
    dmText: string;
  }>;
  selfFilteredCount: number;
}

export function extractEligibleLinksFromMessages(
  messages: ChatMessage[],
  options: {
    fallbackHours: number;
    lastProcessedAt?: number | null;
    includeOwnMessages?: boolean;
    includeSelfPosts?: boolean;
    selfHandle?: string | null;
    now?: number;
  },
): ExtractedGroupLinks {
  const now = options.now ?? Date.now();
  const fallbackMs = now - options.fallbackHours * 60 * 60 * 1000;

  const bounded = selectMessagesInBoundary(messages, {
    fallbackMs,
    lastProcessedAt: options.lastProcessedAt,
    includeOwnMessages: options.includeOwnMessages,
  });

  const posts: ExtractedGroupLinks['posts'] = [];
  const shortlinks: ExtractedGroupLinks['shortlinks'] = [];
  let selfFilteredCount = 0;

  for (const msg of bounded) {
    const extracted = extractLinksFromMessage(msg, {
      selfHandle: options.selfHandle,
      includeSelfPosts: options.includeSelfPosts,
    });
    selfFilteredCount += extracted.selfFilteredCount;
    const snippet = msg.text.slice(0, 140);

    for (const link of extracted.posts) {
      posts.push({
        link,
        messageKey: msg.key,
        sharedAt: msg.ts,
        dmText: snippet,
      });
    }
    for (const shortlink of extracted.shortlinks) {
      shortlinks.push({
        shortlink,
        messageKey: msg.key,
        sharedAt: msg.ts,
        dmText: snippet,
      });
    }
  }

  return { posts, shortlinks, selfFilteredCount };
}
