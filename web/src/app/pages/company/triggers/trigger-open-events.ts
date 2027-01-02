import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePencil, lucideShieldAlert, lucideShieldCheck } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { TriggerOpenToAnyone } from '../../../api/generated/models';
import { Option } from '../../../shared/place/fields';
import { Time } from '../../../shared/time';
import { capitalised } from '../../../shared/words';

/**
 * The warning of a trigger anyone may drive (plan §4.5; the package 4 contract, §5.8,
 * `openToAnyone`): who can drive the agent with these accounts, and what would run without an
 * approval, as whom; the fix in one press ("Ask before every write"); and, while a write still
 * runs without approval, with the author's own account or a credential lent to a service account
 * alike, "I understand" (`acknowledgeOpenEvents`, V14; the security review of 2026-10-27, D2: a
 * service account is no way out, and whoever lent its credential is told). In a panel of the editor,
 * whose title says what it is (`framed` off); in a draft's review a card of its own, orange only
 * while that acknowledgement is missing: then the save waits on the reader.
 */
@Component({
  selector: 'app-trigger-open-events',
  imports: [NgIcon, HlmButton, Option, Time],
  providers: [provideIcons({ lucidePencil, lucideShieldAlert, lucideShieldCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex flex-col gap-3 text-sm',
    role: 'region',
    'aria-label': 'Anyone can drive this agent',
    'data-testid': 'open-to-anyone',
    '[class]':
      "framed() ? (missing() ? 'bg-card rounded-[14px] border-2 border-human p-4' : 'bg-card rounded-[14px] border p-4') : ''",
  },
  template: `
    @let o = open();
    @if (framed()) {
      <h2
        class="flex items-center gap-1.5 font-bold"
        [class]="missing() ? 'text-human' : o.writes.length ? 'text-warning' : ''"
      >
        <ng-icon name="lucideShieldAlert" class="shrink-0" aria-hidden="true" />
        Anyone can drive this agent
      </h2>
    }
    <p class="text-pretty">
      {{ capitalised(o.who) }} can drive {{ agentName() ?? 'the agent' }} with these accounts.
      @if (o.writes.length) {
        It writes without asking:
      } @else {
        Every write asks the team first.
      }
    </p>
    @if (o.writes.length) {
      <ul class="divide-y rounded-[14px] border" data-testid="open-writes">
        @for (w of o.writes; track w.systemId + w.tool) {
          <li class="flex min-h-10 min-w-0 items-center gap-2.5 px-3.5 py-2">
            <ng-icon
              name="lucidePencil"
              class="text-muted-foreground shrink-0"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 wrap-anywhere"
              ><span class="font-mono text-xs">{{ w.tool }}</span> on
              {{ w.systemName ?? 'a system' }}</span
            >
            <span class="text-muted-foreground shrink-0 text-xs"
              >as {{ w.own ? 'you' : (w.holderName ?? 'a service account') }}</span
            >
          </li>
        }
      </ul>
      @if (fixable()) {
        <button
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:h-11"
          data-testid="ask-every-write"
          (click)="askEveryWrite.emit()"
        >
          <ng-icon name="lucideShieldCheck" aria-hidden="true" />
          Ask before every write
        </button>
      }
    }
    @if (o.acknowledgementNeeded && !o.acknowledgementMissing && acknowledgedAt()) {
      <p class="text-muted-foreground text-xs" data-testid="acknowledged-before">
        Its author acknowledged this <app-time [value]="acknowledgedAt()!" />.
      </p>
    } @else if (o.acknowledgementNeeded) {
      <app-option
        many
        data-testid="acknowledge"
        inputId="trigger-acknowledge"
        heading="I understand"
        [note]="ackNote()"
        [checked]="acknowledged()"
        (picked)="acknowledged.set($event)"
      />
      @if (ackError(); as message) {
        <p class="text-destructive text-xs" role="alert" data-error="acknowledge">{{ message }}</p>
      }
    }
  `,
})
export class TriggerOpenEvents {
  readonly open = input.required<TriggerOpenToAnyone>();
  readonly agentName = input<string | null>(null);
  readonly acknowledged = model(false);
  /** When the stored trigger's author acknowledged it: a change needs no new tick. */
  readonly acknowledgedAt = input<string | null>(null);
  readonly ackError = input<string | null>(null);
  /** Whether the place it stands in can set every write to ask; a draft of a change cannot. */
  readonly fixable = input(true);
  /** A card with its own heading; off in a panel, whose title says it. */
  readonly framed = input(true);

  /** "Ask before every write": every write tool of the agent asks the team. */
  readonly askEveryWrite = output<void>();

  /** The save waits for "I understand": the only orange of the editor. */
  protected readonly missing = computed(
    () => !!this.open().acknowledgementMissing && !this.acknowledged(),
  );

  /** What is acknowledged, and as whom the open writes act (D2: own and lent alike). */
  protected readonly ackNote = computed(() => {
    const writes = this.open().writes;
    const own = writes.some((w) => w.own);
    const lent = writes.some((w) => !w.own);
    const as = [
      ...(own ? ['with my own account'] : []),
      ...(lent ? ['with a credential lent to a service account, whose lender is told'] : []),
    ].join(' and ');
    return `They drive the agent, and it writes ${as || 'with my own account'} without asking.`;
  });

  protected readonly capitalised = capitalised;
}
