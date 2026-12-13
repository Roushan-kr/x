/**
 * Local configuration key placeholder.
 * No remote licensing, payment, or account gating is used.
 */
export interface AppConfig {
  APP_KEY: string;
  REQUIRE_KEY: boolean;
}

export const APP_CONFIG: AppConfig = {
  APP_KEY: 'DEV-LOCAL-001',
  REQUIRE_KEY: false,
};

export function isFeatureUnlocked(_config: AppConfig = APP_CONFIG): boolean {
  // Core functionality is always unlocked in local mode.
  return true;
}
