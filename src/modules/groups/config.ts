import type { GroupConfig, ProcessingRuleSet, UserSettings } from '../../shared/types';

export interface EffectiveGroupSettings {
  enabled: boolean;
  maxPostsPerRun: number | null;
  sendCompletionMessage: boolean;
  completionTemplate: string;
  rules: ProcessingRuleSet;
}

export function createDefaultGroupConfig(groupId: string): GroupConfig {
  return {
    groupId,
    enabled: true,
    maxPostsPerRun: null,
    sendCompletionMessage: null,
    completionTemplate: null,
    rules: null,
  };
}

export function validateGroupConfig(config: GroupConfig): { valid: boolean; error?: string; normalized: GroupConfig } {
  if (!config.groupId.trim()) {
    return { valid: false, error: 'Group ID is required.', normalized: config };
  }

  let maxPostsPerRun: number | null = config.maxPostsPerRun;
  if (maxPostsPerRun !== null) {
    if (!Number.isFinite(maxPostsPerRun) || maxPostsPerRun < 1 || maxPostsPerRun > 1000) {
      return {
        valid: false,
        error: 'Max posts per run must be between 1 and 1000 (or blank for unlimited).',
        normalized: config,
      };
    }
    maxPostsPerRun = Math.round(maxPostsPerRun);
  }

  let completionTemplate = config.completionTemplate;
  if (completionTemplate !== null) {
    completionTemplate = completionTemplate.trim().slice(0, 500);
    if (!completionTemplate) completionTemplate = null;
  }

  return {
    valid: true,
    normalized: {
      ...config,
      maxPostsPerRun,
      completionTemplate,
    },
  };
}

/**
 * Resolves effective settings for a group by inheriting global defaults
 * and applying only explicitly configured per-group overrides.
 */
export function resolveGroupSettings(
  globalSettings: UserSettings,
  groupConfig?: GroupConfig | null,
): EffectiveGroupSettings {
  return {
    enabled: groupConfig?.enabled ?? true,
    maxPostsPerRun: groupConfig?.maxPostsPerRun ?? null,
    sendCompletionMessage:
      groupConfig?.sendCompletionMessage ?? globalSettings.sendCompletionMessage,
    completionTemplate:
      groupConfig?.completionTemplate ?? globalSettings.completionTemplate,
    rules: {
      ...globalSettings.globalRules,
      ...(groupConfig?.rules ?? {}),
    },
  };
}
