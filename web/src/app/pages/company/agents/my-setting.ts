import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { Agent } from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { AgentSettingsForm, type SettingsPart } from '../../../shared/agent-settings-form';
import type { OwnServerOption, SettingsDraft } from '../../../shared/agent-settings-model';
import { ErrorAlert } from '../../../shared/error-alert';
import type { gatewayModels } from '../../../shared/gateway-models';
import { MemoryNotesPanel, type MemoryOwner } from '../../../shared/memory-notes';
import { budgetLeft } from '../../../shared/who-acts-who-pays-view';
import type { MySettings } from './my-settings';

const GATEWAY_REASONS: Record<string, string> = {
  GATEWAY_NOT_CONFIGURED:
    'The company’s model gateway is not set up yet, so no model can be picked: only a subscription can pay.',
  GATEWAY_UNREACHABLE: 'Tinfirm could not reach the model gateway; try again later.',
};

/** The form of the setting that shows, which the page's Save names. */
export const MY_SETTING_FORM = 'my-setting';

/**
 * One of the reader's settings of an agent: its fields, and why a save of it failed. The Save and
 * Cancel stand where the page puts them, at the foot of a sheet, a screen or a column. A switch
 * (memory, retries) saves at once; under that of the memory are the notes it holds.
 */
@Component({
  selector: 'app-my-setting',
  imports: [AgentSettingsForm, ErrorAlert, MemoryNotesPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (mine().draft(); as draft) {
      <form
        class="flex flex-col gap-3 px-4 py-3 md:px-5"
        novalidate
        data-testid="my-setting"
        [id]="formId"
        [attr.data-setting]="part()"
        (submit)="submitted($event)"
      >
        <app-error-alert [message]="mine().formError()" testId="settings-error" />
        <app-agent-settings-form
          [part]="part()"
          [agent]="agent()"
          [widening]="mine().saved()?.widening ?? null"
          [draft]="draft"
          [saved]="mine().savedDraft()"
          [subscriptions]="caller.modelAccess()?.subscriptions ?? []"
          [allowedModels]="caller.modelAccess()?.models ?? []"
          [budgetDetail]="budgetDetail()"
          [budgetUnavailable]="budgetUnavailable()"
          [gatewayModels]="gateway()?.models() ?? []"
          [modelHosting]="gateway()?.hosting() ?? {}"
          [modelsWithoutPrice]="gateway()?.withoutPrice() ?? { models: [], allowed: [] }"
          [modelsUnavailable]="modelsUnavailable()"
          [ownServers]="ownServers()"
          [accountsLink]="['/c', companyId(), 'accounts']"
          [errors]="mine().errors()"
          [errorAt]="mine().errorAt()"
          [disabled]="mine().busy()"
          (draftChange)="edit($event)"
        />
      </form>
      @if (part() === 'memory') {
        <app-memory-notes
          class="block border-t"
          [companyId]="companyId()"
          [owner]="memoryOwner()"
          [agent]="agent()"
          [revision]="mine().revision()"
          (changed)="mine().notes.set($event.notes.length)"
        />
      }
    }
  `,
})
export class MySetting {
  protected readonly caller = inject(CallerPrincipal);

  readonly companyId = input.required<string>();
  readonly agent = input.required<Agent>();
  readonly mine = input.required<MySettings>();
  readonly part = input.required<SettingsPart>();
  /** The company's models, read once by the page; a part that names none goes without. */
  readonly gateway = input<ReturnType<typeof gatewayModels> | null>(null);
  readonly ownServers = input<readonly OwnServerOption[]>([]);
  readonly save = output<void>();

  protected readonly formId = MY_SETTING_FORM;
  protected readonly memoryOwner = computed<MemoryOwner>(() => ({
    kind: 'person',
    agentId: this.agent().id,
  }));
  /** Why no model can be picked: the gateway is not configured (409) or does not answer. */
  protected readonly modelsUnavailable = computed(() => {
    const gateway = this.gateway();
    return gateway ? (GATEWAY_REASONS[gateway.code() ?? ''] ?? gateway.failure()) : null;
  });
  /** Without a gateway, a budget cannot pay at all; only a subscription can. */
  protected readonly budgetUnavailable = computed(() =>
    this.gateway()?.code() === 'GATEWAY_NOT_CONFIGURED'
      ? 'Needs the company’s model gateway, which is not set up yet'
      : null,
  );
  protected readonly budgetDetail = computed(() => budgetLeft(this.caller.modelAccess()));

  protected edit(draft: SettingsDraft): void {
    const part = this.part();
    if (part === 'memory') void this.mine().switch(part, draft.memory);
    else if (part === 'retries') void this.mine().switch(part, draft.autoRetry);
    else this.mine().draft.set(draft);
  }

  protected submitted(event: Event): void {
    event.preventDefault();
    this.save.emit();
  }
}
