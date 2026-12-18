/**
 * The words of a Setup assistant draft's body on its card (ADR-0127): an id by the name the person
 * may see, a list by its items' names, a schedule by its cron and zone.
 */

/** The names of what a body names by id (systems, repositories, groups), as the person may see them. */
export type DraftNames = ReadonlyMap<string, string>;

export const NO_NAMES: DraftNames = new Map();

/** An id by its name when the person may see it, else the id itself. */
function named(id: unknown, names: DraftNames): string {
  const text = String(id);
  return names.get(text) ?? text;
}

/** One item of a list in a body: a name, a host, or the system or repository it names, with a repository's access. */
function itemText(item: unknown, names: DraftNames): string {
  if (typeof item !== 'object' || item === null) return named(item, names);
  const record = item as Record<string, unknown>;
  if (record['name'] !== undefined) return String(record['name']);
  if (record['host'] !== undefined) return String(record['host']);
  if (record['repositoryId'] !== undefined) {
    const access =
      typeof record['access'] === 'string' ? ` (${record['access'].toLowerCase()})` : '';
    return named(record['repositoryId'], names) + access;
  }
  if (record['systemId'] !== undefined) return named(record['systemId'], names);
  return JSON.stringify(item);
}

/** A short, readable value of a body's field: a list's names, an object's text, an id by its name. */
export function fieldText(value: unknown, names: DraftNames = NO_NAMES): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return named(value, names);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    return value.map((item) => itemText(item, names)).join(', ');
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record['cron'] === 'string') {
      return `${record['cron']}${record['zone'] ? ` (${String(record['zone'])})` : ''}`;
    }
    return JSON.stringify(value);
  }
  return String(value);
}
