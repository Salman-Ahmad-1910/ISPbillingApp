import type { Complaint } from './types';

/** Statuses that count as a solved complaint. */
export const RESOLVED_COMPLAINT_STATUSES = ['done', 'resolved', 'closed'];

/** True when the complaint has been solved (done / resolved / closed). */
export function isComplaintResolved(status?: string | null): boolean {
  return RESOLVED_COMPLAINT_STATUSES.includes(String(status || '').toLowerCase());
}

/**
 * When the complaint was solved. The server stamps resolvedAt the first time a
 * complaint is marked solved; complaints solved before that existed fall back
 * to their last update time. Empty for complaints that are not solved.
 */
export function getComplaintResolvedDate(
  complaint?: Pick<Complaint, 'status' | 'resolvedAt' | 'updatedAt'> | null
): string {
  if (!complaint || !isComplaintResolved(complaint.status)) return '';
  return complaint.resolvedAt || complaint.updatedAt || '';
}

/** Splits the stored comma-separated assignee list into unique, non-empty IDs. */
export function parseAssigneeIds(value?: string | null): string[] {
  if (!value) return [];

  const ids: string[] = [];
  for (const part of String(value).split(',')) {
    const id = part.trim();
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Every assignee of a complaint, falling back to the legacy single assignee. */
export function getComplaintAssigneeIds(
  complaint?: Pick<Complaint, 'assignedToId' | 'assignedToIds'> | null
): string[] {
  if (!complaint) return [];

  const ids = parseAssigneeIds(complaint.assignedToIds);
  if (ids.length > 0) return ids;
  return complaint.assignedToId ? [complaint.assignedToId] : [];
}

/** Serialises assignee IDs for the API. */
export function joinAssigneeIds(ids: string[]): string {
  return ids.filter(Boolean).join(',');
}
