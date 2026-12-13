import type { ChatMessage, GroupConversation } from '../shared/types';
import { mergeChronologicalMessages } from '../modules/repost/link-parser';
import { queryAll, queryFirst } from './selectors';

const DELAY_MULTIPLIERS: Record<number, number> = {
  1: 0.6,
  2: 0.8,
  3: 1,
  4: 1.35,
  5: 1.8,
};

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function detectSelfHandle(): string | null {
  const profileLink = queryFirst('profileLink');
  if (profileLink) {
    const href = profileLink.getAttribute('href') ?? '';
    const handle = href.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '').split(/[/?#]/)[0];
    if (/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
      return `@${handle}`;
    }
  }
  const switcher = queryFirst('accountSwitcher');
  if (switcher) {
    const match = (switcher.textContent ?? '').match(/@([A-Za-z0-9_]{1,15})/);
    if (match?.[1]) return `@${match[1]}`;
  }
  return null;
}

export type PageHealth = 'ok' | 'loading' | 'login' | 'locked' | 'unavailable' | 'error';

const UNAVAILABLE_RE =
  /this post is unavailable|content is restricted|withheld in|this post was deleted|this post has been deleted|this page doesn[’']t exist|hmm\.\.\.this page|account (?:is |has been )?suspended|from a suspended account|these posts are protected|this post is from an account that no longer exists|unable to view this post|this post violated the x rules/i;

export function detectPageHealth(): PageHealth {
  if (!document.body) return 'loading';
  const path = location.pathname || '';
  if (/^\/(?:i\/flow\/login|login|i\/flow\/signup)/.test(path) || (!detectSelfHandle() && queryFirst('loginWall'))) {
    return 'login';
  }
  const text = (document.body.innerText ?? document.body.textContent ?? '').slice(0, 6000);
  if (/enter (your )?(passcode|pin)|unlock (your )?(chats|messages)/i.test(text) && !queryFirst('messageList')) {
    return 'locked';
  }
  if (/\/status(?:es)?\/\d+/.test(path) && !queryFirst('postArticle') && UNAVAILABLE_RE.test(text)) {
    return 'unavailable';
  }
  return 'ok';
}

function findScrollContainer(el: Element): HTMLElement | null {
  let curr: HTMLElement | null = el.parentElement;
  while (curr) {
    const style = window.getComputedStyle(curr);
    if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

export function isGroupConversationRow(
  id: string,
  aria: string,
  memberCount: number | null,
): boolean {
  const isExplicitGroupAria = /\bgroup\s+chat\b/i.test(aria);
  if (isExplicitGroupAria) return true;
  if (/^g\d+$/i.test(id)) return true;
  if (/^\d+-\d+$/.test(id)) return false;
  if (memberCount !== null && memberCount >= 3) return true;
  return false;
}

export function readVisibleGroups(): GroupConversation[] {
  const rows = queryAll('conversationRow');
  const now = Date.now();
  const groups: GroupConversation[] = [];

  for (const row of rows) {
    const testId = row.getAttribute('data-testid') ?? '';
    const linkEl = row.matches('a[href]') ? row : row.querySelector('a[href]');
    const href = linkEl?.getAttribute('href') ?? '';

    let id = '';
    if (testId.startsWith('dm-conversation-item-')) {
      id = testId.slice('dm-conversation-item-'.length);
    } else if (href) {
      const m = href.match(/\/(?:i\/chat|messages)\/([A-Za-z0-9_-]+)/);
      if (m?.[1]) id = m[1];
    }
    if (!id) continue;

    const url = href ? new URL(href, location.origin).href : `https://x.com/i/chat/${id}`;
    const aria = row.getAttribute('aria-description') ?? row.getAttribute('aria-label') ?? '';
    const textLines = (row.textContent ?? '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const memberMatch = `${aria} ${row.textContent ?? ''}`.match(/(\d+)\s+(?:people|members|participants)/i);
    const memberCount = memberMatch ? Number(memberMatch[1]) : null;
    if (!isGroupConversationRow(id, aria, memberCount)) {
      continue;
    }

    const name = textLines[0] || aria.split(',')[0]?.trim() || `Group ${id.slice(-4)}`;
    const unread = /\bunread\b/i.test(aria) || !!row.querySelector('[data-testid="unread"]');

    groups.push({
      id,
      name: name.slice(0, 120),
      url,
      memberCount,
      lastActivityAt: null,
      unread,
      lastScannedAt: now,
    });
  }

  return groups;
}

export async function scanInboxGroups(
  options: { delayLevel?: number; shouldAbort?: () => boolean } = {},
): Promise<GroupConversation[]> {
  const health = detectPageHealth();
  if (health === 'login') throw new Error('Log in to X first.');
  if (health === 'locked') throw new Error('Unlock your X Chat passcode first.');

  const mult = DELAY_MULTIPLIERS[options.delayLevel ?? 3] ?? 1;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !options.shouldAbort?.()) {
    if (queryFirst('conversationRow')) break;
    await sleep(300);
  }

  const collected = new Map<string, GroupConversation>();
  const firstRow = queryFirst('conversationRow');
  const scroller = firstRow ? findScrollContainer(firstRow) : null;

  let stagnant = 0;
  while (stagnant < 3 && !options.shouldAbort?.()) {
    let addedInPass = false;
    for (const g of readVisibleGroups()) {
      if (!collected.has(g.id)) {
        collected.set(g.id, g);
        addedInPass = true;
      }
    }
    if (!scroller) break;
    const prevTop = scroller.scrollTop;
    scroller.scrollTop += scroller.clientHeight;
    await sleep(Math.round(500 * mult));
    if (!addedInPass || scroller.scrollTop === prevTop) {
      stagnant += 1;
    } else {
      stagnant = 0;
    }
  }

  if (scroller) scroller.scrollTop = 0;
  return Array.from(collected.values());
}

function isMessageOwn(row: Element): boolean {
  const side = row.getAttribute('data-side') ?? row.querySelector('[data-side]')?.getAttribute('data-side');
  if (side === 'end') return true;
  if (side === 'start') return false;
  if (row.classList.contains('justify-end')) return true;
  if (row.classList.contains('justify-start')) return false;
  return false;
}

function parseRowTimestamp(row: Element): number | null {
  const rawId =
    row.getAttribute('data-dm-message-row') ??
    (row.getAttribute('data-testid') ?? '').replace(/^message-/, '');
  if (/^\d{12,14}$/.test(rawId)) {
    const num = Number(rawId);
    if (num > Date.UTC(2015, 0, 1) && num < Date.now() + 86_400_000) {
      return num;
    }
  }
  const timeEl = row.querySelector('time[datetime]');
  if (timeEl) {
    const parsed = Date.parse(timeEl.getAttribute('datetime') ?? '');
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function readVisibleMessages(): ChatMessage[] {
  const list = queryFirst('messageList') ?? document.body;
  const rows = queryAll('messageRow', list);
  const messages: ChatMessage[] = [];

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const key =
      row.getAttribute('data-testid') ??
      row.getAttribute('data-dm-message-row') ??
      `msg-${idx}`;

    const anchors = Array.from(row.querySelectorAll('a[href]')).map((a) => ({
      href: (a as HTMLAnchorElement).href || a.getAttribute('href') || '',
      text: (a.textContent ?? '').trim(),
      title: a.getAttribute('title') ?? '',
    }));

    const textEl = row.querySelector('[data-testid="messageText"], [data-testid="tweetText"]');
    const text = (textEl?.textContent ?? row.textContent ?? '').replace(/\s+/g, ' ').trim();
    const fullText = (row.textContent ?? '').replace(/\s+/g, ' ').trim();
    const ts = parseRowTimestamp(row);

    messages.push({
      key,
      kind: 'message',
      own: isMessageOwn(row),
      text,
      fullText,
      anchors,
      ts,
      tsLow: ts,
      senderHandle: null,
    });
  }

  return messages;
}

export async function scrollAndReadGroupMessages(options: {
  maxMessages: number;
  maxScrollSeconds: number;
  delayLevel: number;
  shouldAbort?: () => boolean;
}): Promise<ChatMessage[]> {
  const health = detectPageHealth();
  if (health === 'login') throw new Error('Log in to X first.');
  if (health === 'locked') throw new Error('Unlock your X Chat passcode first.');

  const mult = DELAY_MULTIPLIERS[options.delayLevel] ?? 1;
  const deadline = Date.now() + options.maxScrollSeconds * 1000;
  let ordered: ChatMessage[] = [];

  const list = queryFirst('messageList');
  if (!list) {
    throw new Error('Group message list not found on page.');
  }

  const scroller = findScrollContainer(list) ?? (list as HTMLElement);
  scroller.scrollTop = scroller.scrollHeight;
  await sleep(Math.round(500 * mult));

  let stagnant = 0;
  while (Date.now() < deadline && ordered.length < options.maxMessages && stagnant < 3 && !options.shouldAbort?.()) {
    ordered = mergeChronologicalMessages(ordered, readVisibleMessages());

    const prevTop = scroller.scrollTop;
    if (prevTop <= 0) break;
    scroller.scrollTop = Math.max(0, prevTop - Math.max(200, Math.floor(scroller.clientHeight * 0.85)));
    await sleep(Math.round(450 * mult));
    if (scroller.scrollTop === prevTop) {
      stagnant += 1;
    } else {
      stagnant = 0;
    }
  }

  ordered = mergeChronologicalMessages(ordered, readVisibleMessages());
  return ordered;
}

export async function sendCompletionInChat(text: string): Promise<{ sent: boolean }> {
  const composer = queryFirst('composer') as HTMLElement | null;
  if (!composer) {
    throw new Error('Chat message composer not found.');
  }

  composer.focus();
  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    const proto =
      composer instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(composer, text);
    composer.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    document.execCommand('insertText', false, text);
  }

  await sleep(250);

  const sendBtn = queryFirst('sendMessage') as HTMLButtonElement | null;
  if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
    sendBtn.click();
    await sleep(600);
    return { sent: true };
  }

  composer.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    }),
  );
  await sleep(600);
  return { sent: true };
}
