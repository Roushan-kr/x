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
  }>;
  shortlinks: Array<{
    shortlink: ShortlinkCandidate;
    messageKey: string;
    sharedAt: number | null;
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

    for (const link of extracted.posts) {
      posts.push({
        link,
        messageKey: msg.key,
        sharedAt: msg.ts,
      });
    }
    for (const shortlink of extracted.shortlinks) {
      shortlinks.push({
        shortlink,
        messageKey: msg.key,
        sharedAt: msg.ts,
      });
    }
  }

  return { posts, shortlinks, selfFilteredCount };
}
