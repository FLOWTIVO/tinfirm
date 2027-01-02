import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { ModelSubscription } from '../../../api/generated/models';
import {
  RUNTIME_LABELS,
  SUBSCRIPTION_KIND_LABELS,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUS_TONES,
} from '../../../shared/labels';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { joinWords } from '../../../shared/words';

/** The row of one's subscriptions: which one and where, how many, or what is wrong with one. */
export function subscriptionsNote(subscriptions: readonly ModelSubscription[]): string {
  const first = subscriptions.at(0);
  if (!first) return 'None. A Claude or ChatGPT plan can pay';
  const refused = subscriptions.find((s) => s.status === 'INVALID');
  if (refused) return `${refused.label} on ${refused.runnerHostName} no longer works`;
  return subscriptions.length === 1
    ? `${first.label} on ${first.runnerHostName}`
    : `${subscriptions.length}: ${joinWords(subscriptions.map((s) => s.label))}`;
}

/**
 * The reader's own Claude and ChatGPT subscriptions (plan §5), in a panel over You, Accounts: each
 * with the runner host it is on, as the host last reported it. They pay instead of the budget where
 * the reader's settings of an agent pick one. One is added on the host itself.
 */
@Component({
  selector: 'app-my-subscriptions-panel',
  imports: [HlmButton, NgIcon, ...PANEL, ...ROWS],
  providers: [provideIcons({ lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hidden' },
  template: `
    <app-panel
      bare
      testId="subscriptions-panel"
      width="narrow"
      heading="Your subscriptions"
      description="One pays for your own conversations instead of your budget, where your settings of an agent pick it."
      [open]="open()"
      (closed)="open.set(false)"
    >
      <ul class="@container divide-y border-t" aria-label="Your subscriptions">
        @for (s of subscriptions(); track s.runnerHostId + s.label) {
          <li data-testid="subscription" [attr.data-status]="s.status">
            <button
              app-setting
              type="button"
              wrap
              [name]="s.label"
              [value]="line(s)"
              (click)="openHost.emit(s.runnerHostId)"
            >
              <span
                settingEnd
                class="inline-flex h-6 shrink-0 items-center rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap"
                [class]="statusTones[s.status]"
                >{{ statusLabels[s.status] }}</span
              >
            </button>
          </li>
        } @empty {
          <li
            class="text-muted-foreground px-4 py-3.5 text-sm text-pretty md:px-5"
            data-testid="subscriptions-empty"
          >
            None yet. Add a runner host of your own, then your Claude or ChatGPT subscription on it.
            It shows here once the host reports it.
          </li>
        }
      </ul>
      @if (!subscriptions().length) {
        <button
          panelFoot
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="subscriptions-add-host"
          (click)="addHost.emit()"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
          Add a runner host
        </button>
      }
    </app-panel>
  `,
})
export class MySubscriptionsPanel {
  readonly open = model(false);
  readonly subscriptions = input.required<readonly ModelSubscription[]>();
  /** The runner host one is on, by its id. */
  readonly openHost = output<string>();
  readonly addHost = output<void>();

  protected readonly statusLabels = SUBSCRIPTION_STATUS_LABELS;
  protected readonly statusTones = SUBSCRIPTION_STATUS_TONES;

  /** "Claude subscription on alice-laptop, for Claude Code". */
  protected line(s: ModelSubscription): string {
    const runtimes = joinWords(s.runtimes.map((r) => RUNTIME_LABELS[r]));
    const gone = s.reported
      ? ''
      : '. Not reported when the host last connected, so runs that name it are refused';
    return `${SUBSCRIPTION_KIND_LABELS[s.kind]} on ${s.runnerHostName}, for ${runtimes}${gone}`;
  }
}
