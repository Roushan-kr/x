import type { ChatMessage } from '../../shared/types';

export interface ParsedPostLink {
  type: 'post';
  tweetId: string;
  handle: string | null;
  handleDisplay: string | null;
  canonicalUrl: string;
}

export interface ShortlinkCandidate {
  type: 'shortlink';
  url: string;
  code: string;
}

const RESERVED_PATHS = new Set([
  'i',
  'home',
  'explore',
  'search',
  'settings',
  'messages',
  'notifications',
  'compose',
  'intent',
  'login',
  'logout',
  'signup',
  'tos',
  'privacy',
  'hashtag',
  'share',
  'account',
  'jobs',
  'lists',
]);

const X_HOST_RE = String.raw`(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com`;
const MIRROR_HOST_RE = String.raw`(?:(?:x|d)\.)?fxtwitter\.com|fixupx\.com|vxtwitter\.com|fixvx\.com|twittpr\.com`;
const POST_HOST_RE = `(?:${X_HOST_RE}|${MIRROR_HOST_RE})`;
const POST_PATH_RE = String.raw`\/(?:#!\/)?(?:i\/(?:web\/)?status|([A-Za-z0-9_]{1,15})\/status(?:es)?)\/(\d{5,25})(?![A-Za-z0-9_]|…|\.\.\.)`;

const TWEET_URL_RE = new RegExp(`(?:https?:\\/\\/|(?<![A-Za-z0-9_.\\-@/]))${POST_HOST_RE}${POST_PATH_RE}`, 'i');
const TWEET_URL_GLOBAL_RE = new RegExp(TWEET_URL_RE.source, 'gi');
const SHORTLINK_RE = /(?:https?:\/\/|(?<![A-Za-z0-9_.\-@/]))(?:www\.)?t\.co\/([A-Za-z0-9]{4,24})(?![A-Za-z0-9])/i;
const SHORTLINK_GLOBAL_RE = new RegExp(SHORTLINK_RE.source, 'gi');

export function isValidTweetId(id: string): boolean {
  if (!/^\d{5,25}$/.test(id)) return false;
  try {
    return BigInt(id) > 0n;
  } catch {
    return false;
  }
}

export function buildCanonicalPostUrl(tweetId: string, handle?: string | null): string {
  return handle ? `https://x.com/${handle}/status/${tweetId}` : `https://x.com/i/status/${tweetId}`;
}

export function parsePostUrl(rawUrl: string): ParsedPostLink | null {
  if (!rawUrl) return null;
  const match = rawUrl.match(TWEET_URL_RE);
  if (!match) return null;

  const rawHandle = match[1] ?? null;
  const tweetId = match[2];
  if (!isValidTweetId(tweetId)) return null;
  if (rawHandle && RESERVED_PATHS.has(rawHandle.toLowerCase())) return null;

  return {
    type: 'post',
    tweetId,
    handle: rawHandle ? rawHandle.toLowerCase() : null,
    handleDisplay: rawHandle,
    canonicalUrl: buildCanonicalPostUrl(tweetId, rawHandle),
  };
}

export function parseShortlink(rawUrl: string): ShortlinkCandidate | null {
  if (!rawUrl) return null;
  const match = rawUrl.match(SHORTLINK_RE);
  if (!match) return null;
  return {
    type: 'shortlink',
    url: `https://t.co/${match[1]}`,
    code: match[1],
  };
}

function looksTruncated(text: string): boolean {
  return /(?:…|\.\.\.)\s*$/.test(text.trim());
}

export interface ExtractMessageResult {
  posts: ParsedPostLink[];
  shortlinks: ShortlinkCandidate[];
  selfFilteredCount: number;
}

export function extractLinksFromMessage(
  message: Pick<ChatMessage, 'anchors' | 'text' | 'fullText'>,
  options: { selfHandle?: string | null; includeSelfPosts?: boolean } = {},
): ExtractMessageResult {
  const selfHandle = (options.selfHandle ?? '').replace(/^@/, '').toLowerCase();
  const postsMap = new Map<string, ParsedPostLink>();
  const shortlinksMap = new Map<string, ShortlinkCandidate>();
  let selfFilteredCount = 0;

  const addPost = (post: ParsedPostLink | null) => {
    if (!post) return;
    if (!postsMap.has(post.tweetId)) {
      postsMap.set(post.tweetId, post);
    }
  };

  const addShortlink = (shortlink: ShortlinkCandidate | null) => {
    if (!shortlink) return;
    if (!shortlinksMap.has(shortlink.url)) {
      shortlinksMap.set(shortlink.url, shortlink);
    }
  };

  const scanText = (text: string) => {
    if (!text) return;
    for (const match of text.matchAll(TWEET_URL_GLOBAL_RE)) {
      const parsed = parsePostUrl(match[0]);
      addPost(parsed);
    }
    for (const match of text.matchAll(SHORTLINK_GLOBAL_RE)) {
      const parsed = parseShortlink(match[0]);
      addShortlink(parsed);
    }
  };

  for (const anchor of message.anchors ?? []) {
    const href = anchor.href ?? '';
    const post = parsePostUrl(href);
    if (post) {
      addPost(post);
      continue;
    }

    const shortlink = parseShortlink(href);
    if (shortlink) {
      const titlePost = parsePostUrl(anchor.title ?? '');
      const textPost = looksTruncated(anchor.text ?? '') ? null : parsePostUrl(anchor.text ?? '');
      if (titlePost || textPost) {
        addPost(titlePost ?? textPost);
      } else {
        addShortlink(shortlink);
      }
      continue;
    }

    scanText(anchor.title ?? '');
    if (!looksTruncated(anchor.text ?? '')) {
      scanText(anchor.text ?? '');
    }
  }

  scanText(message.text ?? '');
  scanText(message.fullText ?? '');

  const posts: ParsedPostLink[] = [];
  for (const post of postsMap.values()) {
    if (selfHandle && post.handle === selfHandle && !options.includeSelfPosts) {
      selfFilteredCount += 1;
      continue;
    }
    posts.push(post);
  }

  return {
    posts,
    shortlinks: Array.from(shortlinksMap.values()),
    selfFilteredCount,
  };
}

export function parseTcoHtmlRedirect(html: string): string | null {
  if (!html) return null;
  const metaMatch = html.match(
    /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*?url=([^"'>\s]+)/i,
  );
  if (metaMatch?.[1]) {
    return metaMatch[1].replace(/&amp;/g, '&');
  }
  const jsMatch = html.match(/location\.replace\(\s*["']([^"']+)["']\s*\)/i);
  if (jsMatch?.[1]) {
    return jsMatch[1].replace(/\\\//g, '/');
  }
  const titleMatch = html.match(/<title>\s*(https?:\/\/[^<\s]+)\s*<\/title>/i);
  if (titleMatch?.[1]) {
    return titleMatch[1].replace(/&amp;/g, '&');
  }
  return null;
}

const LINK_MARKER_RE = /\/status(?:es)?\/\d{5,}|(?:^|[^A-Za-z0-9.])t\.co\/[A-Za-z0-9]{4,}/i;

export function isOwnCompletionBoundary(message: ChatMessage): boolean {
  if (!message.own || message.kind !== 'message') return false;
  const combined = `${message.text ?? ''} ${message.fullText ?? ''}`;
  if (LINK_MARKER_RE.test(combined)) return false;
  if ((message.anchors ?? []).some((a) => LINK_MARKER_RE.test(a.href ?? ''))) return false;
  return true;
}

export interface BoundaryOptions {
  fallbackMs: number;
  lastProcessedAt?: number | null;
  includeOwnMessages?: boolean;
}

/**
 * Selects messages from newest to oldest until hitting:
 * 1) User's own non-link message (completion/cutoff boundary),
 * 2) lastProcessedAt boundary, or
 * 3) fallbackMs timestamp boundary.
 * Returns selected messages in chronological (oldest -> newest) order.
 */
export function selectMessagesInBoundary(
  messages: ChatMessage[],
  options: BoundaryOptions,
): ChatMessage[] {
  const onlyMessages = messages.filter((m) => m.kind === 'message');
  const selected: ChatMessage[] = [];

  for (let i = onlyMessages.length - 1; i >= 0; i--) {
    const msg = onlyMessages[i];

    if (isOwnCompletionBoundary(msg)) {
      break;
    }

    const msgTs = msg.ts ?? msg.tsLow ?? null;
    if (msgTs !== null) {
      if (options.lastProcessedAt != null && msgTs <= options.lastProcessedAt) {
        break;
      }
      if (msgTs < options.fallbackMs) {
        break;
      }
    } else if (msg.olderThan != null && msg.olderThan < options.fallbackMs) {
      break;
    }

    if (msg.own && !options.includeOwnMessages) {
      continue;
    }

    selected.push(msg);
  }

  return selected.reverse();
}

/**
 * Merges a newly observed visible batch of messages (top-to-bottom DOM order)
 * into an accumulated chronological list, preserving oldest -> newest order
 * even when scrolling upward and when timestamps are unavailable.
 */
export function mergeChronologicalMessages(
  existing: ChatMessage[],
  batch: ChatMessage[],
): ChatMessage[] {
  const byKey = new Map<string, ChatMessage>(existing.map((m) => [m.key, m]));
  for (const m of batch) {
    byKey.set(m.key, m);
  }

  const order = existing.map((m) => m.key);
  const seen = new Set(order);
  let pending: string[] = [];
  let lastMatchedKey: string | null = null;

  for (const m of batch) {
    if (seen.has(m.key)) {
      if (pending.length > 0) {
        const insertAt = lastMatchedKey === null ? order.indexOf(m.key) : order.indexOf(lastMatchedKey) + 1;
        order.splice(Math.max(0, insertAt), 0, ...pending);
        for (const k of pending) seen.add(k);
        pending = [];
      }
      lastMatchedKey = m.key;
    } else if (!pending.includes(m.key)) {
      pending.push(m.key);
    }
  }

  if (pending.length > 0) {
    const insertAt = lastMatchedKey === null ? 0 : order.indexOf(lastMatchedKey) + 1;
    order.splice(Math.max(0, insertAt), 0, ...pending);
  }

  return order
    .map((k) => byKey.get(k)!)
    .filter(Boolean)
    .sort((a, b) => {
      if (a.ts != null && b.ts != null) return a.ts - b.ts;
      return 0;
    });
}
