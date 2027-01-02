import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBuilding2,
  lucideCalendarClock,
  lucideCalendarDays,
  lucideCircleCheck,
  lucideCircleStop,
  lucideKeyRound,
  lucideListChecks,
  lucideScrollText,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import { getAdminLicence } from '../../../api/generated/functions';
import type { AdminLicence } from '../../../api/generated/models';
import { LicenceState } from '../../../core/licence';
import { Notify } from '../../../core/notify';
import { ErrorState } from '../../../shared/error-state';
import {
  EDITION_LABELS,
  FEATURE_LABELS,
  licenceDay,
  licenceNotice,
  withoutLicence,
} from '../../../shared/licence-labels';
import { LicencePlan } from '../../../shared/licence-plan';
import { Notice } from '../../../shared/place/notice';
import { Fact, ROWS } from '../../../shared/place/rows';
import { formatAbsolute } from '../../../shared/time';
import { UnfoldRow } from '../../../shared/unfold-row';
import { INSTANCE } from '../instance-page';
import { ended } from '../instance-view';
import { LicenceKeyPanel } from './licence-key-panel';
import {
  companiesWords,
  endWords,
  enteredMessage,
  featuresLine,
  keyHeading,
  keyLine,
  nextKeyLine,
} from './licence-view';

/**
 * Instance › Licence (ADR-0077 decision 6): the edition that every company here runs as, its state,
 * the seats used of those licensed, its end and what it unlocks; the key in force and the next one,
 * which takes over on its start; and a key to paste. One key is in force at a time: seats added
 * during the year come as the licence's next revision, which replaces it, and a renewal's key waits
 * as the next one. The key itself is never shown again.
 */
@Component({
  selector: 'app-licence',
  imports: [
    ErrorState,
    Fact,
    HlmButton,
    HlmSkeleton,
    INSTANCE,
    LicenceKeyPanel,
    LicencePlan,
    NgIcon,
    NgTemplateOutlet,
    Notice,
    ROWS,
    RouterLink,
    UnfoldRow,
  ],
  providers: [
    provideIcons({
      lucideBuilding2,
      lucideCalendarClock,
      lucideCalendarDays,
      lucideCircleCheck,
      lucideCircleStop,
      lucideKeyRound,
      lucideListChecks,
      lucideScrollText,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-instance-page heading="Licence" note="One for every company here">
      <button
        instanceFoot
        hlmBtn
        type="button"
        class="max-md:h-11.5 max-md:flex-1"
        aria-haspopup="dialog"
        data-testid="paste-key"
        [variant]="hasEnded() ? 'default' : 'outline'"
        [disabled]="!keys.hasValue()"
        (click)="pasting.set(true)"
      >
        <ng-icon name="lucideKeyRound" aria-hidden="true" />
        Paste a new key
      </button>

      <div class="flex max-w-170 flex-col md:gap-4">
        @if (state.licence.error() && !licence()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="state.licence.error()"
            heading="Couldn’t load the licence"
            (retry)="state.reload()"
          />
        } @else if (licence(); as l) {
          @if (notice(); as n) {
            <div class="max-md:px-4 max-md:pt-3.5">
              <app-notice
                data-testid="licence-notice"
                [tone]="n.state === 'EXPIRING' ? 'warn' : 'human'"
                [heading]="n.title"
                >{{ n.text }}</app-notice
              >
            </div>
          }
          <app-sheet data-testid="licence-summary">
            <app-licence-plan class="p-4" [licence]="l" />
            <div class="divide-y border-t">
              @if (l.endsAt) {
                <div
                  app-setting
                  wrap
                  icon="lucideCalendarDays"
                  data-testid="licence-ends"
                  [name]="hasEnded() ? 'Ended' : 'Ends'"
                  [value]="ends(l)"
                  [opens]="false"
                ></div>
              }
              @if (l.auditExportUntil; as until) {
                <div
                  app-setting
                  icon="lucideScrollText"
                  name="Export of the audit log"
                  data-testid="licence-export"
                  [value]="'Until ' + day(until)"
                  [opens]="false"
                ></div>
              }
              <a
                app-setting
                icon="lucideBuilding2"
                name="Companies"
                routerLink="/admin/companies"
                [value]="companies(l.companiesLicensed)"
              ></a>
            </div>
            @if (notice(); as n) {
              @if (n.state !== 'EXPIRING') {
                <app-unfold-row
                  icon="lucideCircleCheck"
                  heading="What goes on without a key"
                  data-testid="licence-kept"
                  [summary]="without()!.kept.join('. ')"
                  ><ng-container
                    [ngTemplateOutlet]="list"
                    [ngTemplateOutletContext]="{ $implicit: without()!.kept }"
                /></app-unfold-row>
                <app-unfold-row
                  icon="lucideCircleStop"
                  data-testid="licence-stopped"
                  [heading]="
                    n.state === 'GRACE' ? 'What stops on ' + day(l.graceEndsAt) : 'What stopped'
                  "
                  [summary]="without()!.stopped.join('. ')"
                  ><ng-container
                    [ngTemplateOutlet]="list"
                    [ngTemplateOutletContext]="{ $implicit: without()!.stopped }"
                /></app-unfold-row>
              }
            }
            <app-unfold-row
              icon="lucideListChecks"
              heading="What it unlocks"
              data-testid="licence-features"
              [summary]="features(l)"
            >
              @if (l.features.length > 0) {
                <ng-container
                  [ngTemplateOutlet]="list"
                  [ngTemplateOutletContext]="{ $implicit: names(l) }"
                />
              } @else {
                <p>
                  Everything but the paid features, with no limit on people. A Pro or Enterprise key
                  unlocks those.
                </p>
              }
            </app-unfold-row>

            @if (keys.error()) {
              <app-error-state
                class="block border-t p-4"
                [error]="keys.error()"
                heading="Couldn’t load the key"
                (retry)="keys.reload()"
              />
            } @else if (keys.hasValue()) {
              @for (k of shown(); track k.next) {
                <app-unfold-row
                  [icon]="k.next ? 'lucideCalendarClock' : 'lucideKeyRound'"
                  [heading]="k.heading"
                  [summary]="k.line"
                  [attr.data-testid]="k.next ? 'next-key' : 'current-key'"
                >
                  <dl>
                    <div app-fact name="Edition">{{ editions[k.key.edition] }}</div>
                    <div app-fact name="Customer">{{ k.key.customer }}</div>
                    <div app-fact name="Licence">
                      <span class="font-mono text-[0.8125rem] break-all">{{
                        k.key.licenceId
                      }}</span>, revision {{ k.key.rev }}
                    </div>
                    <div app-fact name="Seats">{{ k.key.seats ?? 'Not counted' }}</div>
                    @if (k.key.companies; as most) {
                      <div app-fact name="Companies">Up to {{ most }}</div>
                    }
                    <div app-fact name="Valid">
                      {{ day(k.key.startsAt) }} to {{ day(k.key.endsAt) }}
                    </div>
                    <div app-fact name="Entered">
                      {{ at(k.key.appliedAt)
                      }}{{ k.key.appliedByName ? ' by ' + k.key.appliedByName : '' }}
                    </div>
                  </dl>
                </app-unfold-row>
              } @empty {
                <div class="border-t" data-testid="no-key">
                  <div
                    app-setting
                    wrap
                    icon="lucideKeyRound"
                    name="No key in force"
                    value="This Tinfirm runs as Community. A Pro or Enterprise key unlocks the paid features"
                    [opens]="false"
                  ></div>
                </div>
              }
            }
          </app-sheet>
          <p
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:py-3"
          >
            The key is checked on this server. Nothing is sent anywhere. Each Owner, Admin or Member
            holds one seat, in however many companies. The Owners and Admins of a company see the
            edition, the seats and the end in its settings.
          </p>
        } @else {
          <div class="flex flex-col gap-3 max-md:p-4" aria-busy="true">
            <span class="sr-only" role="status">Loading…</span>
            <hlm-skeleton class="h-6 w-40" />
            <hlm-skeleton class="h-4 w-56" />
            <hlm-skeleton class="h-4 w-72 max-w-full" />
          </div>
        }
      </div>
    </app-instance-page>

    <ng-template #list let-lines>
      <ul class="flex list-disc flex-col gap-1 ps-4">
        @for (line of lines; track line) {
          <li>{{ line }}</li>
        }
      </ul>
    </ng-template>

    <app-licence-key-panel
      [open]="pasting()"
      (entered)="keep($event)"
      (closed)="pasting.set(false)"
    />
  `,
})
export class LicencePage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  protected readonly state = inject(LicenceState);

  protected readonly editions = EDITION_LABELS;
  protected readonly day = licenceDay;
  protected readonly at = formatAbsolute;
  protected readonly ends = endWords;
  protected readonly companies = companiesWords;
  protected readonly features = featuresLine;

  protected readonly licence = this.state.value;
  protected readonly hasEnded = computed(() => ended(this.licence()));
  protected readonly notice = computed(() => {
    const licence = this.licence();
    return licence && licenceNotice(licence);
  });
  protected readonly without = computed(() => {
    const licence = this.licence();
    return licence && withoutLicence(licence);
  });
  protected readonly pasting = signal(false);

  /** The key in force and the next one, as the server keeps them. */
  protected readonly keys = resource({
    loader: () => this.api.invoke(getAdminLicence, {}),
  });
  protected readonly shown = computed(() => {
    const { current, next } = this.keys.hasValue() ? this.keys.value() : {};
    return [
      ...(current
        ? [{ key: current, next: false, heading: keyHeading(current), line: keyLine(current) }]
        : []),
      ...(next
        ? [{ key: next, next: true, heading: 'The next key', line: nextKeyLine(next) }]
        : []),
    ];
  });

  constructor() {
    // The page reads the licence again: an admin comes here to see it as it is now.
    this.state.reload();
  }

  protected names(licence: { features: readonly (keyof typeof FEATURE_LABELS)[] }): string[] {
    return licence.features.map((feature) => FEATURE_LABELS[feature]);
  }

  protected keep(after: AdminLicence): void {
    const before = (this.keys.hasValue() && this.keys.value()?.current) || null;
    this.keys.set(after);
    this.state.reload();
    this.pasting.set(false);
    this.notify.success(...enteredMessage(before, after));
  }
}
