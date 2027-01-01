import { computed, inject, linkedSignal, resource, type Signal, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  getMyAgentMemory,
  getMyAgentSettings,
  putMyAgentSettings,
  resetMyAgentSettings,
} from '../../../api/generated/functions';
import type { Agent, AgentSettings } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import type { SettingsPart } from '../../../shared/agent-settings-form';
import {
  type SettingsDraft,
  settingsDraftOf,
  type SettingsErrorAt,
  type SettingsErrors,
  settingsFailure,
  type SettingsField,
  settingsRequest,
} from '../../../shared/agent-settings-model';
import { changedParts } from './my-settings-view';

/** The agent and the company whose settings are open; none while another part of the page is. */
export interface MySettingsOf {
  readonly companyId: string;
  readonly agentId: string;
}

/** The part of the settings a refused save names a field of. */
const PART_OF: Record<SettingsField, SettingsPart> = {
  runtime: 'payer',
  payer: 'payer',
  model: 'model',
  instructions: 'instructions',
  repositories: 'start',
  systems: 'systems',
  ownServers: 'servers',
  skills: 'skills',
};

/**
 * The reader's settings of one agent (plan §4.4) while its page shows them: as saved, as the reader
 * changes them, and how a save went. The server takes them as a whole (`putMyAgentSettings`), so a
 * part saved sends the others with it. Made in an injection context.
 */
export class MySettings {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  private readonly res = resource({
    params: () => this.at(),
    loader: ({ params }) => this.api.invoke(getMyAgentSettings, params),
  });
  private readonly memoryRes = resource({
    params: () => this.at(),
    loader: ({ params }) => this.api.invoke(getMyAgentMemory, params),
  });

  readonly saved = computed<AgentSettings | null>(() =>
    this.res.hasValue() ? (this.res.value() ?? null) : null,
  );
  readonly savedDraft = computed<SettingsDraft | null>(() => {
    const saved = this.saved();
    return saved ? settingsDraftOf(saved) : null;
  });
  /** As the reader has changed them; what was saved last, until they change it. */
  readonly draft = linkedSignal<SettingsDraft | null>(() => this.savedDraft());
  /** The parts that hold a change not saved yet. */
  readonly changed = computed<ReadonlySet<SettingsPart>>(() => {
    const saved = this.savedDraft();
    const draft = this.draft();
    return new Set(saved && draft ? changedParts(saved, draft) : []);
  });
  readonly loading = computed(() => this.res.isLoading() && !this.saved());
  readonly loadError = computed(() => (this.saved() ? undefined : this.res.error()));
  /** How many notes the agent keeps of the reader; null while unknown. */
  readonly notes = linkedSignal<number | null>(() =>
    this.memoryRes.hasValue() ? (this.memoryRes.value()?.notes.length ?? null) : null,
  );

  readonly busy = signal(false);
  readonly errors = signal<SettingsErrors>({});
  readonly errorAt = signal<SettingsErrorAt | null>(null);
  /** Why a save failed, when no field of the part that shows says it. */
  readonly formError = signal<string | null>(null);
  /** Moves with each save: what depends on the settings is read again. */
  readonly revision = signal(0);

  constructor(
    private readonly at: Signal<MySettingsOf | undefined>,
    private readonly agent: Signal<Agent | undefined>,
  ) {}

  retry(): void {
    this.res.reload();
  }

  discard(): void {
    this.draft.set(this.savedDraft());
    this.clearErrors();
  }

  /** Saves what the reader changed; `part` is the one that shows. */
  async save(part: SettingsPart): Promise<boolean> {
    const draft = this.draft();
    if (!draft || this.changed().size === 0) return false;
    return this.put(draft, part, () => {
      this.notify.success('Settings saved', 'Your conversations take them at their next turn.');
    });
  }

  /** Saves one switch at once, and leaves what else the reader changed as it is. */
  async switch(part: 'memory' | 'retries', on: boolean): Promise<void> {
    const saved = this.savedDraft();
    if (!saved) return;
    const patch = part === 'memory' ? { memory: on } : { autoRetry: on };
    const kept = this.changed().size > 0 ? this.draft() : null;
    await this.put({ ...saved, ...patch }, part, () => {
      if (kept) this.draft.set({ ...kept, ...patch });
      const what = part === 'memory' ? 'Memory' : 'Automatic retries';
      this.notify.success(`${what} ${on ? 'on' : 'off'}`);
    });
  }

  /** Back to what the agent's owner set (`resetMyAgentSettings`). */
  async reset(): Promise<boolean> {
    return this.run(
      (at) => this.api.invoke(resetMyAgentSettings, at),
      () => this.notify.success('Back to the defaults', 'The version you accepted stays.'),
      (error) => this.formError.set(problemMessage(error)),
    );
  }

  private put(draft: SettingsDraft, part: SettingsPart, done: () => void): Promise<boolean> {
    return this.run(
      (at) => this.api.invoke(putMyAgentSettings, { ...at, body: settingsRequest(draft) }),
      done,
      (error) => this.refused(error, part),
    );
  }

  private async run(
    step: (at: MySettingsOf) => Promise<AgentSettings>,
    done: () => void,
    refused: (error: unknown) => void,
  ): Promise<boolean> {
    const at = this.at();
    if (!at || this.busy()) return false;
    this.busy.set(true);
    this.clearErrors();
    try {
      this.res.set(await step(at));
      this.revision.update((n) => n + 1);
      done();
      return true;
    } catch (error) {
      refused(error);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** A field of the part that shows says it itself; else the whole form does. */
  private refused(error: unknown, part: SettingsPart): void {
    const failure = settingsFailure(error);
    const field = Object.keys(failure.errors)[0] as SettingsField | undefined;
    if (failure.at) {
      const ofAgent = this.agent()?.systems.some((s) => s.systemId === failure.at?.systemId);
      if (part === (ofAgent || part !== 'servers' ? 'systems' : 'servers')) {
        this.errorAt.set(failure.at);
      } else {
        this.formError.set(problemMessage(error));
      }
    } else if (field && PART_OF[field] === part) {
      this.errors.set(failure.errors);
    } else {
      this.formError.set(failure.message ?? (field ? (failure.errors[field] ?? null) : null));
    }
  }

  private clearErrors(): void {
    this.errors.set({});
    this.errorAt.set(null);
    this.formError.set(null);
  }
}
