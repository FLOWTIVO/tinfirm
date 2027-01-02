import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCalendarClock,
  lucideMessageSquare,
  lucideRss,
  lucideWebhook,
  lucideZap,
} from '@ng-icons/lucide';
import type { TriggerSource } from '../../../api/generated/models';
import { ROWS } from '../../../shared/place/rows';
import { SOURCE_DETAILS, SOURCE_LABELS } from './trigger-labels';
import { SOURCE_ICONS } from './trigger-state';

/** The ways a trigger starts, in the order they are offered. */
export const SOURCES: readonly TriggerSource[] = [
  'TRACKER',
  'CHANNEL',
  'WEBHOOK',
  'FEED',
  'SCHEDULE',
];

/** What starts a trigger, to pick: a row for each of the five ways. */
@Component({
  selector: 'app-trigger-source-rows',
  imports: [...ROWS],
  providers: [
    provideIcons({
      lucideCalendarClock,
      lucideMessageSquare,
      lucideRss,
      lucideWebhook,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ul class="divide-y" aria-label="What starts it">
      @for (source of sources; track source) {
        <li>
          <button
            type="button"
            app-setting
            [name]="labels[source]"
            [value]="details[source]"
            [attr.data-source]="source"
            (click)="picked.emit(source)"
          >
            <app-tile settingLead [icon]="icons[source]" />
          </button>
        </li>
      }
    </ul>
  `,
})
export class TriggerSourceRows {
  readonly picked = output<TriggerSource>();

  protected readonly sources = SOURCES;
  protected readonly labels = SOURCE_LABELS;
  protected readonly details = SOURCE_DETAILS;
  protected readonly icons = SOURCE_ICONS;
}
