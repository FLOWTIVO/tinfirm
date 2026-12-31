import { computed, inject, Injectable, resource, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  createAgent,
  createSystem,
  createTrigger,
  discardDraft,
  getAgent,
  getTrigger,
  getTriggerChoices,
  listConversationDrafts,
  listDrafts,
  listMyAccounts,
  markDraftApplied,
  replaceAgentDefinition,
  replaceAgentHosts,
  replaceAgentSystems,
  restoreDraft,
  updateAgent,
  updateTrigger,
} from '../../../api/generated/functions';
import type {
  AgentCreateRequest,
  AgentDefinitionRequest,
  AgentHostsRequest,
  AgentSystemsRequest,
  AgentUpdateRequest,
  Draft,
  SystemCreateRequest,
  TriggerChoice,
  TriggerCreateRequest,
  TriggerUpdateRequest,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { InboxCounts } from '../../../core/inbox-counts';
import { Notify } from '../../../core/notify';
import { type ChangeTarget, isChange, targetKey, targetStamp } from './draft-change';
import { applicableDrafts, bodyToSend, draftedAgentOf, draftedBy, madeObjects } from './drafts';

/** Which drafts a place shows: all of the person's, or one conversation's. */
export interface DraftPlace {
  readonly companyId: string;
  readonly conversationId?: string | null;
  /** Changes when the drafts may have: they are read again. */
  readonly revision?: string;
}

/** What the review adds to an Apply. */
export interface ApplyOptions {
  /** The request as the review showed it, when it is not the draft's own: accounts filled, writes that ask. */
  readonly body?: Record<string, unknown>;
  /** "I understand" of a trigger anyone may drive (`acknowledgeOpenEvents`). */
  readonly acknowledge?: boolean;
  /** What a change changes, as the review showed it. */
  readonly shown?: ChangeTarget;
}

/**
 * The drafts of one place and what the person does with them (ADR-0127, ADR-0130, ADR-0132): the
 * drafts page and a conversation with the Setup assistant each provide one, and share the review.
 *
 * **Apply** sends the draft's body to its operation as the person, the same request as the editor's
 * Save, and then records the draft as applied; what it made while the record failed is kept, so that
 * applying again only records it. A change is sent only while its agent or trigger is as the review
 * showed it. **Apply all** applies what makes something new, in order, and stops at the first
 * refusal. **Discard** can be undone. An account is connected on the Accounts page, where the person
 * types any secret; `recordConnected` then records it.
 */
@Injectable()
export class DraftDesk {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly inbox = inject(InboxCounts);

  private readonly place = signal<DraftPlace | null>(null, {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  private readonly list = resource({
    params: () => this.place() ?? undefined,
    loader: ({ params: { companyId, conversationId } }) =>
      conversationId
        ? this.api.invoke(listConversationDrafts, { companyId, conversationId })
        : this.api.invoke(listDrafts, { companyId }),
  });

  /** Whether the drafts were read once: before it, an empty list says nothing. */
  readonly loaded = computed(() => this.list.hasValue());
  readonly error = computed(() => this.list.error());
  readonly drafts = computed<readonly Draft[]>(() =>
    this.list.hasValue() ? (this.list.value()?.items ?? []) : [],
  );
  readonly waiting = computed(() => this.drafts().filter((d) => d.state === 'PROPOSED'));

  /** The draft an action is sent for, a group's key for its Apply all, or null. */
  readonly busy = signal<string | null>(null);
  /** Why the last action on a draft was refused, by draft. */
  readonly errors = signal<Readonly<Record<string, string>>>({});

  private readonly made = madeObjects();

  /** Shows this place's drafts, read again when it or its revision changes. */
  look(place: DraftPlace): void {
    this.place.set(place);
  }

  reload(): void {
    this.list.reload();
  }

  /** Whether the draft's request went through already, here or in an editor, and only its record failed. */
  unrecorded(draft: Draft): boolean {
    // Read again after each action: the kept ids are no signal.
    this.busy();
    return draft.state === 'PROPOSED' && this.made.get(draft.id) !== undefined;
  }

  find(draftId: string): Draft | null {
    return this.drafts().find((d) => d.id === draftId) ?? null;
  }

  /**
   * The request a draft sends now: its body with the agent an earlier draft made, and for a trigger
   * of such an agent, which could name no account yet, the payer's accounts on what the agent uses.
   * Throws the reason when it cannot be sent yet.
   */
  async prepared(draft: Draft): Promise<Record<string, unknown>> {
    const drafts = this.drafts();
    const body = bodyToSend(draft, drafts);
    const accounts = body['accounts'];
    const named = Array.isArray(accounts) && accounts.length > 0;
    if (draft.kind !== 'TRIGGER' || named || !draftedAgentOf(draft, drafts)) return body;
    const choices = await this.api.invoke(getTriggerChoices, {
      companyId: this.companyId(),
      agentId: String(body['agentId']),
      systemId: body['source'] === 'TRACKER' ? String(body['systemId']) : undefined,
    });
    const choice = choices.items.find((c) => c.principalId === body['payerPrincipalId']);
    return choice ? { ...body, accounts: accountsOf(choice) } : body;
  }

  /** Applies one draft; whether it was applied. A refusal is in {@link errors}. */
  async apply(draft: Draft, options: ApplyOptions = {}): Promise<boolean> {
    if (this.busy() !== null) return false;
    this.busy.set(draft.id);
    try {
      await this.applyOne(draft, options);
      return true;
    } catch {
      return false;
    } finally {
      this.settled();
    }
  }

  /** Applies what these drafts make, in order, and stops at the first refusal; returns that draft. */
  async applyAll(key: string, drafts: readonly Draft[]): Promise<Draft | null> {
    if (this.busy() !== null) return null;
    this.busy.set(key);
    const chosen = applicableDrafts(drafts);
    let applied = 0;
    try {
      for (const draft of chosen) {
        try {
          await this.applyOne(draft, {});
        } catch {
          return draft;
        }
        applied++;
      }
      return null;
    } finally {
      if (applied > 0) {
        this.notify.success(
          applied === 1 ? 'Applied 1 draft' : `Applied ${applied} drafts`,
          applied < chosen.length ? `${chosen.length - applied} still wait for you.` : undefined,
        );
      }
      this.settled();
    }
  }

  /** Discards a draft, with Undo in the notice; whether it was discarded. */
  async discard(draft: Draft): Promise<boolean> {
    const done = await this.decide(draft, () =>
      this.api.invoke(discardDraft, { companyId: this.companyId(), draftId: draft.id }),
    );
    if (done) {
      this.notify.success('Discarded', draft.title, {
        label: 'Undo',
        run: () => void this.restore(draft),
      });
    }
    return done;
  }

  /** Proposes a discarded draft again. */
  restore(draft: Draft): Promise<boolean> {
    return this.decide(draft, () =>
      this.api
        .invoke(restoreDraft, { companyId: this.companyId(), draftId: draft.id })
        .catch((error: unknown) => {
          throw new Error(
            problemMessage(error, {
              DRAFT_NOT_OPEN: `${draftedBy(draft)} withdrew it, so only a new draft brings it back.`,
            }),
          );
        }),
    );
  }

  /**
   * The person says they connected the account: recorded when their account there works, and once
   * every draft it needs is applied, as Apply records a draft.
   */
  recordConnected(draft: Draft): Promise<boolean> {
    return this.decide(draft, async () => {
      bodyToSend(draft, this.drafts());
      const companyId = this.companyId();
      const systemId = String(draft.body['systemId'] ?? '');
      const accounts = await this.api.invoke(listMyAccounts, { companyId });
      const mine = accounts.items.find((a) => a.system.id === systemId);
      const account = mine?.account;
      if (!account || account.status !== 'OK') {
        throw new Error(
          `Your account on ${mine?.system.name ?? 'this system'} is not connected yet. Connect it on Accounts first.`,
        );
      }
      return this.api.invoke(markDraftApplied, {
        companyId,
        draftId: draft.id,
        body: { objectId: account.id },
      });
    });
  }

  /** What a change changes, or why the person cannot read it. */
  async readTarget(draft: Pick<Draft, 'kind' | 'targetId'>): Promise<ChangeTarget> {
    const companyId = this.companyId();
    const key = targetKey(draft);
    if (!key) return { error: 'It names nothing to change. Discard it.' };
    const [kind, id] = key.split(':') as [string, string];
    try {
      return kind === 'trigger'
        ? { trigger: await this.api.invoke(getTrigger, { companyId, triggerId: id }) }
        : { agent: await this.api.invoke(getAgent, { companyId, agentId: id }) };
    } catch (error) {
      return {
        error: problemMessage(error, {
          'status:404': `The ${kind} it changes is gone, or you may no longer see it.`,
        }),
      };
    }
  }

  private companyId(): string {
    return this.place()?.companyId ?? '';
  }

  private settled(): void {
    this.busy.set(null);
    this.list.reload();
    this.inbox.refresh();
  }

  /** One request that decides a draft and answers it as it is now. */
  private async decide(draft: Draft, send: () => Promise<Draft>): Promise<boolean> {
    if (this.busy() !== null) return false;
    this.busy.set(draft.id);
    this.setError(draft.id, null);
    try {
      this.replace(await send());
      return true;
    } catch (error) {
      this.setError(draft.id, messageOf(error));
      return false;
    } finally {
      this.settled();
    }
  }

  /** At once, so that the review says so, and a draft that names this one finds what it made. */
  private replace(draft: Draft): void {
    this.list.value.update((list) =>
      list ? { items: list.items.map((d) => (d.id === draft.id ? draft : d)) } : list,
    );
  }

  /** Sends the draft's request as the person, then records what it made; throws after saying why. */
  private async applyOne(draft: Draft, options: ApplyOptions): Promise<void> {
    const companyId = this.companyId();
    this.setError(draft.id, null);
    // Made by an earlier Apply whose record failed: only the record is sent again.
    let objectId = this.made.get(draft.id) ?? '';
    if (!objectId) {
      try {
        objectId = await this.send(draft, options);
      } catch (error) {
        this.setError(draft.id, messageOf(error));
        throw error;
      }
      this.made.set(draft.id, objectId);
    }
    try {
      const marked = await this.api.invoke(markDraftApplied, {
        companyId,
        draftId: draft.id,
        body: { objectId },
      });
      this.made.delete(draft.id);
      this.replace(marked);
    } catch (error) {
      // What it made or changed stands: only the draft's record failed. Saying so keeps the person from applying twice.
      this.setError(
        draft.id,
        `It was ${isChange(draft) ? 'changed' : 'made'}, but the draft could not be marked applied: ${problemMessage(error)}`,
      );
      throw error;
    }
  }

  /** The draft's request as the person; returns the id of what it made or changed. */
  private async send(draft: Draft, options: ApplyOptions): Promise<string> {
    const companyId = this.companyId();
    // Checked again even for a body the review prepared: a draft it needs may be discarded meanwhile.
    bodyToSend(draft, this.drafts());
    const body = { ...(options.body ?? (await this.prepared(draft))) };
    if (options.acknowledge) body['acknowledgeOpenEvents'] = true;
    switch (draft.kind) {
      case 'AGENT':
        return (
          await this.api.invoke(createAgent, {
            companyId,
            body: body as unknown as AgentCreateRequest,
          })
        ).id;
      case 'TRIGGER':
        return (
          await this.api.invoke(createTrigger, {
            companyId,
            body: body as unknown as TriggerCreateRequest,
          })
        ).id;
      case 'PERSONAL_SERVER':
        return (
          await this.api.invoke(createSystem, {
            companyId,
            body: body as unknown as SystemCreateRequest,
          })
        ).id;
      case 'CONNECT_ACCOUNT':
        throw new Error('Connect the account on Accounts.');
      default:
        return this.sendChange(draft, body, options.shown);
    }
  }

  /**
   * Sends a change as the person, only while what it changes is as the review showed it: read again
   * first, and refused when it moved, so that the person applies the change they read.
   */
  private async sendChange(
    draft: Draft,
    body: Record<string, unknown>,
    shown: ChangeTarget | undefined,
  ): Promise<string> {
    const companyId = this.companyId();
    const targetId = draft.targetId;
    const now = await this.readTarget(draft);
    if ('error' in now) throw new Error(now.error);
    if (!targetId || targetStamp(now) !== targetStamp(shown)) {
      throw new Error(
        'It changed while you read this, which now shows it as it is. Read the change again, then apply it.',
      );
    }
    switch (draft.kind) {
      case 'AGENT_CHANGE':
        await this.api.invoke(updateAgent, {
          companyId,
          agentId: targetId,
          body: body as AgentUpdateRequest,
        });
        break;
      case 'AGENT_SYSTEMS':
        await this.api.invoke(replaceAgentSystems, {
          companyId,
          agentId: targetId,
          body: body as unknown as AgentSystemsRequest,
        });
        break;
      case 'AGENT_HOSTS':
        await this.api.invoke(replaceAgentHosts, {
          companyId,
          agentId: targetId,
          body: body as unknown as AgentHostsRequest,
        });
        break;
      case 'AGENT_DEFINITION':
        await this.api.invoke(replaceAgentDefinition, {
          companyId,
          agentId: targetId,
          body: body as AgentDefinitionRequest,
        });
        break;
      case 'TRIGGER_CHANGE':
        await this.api.invoke(updateTrigger, {
          companyId,
          triggerId: targetId,
          body: body as TriggerUpdateRequest,
        });
        break;
    }
    return targetId;
  }

  private setError(id: string, message: string | null): void {
    this.errors.update((all) => {
      const next = { ...all };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });
  }
}

/** The account table a choice fills: every system it holds an account on, as the trigger editor's. */
export function accountsOf(choice: TriggerChoice): Record<string, unknown>[] {
  return choice.systems
    .filter((s) => s.status !== 'NONE' && !!s.accountId)
    .map((s) => ({
      systemId: s.systemId,
      accountId: s.accountId,
      holderPrincipalId: choice.principalId,
    }));
}

/** The message of an error raised here, else the refused request's. */
function messageOf(error: unknown): string {
  return error instanceof Error && !('status' in error) ? error.message : problemMessage(error);
}
