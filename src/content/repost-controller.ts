import { detectPageHealth, sleep } from './group-reader';
import { queryAll, queryFirst } from './selectors';

export type RepostState = 'reposted' | 'not-reposted' | 'unknown';

export interface RepostExecutionResult {
  reposted: boolean;
  alreadyReposted: boolean;
  redone: boolean;
}

function isDirectChildOfArticle(el: Element, article: Element): boolean {
  if (el.closest('article') !== article) return false;
  for (let curr: Element | null = el; curr && curr !== article; curr = curr.parentElement) {
    if (curr.matches('div[role="link"][tabindex="0"]')) return false;
  }
  return true;
}

export function findFocalPostArticle(tweetId: string): Element | null {
  const articles = queryAll('postArticle');
  const matched = articles.filter((article) =>
    Array.from(article.querySelectorAll('a[href*="/status/"]')).some((link) => {
      if (!isDirectChildOfArticle(link, article)) return false;
      const href = link.getAttribute('href') ?? '';
      return new RegExp(`/status(?:es)?/${tweetId}(?:[/?#]|$)`).test(href);
    }),
  );
  return matched.find((a) => a.getAttribute('tabindex') === '-1') ?? matched[0] ?? articles[0] ?? null;
}

export function getArticleRepostState(article: Element | null): RepostState {
  if (!article) return 'unknown';
  const doneBtn = queryAll('repostDone', article).find((el) => isDirectChildOfArticle(el, article));
  if (doneBtn) return 'reposted';
  const notDoneBtn = queryAll('repostNotDone', article).find((el) => isDirectChildOfArticle(el, article));
  if (notDoneBtn) return 'not-reposted';
  return 'unknown';
}

function isButtonEnabled(btn: Element | null): btn is HTMLElement {
  if (!btn || !btn.isConnected) return false;
  if ((btn as HTMLButtonElement).disabled) return false;
  if (btn.getAttribute('aria-disabled') === 'true') return false;
  return true;
}

async function waitFor<T>(
  predicate: () => T | null,
  timeoutMs: number,
  shouldAbort?: () => boolean,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shouldAbort?.()) throw new Error('Execution stopped.');
    const value = predicate();
    if (value) return value;
    await sleep(150);
  }
  return null;
}

export async function performRepostOnPage(options: {
  tweetId: string;
  redoReposted?: boolean;
  shouldAbort?: () => boolean;
}): Promise<RepostExecutionResult> {
  const { tweetId, redoReposted = false, shouldAbort } = options;

  const readyArticle = await waitFor(
    () => {
      const health = detectPageHealth();
      if (health === 'login') throw Object.assign(new Error('X login required.'), { code: 'login' });
      if (health === 'unavailable') {
        throw Object.assign(new Error('Post is unavailable or deleted.'), { code: 'unavailable' });
      }
      const article = findFocalPostArticle(tweetId);
      return article && getArticleRepostState(article) !== 'unknown' ? article : null;
    },
    15_000,
    shouldAbort,
  );

  if (!readyArticle) {
    const health = detectPageHealth();
    if (health === 'unavailable') {
      throw Object.assign(new Error('Post is unavailable or deleted.'), { code: 'unavailable' });
    }
    throw Object.assign(new Error('Could not find repost button on post.'), { code: 'repost-control-missing' });
  }

  let state = getArticleRepostState(readyArticle);
  let redone = false;

  if (state === 'reposted') {
    if (!redoReposted) {
      return { reposted: true, alreadyReposted: true, redone: false };
    }

    const undoBtn = queryAll('repostDone', readyArticle).find((el) => isDirectChildOfArticle(el, readyArticle)) ?? null;
    if (!isButtonEnabled(undoBtn)) {
      throw Object.assign(new Error('Undo repost button is disabled.'), { code: 'repost-control-missing' });
    }
    undoBtn.click();

    const confirmUndo = await waitFor(() => {
      if (getArticleRepostState(findFocalPostArticle(tweetId)) === 'not-reposted') return 'done' as const;
      const btn = queryFirst('unrepostConfirm');
      return isButtonEnabled(btn) ? btn : null;
    }, 8_000, shouldAbort);

    if (!confirmUndo) {
      throw Object.assign(new Error('Undo repost confirmation did not appear.'), { code: 'unrepost-confirmation-missing' });
    }
    if (confirmUndo !== 'done') {
      confirmUndo.click();
    }

    const undone = await waitFor(
      () => (getArticleRepostState(findFocalPostArticle(tweetId)) === 'not-reposted' ? true : null),
      10_000,
      shouldAbort,
    );
    if (!undone) {
      throw Object.assign(new Error('X did not confirm undo repost.'), { code: 'unrepost-unconfirmed' });
    }
    redone = true;
    state = 'not-reposted';
  }

  if (state !== 'not-reposted') {
    throw Object.assign(new Error('Repost state could not be verified.'), { code: 'repost-state-unknown' });
  }

  const currentArticle = findFocalPostArticle(tweetId);
  const repostBtn =
    (currentArticle && queryAll('repostNotDone', currentArticle).find((el) => isDirectChildOfArticle(el, currentArticle))) ??
    null;

  if (!isButtonEnabled(repostBtn)) {
    throw Object.assign(new Error('Repost button is disabled or missing.'), { code: 'repost-control-missing' });
  }

  repostBtn.click();

  const confirmRepost = await waitFor(() => {
    if (getArticleRepostState(findFocalPostArticle(tweetId)) === 'reposted') return 'done' as const;
    const btn = queryFirst('repostConfirm');
    return isButtonEnabled(btn) ? btn : null;
  }, 8_000, shouldAbort);

  if (!confirmRepost) {
    throw Object.assign(new Error('Repost confirmation menu did not appear.'), { code: 'repost-confirmation-missing' });
  }
  if (confirmRepost !== 'done') {
    confirmRepost.click();
  }

  const confirmed = await waitFor(
    () => (getArticleRepostState(findFocalPostArticle(tweetId)) === 'reposted' ? true : null),
    12_000,
    shouldAbort,
  );
  if (!confirmed) {
    throw Object.assign(new Error('X did not confirm the repost.'), { code: 'repost-unconfirmed' });
  }

  return { reposted: true, alreadyReposted: false, redone };
}
