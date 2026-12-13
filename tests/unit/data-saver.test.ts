import { describe, expect, it, vi } from 'vitest';
import { buildDataSaverSessionRules, DataSaverManager, MEDIA_BLOCK_DOMAINS } from '../../src/modules/data-saver';
import { APP_CONFIG, isFeatureUnlocked } from '../../src/modules/entitlements';
import { DATA_SAVER_RULE_IDS } from '../../src/shared/constants';

describe('data saver & local config', () => {
  it('builds MV3 declarativeNetRequest rules blocking X image and video domains', () => {
    const rules = buildDataSaverSessionRules(42);
    expect(rules).toHaveLength(2);
    expect(rules[0].action.type).toBe('block');
    expect(rules[0].condition.tabIds).toEqual([42]);
    expect(rules[0].condition.requestDomains).toEqual([...MEDIA_BLOCK_DOMAINS]);
    expect(rules[0].condition.resourceTypes).toContain('image');
    expect(rules[0].condition.resourceTypes).toContain('media');
    expect(rules[1].condition.resourceTypes).toEqual(['image', 'media']);
  });

  it('enables and cleanly disables session rules via chrome.declarativeNetRequest', async () => {
    const updateSessionRules = vi.fn().mockResolvedValue(undefined);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      declarativeNetRequest: { updateSessionRules },
    };

    const manager = new DataSaverManager();
    expect(manager.isActive()).toBe(false);

    const enabled = await manager.enable(7);
    expect(enabled.applied).toBe(true);
    expect(manager.isActive()).toBe(true);
    expect(manager.getActiveTabId()).toBe(7);
    expect(updateSessionRules).toHaveBeenCalledWith(
      expect.objectContaining({
        removeRuleIds: [...DATA_SAVER_RULE_IDS],
        addRules: expect.arrayContaining([expect.objectContaining({ id: DATA_SAVER_RULE_IDS[0] })]),
      }),
    );

    const disabled = await manager.disable();
    expect(disabled.applied).toBe(true);
    expect(manager.isActive()).toBe(false);
    expect(manager.getActiveTabId()).toBeNull();
    expect(updateSessionRules).toHaveBeenLastCalledWith({
      removeRuleIds: [...DATA_SAVER_RULE_IDS],
      addRules: [],
    });
  });

  it('keeps local APP_CONFIG unlocked without any licensing backend', () => {
    expect(APP_CONFIG.APP_KEY).toBe('DEV-LOCAL-001');
    expect(APP_CONFIG.REQUIRE_KEY).toBe(false);
    expect(isFeatureUnlocked()).toBe(true);
  });
});
