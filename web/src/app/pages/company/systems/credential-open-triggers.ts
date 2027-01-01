import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideShieldAlert } from '@ng-icons/lucide';
import type { CredentialOpenTrigger, TriggerSource } from '../../../api/generated/models';

/** Where anyone may write to drive a trigger, by its source. */
const OPEN_SOURCE: Record<TriggerSource, string> = {
  TRACKER: 'its issues',
  CHANNEL: 'its channels',
  WEBHOOK: 'its webhook',
  FEED: 'its feed',
  SCHEDULE: 'its schedule',
};

/**
 * The live triggers open to anyone that act with a credential through a service account
 * (`openTriggers`, the security review of 2026-10-27, D2, the owner's decision Q3): whoever may
 * write at their source drives their agent with it. On a credential's lending on its system's page
 * and on a borrowed credential of a service account's page, each linking to the trigger (which the
 * reader may not see: its page then says so). Nothing when there are none.
 */
@Component({
  selector: 'app-credential-open-triggers',
  imports: [RouterLink, NgIcon],
  providers: [provideIcons({ lucideShieldAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    @if (triggers().length) {
      <div
        class="bg-warning/10 flex min-w-0 items-start gap-2.5 rounded-[14px] px-3.5 py-3 text-sm leading-5"
        data-testid="credential-open-triggers"
      >
        <ng-icon
          name="lucideShieldAlert"
          class="text-warning mt-px shrink-0 text-lg"
          aria-hidden="true"
        />
        <div class="flex min-w-0 flex-col gap-1">
          <p class="font-semibold">
            {{
              triggers().length === 1
                ? 'A trigger anyone may start acts with it'
                : triggers().length + ' triggers anyone may start act with it'
            }}
          </p>
          <ul class="flex min-w-0 flex-col gap-0.5">
            @for (t of triggers(); track t.id) {
              <li class="min-w-0 text-pretty wrap-anywhere" data-testid="open-trigger">
                <a
                  class="font-semibold underline underline-offset-2"
                  [routerLink]="['/c', companyId(), 'triggers', t.id]"
                  >{{ t.name }}</a>: anyone who may write to {{ openSource[t.source] }} starts it{{
                  showIdentity()
                    ? ', through ' + (t.serviceIdentityName ?? 'a service account')
                    : ''
                }}
              </li>
            }
          </ul>
        </div>
      </div>
    }
  `,
})
export class CredentialOpenTriggers {
  readonly companyId = input.required<string>();
  readonly triggers = input<readonly CredentialOpenTrigger[]>([]);
  /** Name the service account each acts through: on the credential's page, not on its own. */
  readonly showIdentity = input(true);

  protected readonly openSource = OPEN_SOURCE;
}
