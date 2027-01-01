/** What answers a path: a pattern, or the path itself, where `*` stands for one part of it. */
export type Answer = readonly [RegExp | string, (path: string) => unknown];

/** Whether an answer's path is the one asked for. */
export function answersPath(asked: RegExp | string, pathname: string): boolean {
  if (typeof asked !== 'string') return asked.test(pathname);
  const parts = pathname.split('/');
  const wanted = asked.split('/');
  return (
    wanted.length === parts.length && wanted.every((part, i) => part === '*' || part === parts[i])
  );
}
