import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCalendarClock,
  lucideMessageSquare,
  lucideRss,
  lucideWebhook,
  lucideZap,
} from '@ng-icons/lucide';
import type { InboxTrigger, TriggerSummary } from '../../../api/generated/models';
import { ROWS } from '../../../shared/place/rows';
import { sourceText } from './trigger-labels';
import { SOURCE_ICONS, triggerState } from './trigger-state';

/**
 * A trigger in a list: what starts it and its agent, its name, and how it stands (`triggerState`),
 * with the time of its last firing. A wide list says its rule in the line under its name, and whose
 * it is before the time.
 */
@Component({
  selector: 'app-trigger-row',
  imports: [RouterLink, ...ROWS],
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
  host: { class: 'block [--row-note:19rem] [--row-meta:12rem]' },
  template: `
    @let t = trigger();
    @let s = state();
    <a
      app-row
      data-testid="trigger-link"
      [queryParams]="keepQuery() ? { tab: null } : null"
      [queryParamsHandling]="keepQuery() ? 'merge' : null"
      [heading]="t.name"
      [time]="t.lastFiring?.createdAt ?? null"
      [selected]="selected()"
      [off]="t.status === 'PAUSED'"
      [routerLink]="['/c', companyId(), 'triggers', t.id]"
    >
      <app-tile rowLead [icon]="icons[t.source]" [off]="t.status === 'PAUSED'" />
      <span rowOver data-testid="trigger-meta">
        <span class="@2xl:hidden">{{ sourceText(t.source, t.systemName) }} · {{ agent() }}</span>
        <span class="hidden @2xl:inline" data-testid="trigger-sentence">{{ t.sentence }}</span>
      </span>
      <ng-container rowNote>
        @if (s.id !== 'active') {
          <app-state [tone]="s.tone" [attr.data-testid]="'trigger-' + s.id">{{ s.word }}</app-state>
        }
        <span data-testid="trigger-note">{{ s.text }}</span>
      </ng-container>
      <span rowMeta>{{ t.authorName ?? 'A former member' }}</span>
    </a>
  `,
})
export class TriggerRow {
  readonly companyId = input.required<string>();
  readonly trigger = input.required<TriggerSummary>();
  /** What the reader's inbox asks about it. */
  readonly ask = input<InboxTrigger | null>(null);
  readonly selected = input(false);
  /** The list's filters stay in the address. */
  readonly keepQuery = input(false, { transform: booleanAttribute });

  protected readonly icons = SOURCE_ICONS;
  protected readonly sourceText = sourceText;
  protected readonly agent = computed(() => this.trigger().agentName ?? 'an agent');
  protected readonly state = computed(() => triggerState(this.trigger(), this.ask()));
}
