import { describe, expect, it, vi } from 'vitest';
import { buildDataSaverSessionRules, DataSaverManager, MEDIA_BLOCK_DOMAINS } from '../../src/modules/data-saver';
import { APP_CONFIG, isFeatureUnlocked } from '../../src/modules/entitlements';
import { DATA_SAVER_RULE_IDS } from '../../src/shared/constants';

describe('data saver & local config', () => {
  it('builds unique MV3 declarativeNetRequest rules without blocking X API XHRs', () => {
    const rules = buildDataSaverSessionRules(42);
    const ids = rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(rules).toHaveLength(2);
    expect(rules[0].action.type).toBe('block');
    expect(rules[0].condition.tabIds).toEqual([42]);
    expect(rules[0].condition.requestDomains).toEqual([...MEDIA_BLOCK_DOMAINS]);
    expect(rules[0].condition.resourceTypes).toContain('image');
    expect(rules[0].condition.resourceTypes).toContain('media');
    expect(rules[1].condition.resourceTypes).toEqual(['image', 'media']);
    // Rule 9202 does not block xmlhttprequest; Rule 9201 only targets media CDNs.
    expect(rules[1].condition.resourceTypes).not.toContain('xmlhttprequest');
  });

  it('handles repeated enable/disable calls and cleans up only Data Saver rules after errors', async () => {
    const updateSessionRules = vi.fn().mockResolvedValue(undefined);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      declarativeNetRequest: { updateSessionRules },
    };

    const manager = new DataSaverManager();
    await manager.enable(7);
    await manager.enable(7);
    expect(updateSessionRules).toHaveBeenCalledTimes(2);
    // Every enable call removes DATA_SAVER_RULE_IDS first so no duplicates accumulate
    expect(updateSessionRules).toHaveBeenLastCalledWith(
      expect.objectContaining({
        removeRuleIds: [...DATA_SAVER_RULE_IDS],
      }),
    );

    // Simulate execution error with finally cleanup
    await expect(
      (async () => {
        try {
          throw new Error('simulated failure');
        } finally {
          await manager.disable();
        }
      })(),
    ).rejects.toThrow('simulated failure');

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
