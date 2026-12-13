import { DATA_SAVER_RULE_IDS } from '../../shared/constants';

export const MEDIA_BLOCK_DOMAINS = ['pbs.twimg.com', 'video.twimg.com'] as const;
export const X_INITIATOR_DOMAINS = ['x.com', 'twitter.com'] as const;

/**
 * Builds Manifest V3 declarativeNetRequest session rules that block image and video
 * network requests on X during an active execution session.
 */
export function buildDataSaverSessionRules(tabId?: number | null): chrome.declarativeNetRequest.Rule[] {
  const tabCondition = typeof tabId === 'number' && Number.isInteger(tabId) && tabId >= 0 ? { tabIds: [tabId] } : {};

  return [
    {
      id: DATA_SAVER_RULE_IDS[0],
      priority: 1,
      action: { type: 'block' as chrome.declarativeNetRequest.RuleActionType },
      condition: {
        ...tabCondition,
        requestDomains: [...MEDIA_BLOCK_DOMAINS],
        initiatorDomains: [...X_INITIATOR_DOMAINS],
        resourceTypes: [
          'image',
          'media',
          'xmlhttprequest',
          'other',
        ] as chrome.declarativeNetRequest.ResourceType[],
      },
    },
    {
      id: DATA_SAVER_RULE_IDS[1],
      priority: 1,
      action: { type: 'block' as chrome.declarativeNetRequest.RuleActionType },
      condition: {
        ...tabCondition,
        initiatorDomains: [...X_INITIATOR_DOMAINS],
        resourceTypes: ['image', 'media'] as chrome.declarativeNetRequest.ResourceType[],
      },
    },
  ];
}

export class DataSaverManager {
  private active = false;
  private activeTabId: number | null = null;

  isActive(): boolean {
    return this.active;
  }

  getActiveTabId(): number | null {
    return this.activeTabId;
  }

  async enable(tabId?: number | null): Promise<{ applied: boolean }> {
    const dnr = globalThis.chrome?.declarativeNetRequest;
    if (!dnr?.updateSessionRules) {
      return { applied: false };
    }

    const rules = buildDataSaverSessionRules(tabId);
    await dnr.updateSessionRules({
      removeRuleIds: [...DATA_SAVER_RULE_IDS],
      addRules: rules,
    });

    this.active = true;
    this.activeTabId = typeof tabId === 'number' ? tabId : null;
    return { applied: true };
  }

  async disable(): Promise<{ applied: boolean }> {
    const dnr = globalThis.chrome?.declarativeNetRequest;
    if (!dnr?.updateSessionRules) {
      this.active = false;
      this.activeTabId = null;
      return { applied: false };
    }

    await dnr.updateSessionRules({
      removeRuleIds: [...DATA_SAVER_RULE_IDS],
      addRules: [],
    });

    this.active = false;
    this.activeTabId = null;
    return { applied: true };
  }
}

export const dataSaverManager = new DataSaverManager();
