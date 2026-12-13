export const X_SELECTORS = {
  primaryColumn: ['[data-testid="primaryColumn"]', 'main[role="main"]'],
  loginWall: ['[data-testid="loginButton"]', 'a[href="/login"]', 'a[href="/i/flow/login"]'],
  passcodePrompt: ['input[type="password"]', '[data-testid="pinInput"]'],
  profileLink: ['a[data-testid="AppTabBar_Profile_Link"]'],
  accountSwitcher: ['[data-testid="SideNav_AccountSwitcher_Button"]'],
  inboxPanel: ['[data-testid="DMDrawer"]', '[data-testid="DmActivityViewport"]', 'section[aria-label*="Messages"]'],
  conversationRow: ['[data-testid^="dm-conversation-item-"]', '[data-testid="conversation"]'],
  messageList: ['[data-testid="dm-message-list"]', '[data-testid="DmActivityViewport"]'],
  messageRow: ['[data-dm-message-row]', '[data-testid^="message-"]', '[data-testid="messageEntry"]'],
  messageText: ['[data-testid="messageText"]', '[data-testid="tweetText"]'],
  composer: [
    '[data-testid="dmComposerTextInput"]',
    'textarea[data-testid="dmComposerTextInput"]',
    '[contenteditable="true"][role="textbox"]',
  ],
  sendMessage: ['[data-testid="dmComposerSendButton"]', 'button[aria-label="Send"]'],
  postArticle: ['article[data-testid="tweet"]', 'article'],
  postPermalink: ['a[href*="/status/"]'],
  quotedPost: ['div[role="link"][tabindex="0"]'],
  repostNotDone: ['[data-testid="retweet"]', 'button[data-testid="retweet"]'],
  repostDone: ['[data-testid="unretweet"]', 'button[data-testid="unretweet"]'],
  repostConfirm: ['[data-testid="retweetConfirm"]'],
  unrepostConfirm: ['[data-testid="unretweetConfirm"]'],
} as const;

export type SelectorKey = keyof typeof X_SELECTORS;

function getSearchRoots(root: Document | Element = document): Array<Document | Element | ShadowRoot> {
  if (root !== document) return [root];
  const roots: Array<Document | Element | ShadowRoot> = [document];
  const body = document.body;
  if (!body) return roots;

  for (const el of body.querySelectorAll('*')) {
    if (el.shadowRoot) {
      roots.push(el.shadowRoot);
    }
  }
  return roots;
}

export function queryFirst(key: SelectorKey, root: Document | Element = document): Element | null {
  const roots = getSearchRoots(root);
  for (const selector of X_SELECTORS[key]) {
    for (const r of roots) {
      try {
        const found = r.querySelector(selector);
        if (found) return found;
      } catch {
        // Ignore invalid selector
      }
    }
  }
  return null;
}

export function queryAll(key: SelectorKey, root: Document | Element = document): Element[] {
  const roots = getSearchRoots(root);
  for (const selector of X_SELECTORS[key]) {
    const matches: Element[] = [];
    for (const r of roots) {
      try {
        matches.push(...Array.from(r.querySelectorAll(selector)));
      } catch {
        // Ignore invalid selector
      }
    }
    if (matches.length > 0) return matches;
  }
  return [];
}

export function probeSelectors(root: Document | Element = document): Record<string, { matched: string | null; count: number }> {
  const roots = getSearchRoots(root);
  const report: Record<string, { matched: string | null; count: number }> = {};
  for (const [key, list] of Object.entries(X_SELECTORS)) {
    report[key] = { matched: null, count: 0 };
    for (const selector of list) {
      let count = 0;
      for (const r of roots) {
        try {
          count += r.querySelectorAll(selector).length;
        } catch {
          // Ignore
        }
      }
      if (count > 0) {
        report[key] = { matched: selector, count };
        break;
      }
    }
  }
  return report;
}
