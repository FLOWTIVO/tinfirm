import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  getChatSettings,
  setChatSettings,
  updateCompanySettings,
} from '../../../api/generated/functions';
import type { ChatSettings, CompanySettings } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { NumberRow } from '../../../shared/place/number-row';
import { RowGroup, Sheet } from '../../../shared/place/rows';
import { SaveFoot } from '../../../shared/place/save-foot';
import { THING } from '../../../shared/place/thing-page';
import { SettingsData } from './settings-data';

type RateKey = 'perMinute' | 'perDay' | 'eventsPerMinute' | 'webhookDefault' | 'webhookMax';
type RateModel = Record<RateKey, string>;

interface Rate {
  readonly key: RateKey;
  readonly label: string;
  /** What it is called among what changed: "the messages a minute". */
  readonly said: string;
  readonly hint: string;
  readonly max: number;
}

/** What arrives, by where it comes from: each rate, and its range (package 5, §5.2 and §5.12). */
export const RATE_GROUPS: readonly { label: string; rates: readonly Rate[] }[] = [
  {
    label: 'From one person in a chat',
    rates: [
      {
        key: 'perMinute',
        label: 'Messages a minute',
        said: 'messages a minute',
        hint: 'More are refused, and the person is told',
        max: 600,
      },
      {
        key: 'perDay',
        label: 'Messages a day',
        said: 'messages a day',
        hint: '',
        max: 10_000,
      },
    ],
  },
  {
    label: 'From one chat system',
    rates: [
      {
        key: 'eventsPerMinute',
        label: 'Events a minute',
        said: 'events a minute',
        hint: 'Everything that Slack or Teams sends',
        max: 6000,
      },
    ],
  },
  {
    label: 'From one webhook',
    rates: [
      {
        key: 'webhookDefault',
        label: 'Deliveries a minute',
        said: 'deliveries a minute',
        hint: 'Until its system says another number',
        max: 6000,
      },
      {
        key: 'webhookMax',
        label: 'At most',
        said: 'the most deliveries a minute',
        hint: 'No system may say more; those above it are lowered',
        max: 6000,
      },
    ],
  },
];

const RATES = RATE_GROUPS.flatMap((group) => group.rates);

function modelOf(chat: ChatSettings, company: CompanySettings): RateModel {
  const webhook = company.webhookDeliveriesPerMinute;
  return {
    perMinute: String(chat.messagesPerUserPerMinute),
    perDay: String(chat.messagesPerUserPerDay),
    eventsPerMinute: String(chat.eventsPerSystemPerMinute),
    webhookDefault: webhook ? String(webhook.default) : '',
    webhookMax: webhook ? String(webhook.max) : '',
  };
}

/** Why a rate is refused before it is sent, or null. */
export function rateError(model: RateModel, key: RateKey): string | null {
  const rate = RATES.find((r) => r.key === key)!;
  const n = Number(model[key]);
  if (!model[key].trim() || !Number.isInteger(n) || n < 1 || n > rate.max) {
    return `A whole number from 1 to ${rate.max.toLocaleString('en')}.`;
  }
  if (key === 'webhookDefault' && Number(model.webhookMax) >= 1 && n > Number(model.webhookMax)) {
    return 'At most the maximum.';
  }
  return null;
}

/**
 * Settings › Chats and webhooks: how much may arrive from outside (package 5; `GET`, `PUT
 * /chat-settings` and `/settings`' `webhookDeliveriesPerMinute`). More is refused before any agent
 * sees it, so a flood spends no budget; the request size stays the operator's. Changes wait in the
 * foot, each with the value it replaces. Each save carries the version it read, so that another
 * admin's change meanwhile is not written over: on `409 SETTINGS_CHANGED` the limits are read
 * again and the change waits to be made on top of them.
 */
@Component({
  selector: 'app-chat-rates-setting',
  imports: [ErrorAlert, ErrorState, ListSkeleton, NumberRow, RowGroup, SaveFoot, Sheet, THING],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Chats and webhooks"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">More than this is refused, before any agent</span>
      <div class="max-w-2xl md:p-5" data-testid="chat-rates">
        @if (failed()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the limits"
            [error]="chatRes.error() ?? companyRes.error()"
            (retry)="reload()"
          />
        } @else if (loading()) {
          <app-list-skeleton [rows]="5" />
        } @else {
          <form
            id="chat-rates-form"
            class="flex flex-col md:gap-4"
            novalidate
            (submit)="save($event)"
          >
            @if (saveError(); as message) {
              <div class="max-md:p-4">
                <app-error-alert testId="chat-rates-error" [message]="message" />
              </div>
            }
            @for (group of groups; track group.label) {
              <app-sheet class="max-md:not-first:border-t">
                <app-row-group [heading]="group.label">
                  @for (rate of group.rates; track rate.key) {
                    <li>
                      <app-number-row
                        [inputId]="'rate-' + rate.key"
                        [name]="rate.label"
                        [note]="rate.hint"
                        [was]="wasOf(rate.key)"
                        [error]="errorOf(rate.key)"
                        [readOnly]="!data.canManageSystems()"
                        [value]="model()[rate.key]"
                        (valueChange)="set(rate.key, $event)"
                      />
                    </li>
                  }
                </app-row-group>
              </app-sheet>
            }
          </form>
        }
      </div>
      @if (data.canManageSystems() && changes().length > 0) {
        <app-save-foot
          thingFoot
          form="chat-rates-form"
          saveTestId="chat-rates-save"
          saveLabel="Save the limits"
          [changes]="changes()"
          [saving]="saving()"
          [blocked]="invalid() ? 'Correct the marked limit first' : null"
          (discard)="discard()"
        />
      }
    </app-thing-page>
  `,
})
export class ChatRatesSetting {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  protected readonly data = inject(SettingsData);

  protected readonly groups = RATE_GROUPS;

  protected readonly chatRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getChatSettings, { companyId }),
  });
  protected readonly companyRes = this.data.company;
  protected readonly loading = computed(
    () =>
      (this.chatRes.isLoading() && !this.chatRes.hasValue()) ||
      (this.companyRes.isLoading() && !this.companyRes.hasValue()),
  );
  protected readonly failed = computed(() => !!this.chatRes.error() || !!this.companyRes.error());

  private readonly savedModel = computed(() =>
    this.chatRes.hasValue() && this.companyRes.hasValue()
      ? modelOf(this.chatRes.value(), this.companyRes.value())
      : null,
  );
  protected readonly model = signal<RateModel>({
    perMinute: '',
    perDay: '',
    eventsPerMinute: '',
    webhookDefault: '',
    webhookMax: '',
  });
  /** The limits that differ from the saved ones, by name. */
  protected readonly changes = computed(() => {
    const saved = this.savedModel();
    if (!saved) return [];
    return RATES.filter(({ key }) => this.model()[key].trim() !== saved[key]).map((r) => r.said);
  });
  protected readonly invalid = computed(() => RATES.some(({ key }) => this.errorOf(key)));
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  constructor() {
    effect(() => {
      const saved = this.savedModel();
      if (saved) untracked(() => this.model.set({ ...saved }));
    });
  }

  protected errorOf(key: RateKey): string | null {
    return rateError(this.model(), key);
  }

  /** The saved value a changed limit replaces, or null. */
  protected wasOf(key: RateKey): string | null {
    const saved = this.savedModel();
    return saved && this.model()[key].trim() !== saved[key] ? saved[key] : null;
  }

  protected set(key: RateKey, value: string): void {
    this.model.update((m) => ({ ...m, [key]: value }));
  }

  protected discard(): void {
    const saved = this.savedModel();
    if (saved) this.model.set({ ...saved });
    this.saveError.set(null);
  }

  protected reload(): void {
    this.chatRes.reload();
    this.companyRes.reload();
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    const saved = this.savedModel();
    const chat = this.chatRes.hasValue() ? this.chatRes.value() : null;
    const company = this.companyRes.hasValue() ? this.companyRes.value() : null;
    if (!companyId || !saved || !chat || !company || this.saving()) return;
    if (this.invalid()) return;
    const m = this.model();
    const changed = (keys: RateKey[]) => keys.some((key) => m[key].trim() !== saved[key]);
    this.saving.set(true);
    this.saveError.set(null);
    try {
      if (changed(['perMinute', 'perDay', 'eventsPerMinute'])) {
        this.chatRes.set(
          await this.api.invoke(setChatSettings, {
            companyId,
            body: {
              messagesPerUserPerMinute: Number(m.perMinute),
              messagesPerUserPerDay: Number(m.perDay),
              eventsPerSystemPerMinute: Number(m.eventsPerMinute),
              version: chat.version,
            },
          }),
        );
      }
      if (changed(['webhookDefault', 'webhookMax'])) {
        this.companyRes.set(
          await this.api.invoke(updateCompanySettings, {
            companyId,
            body: {
              // Required by the request; sent as it is.
              triggerFiringsPerHour: company.triggerFiringsPerHour,
              webhookDeliveriesPerMinute: {
                default: Number(m.webhookDefault),
                max: Number(m.webhookMax),
              },
              version: company.version,
            },
          }),
        );
      }
      this.notify.success('The limits are saved');
    } catch (error) {
      this.saveError.set(problemMessage(error));
      // Someone else saved first: show their limits, and the change is made again on top of them.
      if (toProblem(error).code === 'SETTINGS_CHANGED') this.reload();
    } finally {
      this.saving.set(false);
    }
  }
}
