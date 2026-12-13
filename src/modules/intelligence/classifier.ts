import type { PostClassification, QueueItem } from '../../shared/types';

export interface ClassificationInput {
  postUrl: string;
  tweetId: string | null;
  handle: string | null;
  text?: string;
  isReply?: boolean;
  isRepost?: boolean;
  hasMedia?: boolean;
  mediaCount?: number;
  externalUrls?: string[];
}

const PROMO_RE = /\b(giveaway|airdrop|whitelist|mint now|sponsored|promo code|discount|use code|buy now)\b/i;

/**
 * Deterministic, explainable post classifier using observable metadata.
 * Low confidence or unknown classifications never discard posts.
 */
export function classifyPost(input: ClassificationInput): PostClassification {
  const reasons: string[] = [];

  if (!input.tweetId || !/^https:\/\/(?:x|twitter)\.com\//.test(input.postUrl)) {
    return {
      category: 'unsupported',
      reasons: ['Missing valid tweetId or non-X post URL.'],
      confidence: 'high',
    };
  }

  if (input.isRepost) {
    return {
      category: 'repost',
      reasons: ['Post metadata indicates a repost/retweet.'],
      confidence: 'high',
    };
  }

  if (input.isReply || /^@\w+/.test((input.text ?? '').trim())) {
    return {
      category: 'reply',
      reasons: ['Post is a reply or starts with an @mention.'],
      confidence: input.isReply ? 'high' : 'medium',
    };
  }

  if (input.text && PROMO_RE.test(input.text)) {
    return {
      category: 'promotional',
      reasons: ['Post text matches promotional keyword pattern.'],
      confidence: 'medium',
    };
  }

  if ((input.mediaCount ?? 0) >= 2 || input.hasMedia) {
    reasons.push('Post contains media attachments.');
    return {
      category: 'media_heavy',
      reasons,
      confidence: 'medium',
    };
  }

  if ((input.externalUrls?.length ?? 0) > 0) {
    return {
      category: 'external_link',
      reasons: ['Post contains external non-X URL(s).'],
      confidence: 'high',
    };
  }

  if (input.tweetId && input.handle) {
    return {
      category: 'original',
      reasons: ['Standard X status post with valid author handle.'],
      confidence: 'medium',
    };
  }

  return {
    category: 'unknown',
    reasons: ['Insufficient observable metadata to specialize category.'],
    confidence: 'low',
  };
}

export function classifyQueueItem(item: QueueItem): PostClassification {
  return classifyPost({
    postUrl: item.postUrl,
    tweetId: item.tweetId,
    handle: item.handle,
  });
}
