import type { Draft, DraftKind } from '../../../api/generated/models';
import { isChange } from './draft-change';

/**
 * The rules of drafts that every place showing them shares (ADR-0127, ADR-0130, ADR-0132,
 * ADR-0139): what a kind makes, which drafts belong together, in which order they apply, what one sends, and what an
 * Apply made whose record failed.
 */

/** What each kind of draft makes, as its row and its review name it. */
export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  AGENT: 'New agent',
  TRIGGER: 'New trigger',
  PERSONAL_SERVER: 'Your own MCP server',
  CONNECT_ACCOUNT: 'Connect your account',
  AGENT_CHANGE: 'Changes an agent',
  AGENT_SYSTEMS: 'Changes the tools of an agent',
  AGENT_HOSTS: 'Changes the network hosts of an agent',
  AGENT_DEFINITION: 'Changes an agent, from a file',
  TRIGGER_CHANGE: 'Changes a trigger',
};

/** The icon of each kind, as the menu draws its place. */
export const DRAFT_KIND_ICONS: Record<DraftKind, string> = {
  AGENT: 'lucideBot',
  TRIGGER: 'lucideZap',
  PERSONAL_SERVER: 'lucidePlug',
  CONNECT_ACCOUNT: 'lucideUserRoundKey',
  AGENT_CHANGE: 'lucideBot',
  AGENT_SYSTEMS: 'lucideBot',
  AGENT_HOSTS: 'lucideBot',
  AGENT_DEFINITION: 'lucideBot',
  TRIGGER_CHANGE: 'lucideZap',
};

/** Who proposed it, as the person knows them: an AI client's name, the Setup assistant, a file. */
export function draftedBy(draft: Pick<Draft, 'source' | 'clientName'>): string {
  switch (draft.source) {
    case 'CLIENT':
      return draft.clientName ?? 'An AI client';
    case 'IMPORT':
      return 'Your import';
    default:
      return 'Setup assistant';
  }
}

// --- What belongs together -----------------------------------------------------------------------

/** The drafts of one AI client, of one conversation with the Setup assistant, or of the imports. */
export interface DraftGroup {
  readonly key: string;
  readonly source: Draft['source'];
  /** The AI client's name, "Setup assistant" or "Your imports". */
  readonly name: string;
  /** The assistant's conversation; null for the others. */
  readonly conversation: { readonly id: string; readonly title: string } | null;
  /** The ones that wait for the person, oldest first: a draft comes after what it needs. */
  readonly waiting: readonly Draft[];
  /** The applied and discarded ones, the latest decided first. */
  readonly done: readonly Draft[];
}

/** The key of a draft's group: its AI client, its conversation, or the person's imports. */
export function groupKey(draft: Draft): string {
  if (draft.source === 'IMPORT') return 'import';
  return draft.source === 'CLIENT'
    ? `client:${draft.clientName ?? ''}`
    : `conversation:${draft.conversationId ?? ''}`;
}

/** When a draft was decided, or made while it waits. */
const at = (d: Draft) => d.decidedAt ?? d.createdAt;

/**
 * The drafts by who proposed them: the groups with something waiting first, longest waiting first
 * as the inbox lists them, then the ones that are all decided, the latest first.
 */
export function draftGroups(drafts: readonly Draft[]): DraftGroup[] {
  const byKey = new Map<string, Draft[]>();
  for (const draft of drafts) {
    const key = groupKey(draft);
    byKey.set(key, [...(byKey.get(key) ?? []), draft]);
  }
  const groups = [...byKey].map(([key, all]): DraftGroup => {
    const first = all[0];
    return {
      key,
      source: first.source,
      name: first.source === 'IMPORT' ? 'Your imports' : draftedBy(first),
      conversation: first.conversationId
        ? { id: first.conversationId, title: first.conversationTitle ?? 'Its conversation' }
        : null,
      waiting: all
        .filter((d) => d.state === 'PROPOSED')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      done: all.filter((d) => d.state !== 'PROPOSED').sort((a, b) => at(b).localeCompare(at(a))),
    };
  });
  return groups.sort((a, b) => {
    if (a.waiting.length > 0 && b.waiting.length > 0) {
      return a.waiting[0].createdAt.localeCompare(b.waiting[0].createdAt);
    }
    if (a.waiting.length !== b.waiting.length) return a.waiting.length > 0 ? -1 : 1;
    return at(b.done[0]).localeCompare(at(a.done[0]));
  });
}

/** Every decided draft, the latest decided first. */
export function decidedDrafts(drafts: readonly Draft[]): Draft[] {
  return drafts.filter((d) => d.state !== 'PROPOSED').sort((a, b) => at(b).localeCompare(at(a)));
}

/**
 * The draft to review after one: the next that waits in its group, else the group's first, else the
 * first of another group; null when nothing else waits.
 */
export function nextToReview(draft: Draft, drafts: readonly Draft[]): Draft | null {
  const groups = draftGroups(drafts);
  const own = (groups.find((g) => g.key === groupKey(draft))?.waiting ?? []).filter(
    (d) => d.id !== draft.id,
  );
  const later = own.find((d) => d.createdAt.localeCompare(draft.createdAt) > 0);
  if (later ?? own[0]) return later ?? own[0];
  return groups.flatMap((g) => g.waiting).find((d) => d.id !== draft.id) ?? null;
}

// --- What a draft needs first --------------------------------------------------------------------

const DRAFT_PREFIX = 'draft:';

/** Whether an `agentId` names another draft's agent, not made yet. */
export const isDrafted = (agentId: string) => agentId.startsWith(DRAFT_PREFIX);

/** The titles of the drafts a draft needs that were discarded or are gone (by id when gone). */
export function lostDependencies(draft: Draft, drafts: readonly Draft[]): string[] {
  return draft.dependsOn
    .map((id) => ({ id, found: drafts.find((d) => d.id === id) }))
    .filter(({ found }) => !found || found.state === 'DISCARDED')
    .map(({ id, found }) => found?.title ?? id);
}

/** The drafts it waits for: needed first, and not applied yet. */
export function waitsFor(draft: Draft, drafts: readonly Draft[]): Draft[] {
  return draft.dependsOn
    .map((id) => drafts.find((d) => d.id === id))
    .filter((d): d is Draft => d?.state === 'PROPOSED');
}

/**
 * The body a draft sends, with a trigger's `draft:<id>` agent replaced by the agent that applying
 * that draft made, at its first version; throws the reason when that draft is not applied yet.
 */
export function bodyToSend(draft: Draft, drafts: readonly Draft[]): Record<string, unknown> {
  // Every draft it needs is applied first, an account to connect included, which Apply all leaves to the person.
  const lost = lostDependencies(draft, drafts);
  if (lost.length > 0) {
    throw new Error(
      `It needs “${lost.join('” and “')}”, which was discarded, so it cannot be applied.`,
    );
  }
  for (const id of draft.dependsOn) {
    const needed = drafts.find((d) => d.id === id);
    if (needed && needed.state !== 'APPLIED') throw new Error(`Apply “${needed.title}” first.`);
  }
  const body: Record<string, unknown> = { ...draft.body };
  const agentId = body['agentId'];
  if (draft.kind === 'TRIGGER' && typeof agentId === 'string' && isDrafted(agentId)) {
    const id = agentId.slice(DRAFT_PREFIX.length);
    const agentDraft = drafts.find((d) => d.id === id);
    if (!agentDraft || agentDraft.state !== 'APPLIED' || !agentDraft.objectId) {
      throw new Error(`Apply “${agentDraft?.title ?? 'the agent'}” first.`);
    }
    body['agentId'] = agentDraft.objectId;
    // The agent it made is at version 1, whatever the draft says.
    body['agentVersion'] = 1;
  }
  return body;
}

/** The draft of the agent a trigger's draft names, while that agent is a draft itself; else null. */
export function draftedAgentOf(draft: Draft, drafts: readonly Draft[]): Draft | null {
  const agentId = draft.body['agentId'];
  if (typeof agentId !== 'string' || !isDrafted(agentId)) return null;
  return drafts.find((d) => d.id === agentId.slice(DRAFT_PREFIX.length)) ?? null;
}

/**
 * The proposed drafts that Apply all applies, in the list's order (oldest first, so that a draft
 * comes after what it needs): each one that makes something but an account to connect, whose every
 * prerequisite is applied already or is one of these before it. A change of an agent or a trigger
 * that is there already is never one: each is read and applied on its own (ADR-0130).
 */
export function applicableDrafts(drafts: readonly Draft[]): Draft[] {
  const chosen = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const d of drafts) {
      if (
        chosen.has(d.id) ||
        d.state !== 'PROPOSED' ||
        d.kind === 'CONNECT_ACCOUNT' ||
        isChange(d)
      ) {
        continue;
      }
      const ready = d.dependsOn.every((id) => {
        const needed = drafts.find((n) => n.id === id);
        return !!needed && (needed.state === 'APPLIED' || chosen.has(id));
      });
      if (ready) {
        chosen.add(d.id);
        grew = true;
      }
    }
  }
  return drafts.filter((d) => chosen.has(d.id));
}

// --- Where it leads ------------------------------------------------------------------------------

/**
 * Where an applied draft's object is: its agent's or trigger's page, the person's accounts; for a
 * change, the agent or trigger it changes, applied or not.
 */
export function draftLink(companyId: string, draft: Draft): readonly string[] | null {
  if (isChange(draft)) {
    if (!draft.targetId) return null;
    const section = draft.kind === 'TRIGGER_CHANGE' ? 'triggers' : 'agents';
    return ['/c', companyId, section, draft.targetId];
  }
  if (draft.state !== 'APPLIED' || !draft.objectId) return null;
  switch (draft.kind) {
    case 'AGENT':
      return ['/c', companyId, 'agents', draft.objectId];
    case 'TRIGGER':
      return ['/c', companyId, 'triggers', draft.objectId];
    default:
      return ['/c', companyId, 'accounts'];
  }
}

/** The words of {@link draftLink}. */
export function draftLinkText(draft: Draft): string {
  switch (draft.kind) {
    case 'TRIGGER':
    case 'TRIGGER_CHANGE':
      return 'Open the trigger';
    case 'PERSONAL_SERVER':
    case 'CONNECT_ACCOUNT':
      return 'Open Accounts';
    default:
      return 'Open the agent';
  }
}

/**
 * The real editor, filled from the draft, where the person adjusts it before anything is saved
 * (`?draftId=`); null for a kind without one.
 */
export function draftEditor(companyId: string, draft: Draft): readonly string[] | null {
  switch (draft.kind) {
    case 'AGENT':
      return ['/c', companyId, 'agents', 'new'];
    case 'TRIGGER':
      return ['/c', companyId, 'triggers', 'new'];
    case 'AGENT_CHANGE':
    case 'AGENT_SYSTEMS':
    case 'AGENT_HOSTS':
    case 'AGENT_DEFINITION':
      return draft.targetId ? ['/c', companyId, 'agents', draft.targetId, 'edit'] : null;
    case 'TRIGGER_CHANGE':
      return draft.targetId ? ['/c', companyId, 'triggers', draft.targetId, 'edit'] : null;
    default:
      return null;
  }
}

// --- What an Apply made --------------------------------------------------------------------------

/**
 * What an Apply made before its record failed, by draft: kept for the page's whole life, wherever
 * the draft shows, and in the browser's storage too so that a reload or another tab only records
 * it. A refused storage keeps the page's.
 */
const MADE_KEY = 'tinfirm.setupDraftMade.';
const madeInPage = new Map<string, string>();

export function madeObjects() {
  const page = madeInPage;
  const stored = <T>(use: (storage: Storage) => T): T | undefined => {
    try {
      const storage = globalThis.localStorage;
      return storage ? use(storage) : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    get: (draftId: string): string | undefined =>
      page.get(draftId) ?? stored((s) => s.getItem(MADE_KEY + draftId)) ?? undefined,
    set: (draftId: string, objectId: string): void => {
      page.set(draftId, objectId);
      stored((s) => s.setItem(MADE_KEY + draftId, objectId));
    },
    delete: (draftId: string): void => {
      page.delete(draftId);
      stored((s) => s.removeItem(MADE_KEY + draftId));
    },
  };
}
