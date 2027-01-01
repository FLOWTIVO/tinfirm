import { plural } from '../../../shared/words';
import { type AgentChangeItem, type EditorSection, wordsText } from './agent-changes';
import { type AgentDraft, CODE_HOST_KINDS } from './agent-draft';
import { type EditorErrors, FIELD_ORDER, FIELD_SECTIONS } from './agent-editor-errors';
import { runtimesChoiceText } from './agent-labels';
import type { IndexItem } from '../../../shared/place/section-index';

/** The sections of the agent's editor in order: each a part of the agent, one on the screen at a time. */
export const SECTIONS: readonly {
  readonly id: EditorSection;
  readonly name: string;
  readonly icon: string;
  /** Under its heading on a computer: what is not obvious about it. */
  readonly lede: string;
}[] = [
  { id: 'who', name: 'Name and description', icon: 'lucideIdCard', lede: '' },
  {
    id: 'instructions',
    name: 'Instructions',
    icon: 'lucideScrollText',
    lede: 'The first part of every prompt.',
  },
  {
    id: 'skills',
    name: 'Skills',
    icon: 'lucideLibraryBig',
    lede: 'It reads one when a task fits. A new version reaches it only when you pick it.',
  },
  {
    id: 'reach',
    name: 'What it may use',
    icon: 'lucidePlug',
    lede: 'Allowed calls a tool without asking. Asks first waits for the person, or for a trigger’s team.',
  },
  { id: 'sharing', name: 'Whom you share it with', icon: 'lucideUsers', lede: '' },
  { id: 'runs', name: 'How it runs', icon: 'lucideServer', lede: '' },
];

/** What the index needs besides the draft. */
export interface IndexFacts {
  readonly isNew: boolean;
  /** The handle it gets, typed or made from the name. */
  readonly handle: string;
  /** Whom it is shared with, by name; some may not be known yet. */
  readonly sharedNames: readonly string[];
  readonly changes: readonly AgentChangeItem[];
  readonly errors: EditorErrors;
  /** The deployment's time limit of a turn, in minutes. */
  readonly defaultTimeLimit: number | null;
}

/** The editor's index: how each section stands in a few words, and which ones changed. */
export function editorIndex(draft: AgentDraft, facts: IndexFacts): IndexItem[] {
  const wrong = new Set(
    FIELD_ORDER.filter((field) => facts.errors[field]).map((field) => FIELD_SECTIONS[field]),
  );
  const changed = new Set(facts.changes.map((change) => change.section));
  return SECTIONS.map(({ id, name, icon }): IndexItem => ({
    id,
    name,
    icon,
    value: valueOf(id, draft, facts),
    state: wrong.has(id)
      ? { text: 'Has a problem', tone: 'fail' }
      : changed.has(id)
        ? { text: 'Changed', tone: 'agent' }
        : missing(id, draft, facts),
  }));
}

/** What a new agent still waits for from the person. */
function missing(section: EditorSection, draft: AgentDraft, facts: IndexFacts): IndexItem['state'] {
  if (!facts.isNew) return undefined;
  if (section === 'who' && !draft.name.trim()) return { text: 'Needs a name', tone: 'human' };
  const codeHost = draft.systems.some((s) => CODE_HOST_KINDS.has(s.kind));
  return section === 'reach' && codeHost && draft.repositories.length === 0
    ? { text: 'No repository yet', tone: 'human' }
    : undefined;
}

function valueOf(section: EditorSection, draft: AgentDraft, facts: IndexFacts): string {
  switch (section) {
    case 'who':
      return facts.handle ? `@${facts.handle}` : '';
    case 'instructions':
      return wordsText(draft.instructions);
    case 'skills':
      return skillsText(draft);
    case 'reach':
      return reachText(draft);
    case 'sharing': {
      const picked = draft.shareGroupIds.length + draft.sharePrincipalIds.length;
      if (picked === 0) return facts.isNew ? 'Private to you' : 'Nobody but its owner';
      return facts.sharedNames.length === picked
        ? facts.sharedNames.join(', ')
        : plural(picked, 'group or person', 'groups and people');
    }
    case 'runs': {
      const minutes = draft.turnTimeLimitMinutes.trim() || facts.defaultTimeLimit;
      return [
        runtimesChoiceText([...draft.runtimes]),
        ...(minutes ? [`${minutes} minutes`] : []),
        ...(draft.memoryAllowed ? ['memory'] : []),
        ...(draft.notificationsAllowed ? ['notifications'] : []),
      ].join(', ');
    }
  }
}

function skillsText(draft: AgentDraft): string {
  const updates = draft.skills.filter((k) => !k.deleted && k.version < k.latestVersion).length;
  if (draft.skills.length === 0) return 'None';
  if (updates === 0) return plural(draft.skills.length, 'skill');
  return `${draft.skills.length}, ${updates === 1 ? 'one has an update' : `${updates} have an update`}`;
}

function reachText(draft: AgentDraft): string {
  const hosts = draft.hosts.length;
  const parts = [
    ...draft.systems.map((s) => s.name),
    ...(hosts > 0 ? [hosts === 1 ? 'one host' : `${hosts} hosts`] : []),
  ];
  return parts.length > 0 ? parts.join(', ') : 'Only its workspace';
}
