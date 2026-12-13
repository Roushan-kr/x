import type { GroupConversation } from '../../shared/types';

export function mergeScannedGroups(
  existing: Record<string, GroupConversation>,
  scanned: GroupConversation[],
  now = Date.now(),
): Record<string, GroupConversation> {
  const next: Record<string, GroupConversation> = {};

  for (const [id, group] of Object.entries(existing)) {
    next[id] = { ...group, unavailable: true };
  }

  for (const group of scanned) {
    if (!group.id || !group.url) continue;
    const prev = next[group.id];
    next[group.id] = {
      ...prev,
      ...group,
      name: group.name || prev?.name || `Group ${group.id.slice(-4)}`,
      unavailable: false,
      lastScannedAt: now,
    };
  }

  return next;
}

export function filterValidSelectedGroupIds(
  selectedIds: string[],
  groups: Record<string, GroupConversation>,
): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const id of selectedIds) {
    if (!seen.has(id) && groups[id] && !groups[id].unavailable) {
      seen.add(id);
      valid.push(id);
    }
  }
  return valid;
}
