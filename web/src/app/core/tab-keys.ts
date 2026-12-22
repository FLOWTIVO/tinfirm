/**
 * The id that an arrow key, Home or End moves to in a list of tabs, round from the last to the
 * first; null for any other key. A row of tabs leaves the up and down arrows to the page
 * (`vertical` false).
 */
export function tabKeyTarget<T extends string>(
  key: string,
  ids: readonly T[],
  current: T,
  vertical = true,
): T | null {
  const i = Math.max(0, ids.indexOf(current));
  const next = ids[(i + 1) % ids.length];
  const previous = ids[(i - 1 + ids.length) % ids.length];
  switch (key) {
    case 'ArrowRight':
      return next;
    case 'ArrowLeft':
      return previous;
    case 'ArrowDown':
      return vertical ? next : null;
    case 'ArrowUp':
      return vertical ? previous : null;
    case 'Home':
      return ids[0];
    case 'End':
      return ids[ids.length - 1];
    default:
      return null;
  }
}
