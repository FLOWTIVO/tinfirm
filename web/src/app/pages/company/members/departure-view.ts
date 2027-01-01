import type { Departure, DeparturePreview } from '../../../api/generated/models';
import type { Point } from '../../../shared/place/points';
import { plural } from '../../../shared/words';

/** The words of a member who leaves (the package 6 contract, §5.5). Pure functions, tested as tables. */

/** How many things keep the checklist open: triggers, groups without a member, credentials. */
export function openItems(d: Departure): number {
  return d.triggers.length + d.emptyGroups.length + d.connectedCredentials.length;
}

/** "3 things need someone", or "Nothing needs anyone". */
export function needsPhrase(count: number): string {
  return count ? `${plural(count, 'thing needs', 'things need')} someone` : 'Nothing needs anyone';
}

const verb = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** What removing a member does, one line each; nothing where there is nothing of that kind. */
export function removalPoints(p: DeparturePreview): Point[] {
  const points: Point[] = [];
  const triggers = p.triggersPausing;
  if (triggers) {
    points.push({
      icon: 'lucideZap',
      text: `${plural(triggers, 'trigger')} ${verb(triggers, 'pauses', 'pause')} until someone takes ${verb(triggers, 'it', 'them')} over`,
    });
  }
  const agents = p.agentsPassing;
  if (agents) {
    points.push({
      icon: 'lucideBot',
      text: `${plural(agents, 'agent')} ${verb(agents, 'passes', 'pass')} to the admins`,
    });
  }
  const gone = [
    p.accountsRemoved &&
      `${plural(p.accountsRemoved, 'account')} of theirs ${verb(p.accountsRemoved, 'is', 'are')} removed`,
    p.groupsLeft && `they leave ${plural(p.groupsLeft, 'group')}`,
  ].filter((part): part is string => !!part);
  if (gone.length) {
    const text = gone.join(', and ');
    points.push({ icon: 'lucideKeyRound', text: text.charAt(0).toUpperCase() + text.slice(1) });
  }
  if (p.runnerHostsRemoved) {
    points.push({
      icon: 'lucideServer',
      text: `${plural(p.runnerHostsRemoved, 'runner host')} of theirs ${verb(p.runnerHostsRemoved, 'is', 'are')} removed`,
    });
  }
  const ending = p.conversationsEnding;
  if (ending) {
    points.push({
      icon: 'lucideMessagesSquare',
      text: `${plural(ending, 'open conversation')} of theirs ${verb(ending, 'ends', 'end')}. ${verb(ending, 'It stays', 'They stay')} until retention removes ${verb(ending, 'it', 'them')}`,
    });
  }
  return points;
}
