import { computed, inject, Injectable, linkedSignal, resource, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  getMyChatPreference,
  listAgents,
  setMyChatPreference,
} from '../../../api/generated/functions';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';

/** The select's value for "no default": the bot then shows a picker. */
export const ASK_EACH_TIME = '';

/**
 * The agent a member's direct messages go to without a handle (package 5, §5.6; `GET`, `PUT
 * /me/chat`): one of the agents they use, or none, and the bot asks each time with a picker. A
 * leading `@handle` always names the agent instead. It is read once a chat is linked (`watch`), as
 * the bot answers nobody before. The accounts page provides it.
 */
@Injectable()
export class MyChatPreference {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  /** Whether a chat is linked, so that it matters. */
  readonly watched = signal(false);
  private readonly companyId = computed(() =>
    this.watched() ? (this.current.id() ?? undefined) : undefined,
  );

  private readonly preference = resource({
    params: () => this.companyId(),
    loader: ({ params: companyId }) => this.api.invoke(getMyChatPreference, { companyId }),
  });
  private readonly agentsRes = resource({
    params: () => this.companyId(),
    loader: ({ params: companyId }) =>
      this.api.invoke(listAgents, { companyId, usable: true, limit: 200 }),
  });
  readonly agents = computed(() => (this.agentsRes.hasValue() ? this.agentsRes.value().items : []));
  readonly ready = computed(() => this.preference.hasValue() && this.agentsRes.hasValue());

  /** The saved default, kept only while the reader still uses that agent (else none counts). */
  readonly selected = linkedSignal(() => {
    const id = this.preference.hasValue() ? this.preference.value().defaultAgentId : null;
    return id && this.agents().some((agent) => agent.id === id) ? id : ASK_EACH_TIME;
  });
  readonly saving = signal(false);

  /** "Messages go to Business analyst", or that the bot asks; empty until it is read. */
  readonly note = computed(() => {
    if (!this.ready()) return '';
    const agent = this.agents().find((a) => a.id === this.selected());
    return agent ? `Messages go to ${agent.name}` : 'The bot asks which agent each time';
  });

  async choose(value: string | null | undefined): Promise<void> {
    const companyId = this.companyId();
    const before = this.selected();
    const next = value ?? ASK_EACH_TIME;
    if (!companyId || next === before || this.saving()) return;
    this.selected.set(next);
    this.saving.set(true);
    try {
      await this.api.invoke(setMyChatPreference, {
        companyId,
        body: { defaultAgentId: next || null },
      });
      const agent = this.agents().find((a) => a.id === next);
      this.notify.success(
        agent ? `Your direct messages go to ${agent.name}` : 'The bot asks which agent each time',
      );
    } catch (error) {
      this.selected.set(before);
      this.notify.error('Couldn’t change it', error);
    } finally {
      this.saving.set(false);
    }
  }
}
