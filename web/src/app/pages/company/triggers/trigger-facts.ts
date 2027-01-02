import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Trigger } from '../../../api/generated/models';
import { formatDay } from '../../../shared/time';
import { withPeriod } from '../../../shared/words';
import {
  hearsWords,
  limitWords,
  onlyWhenWords,
  overlapWords,
  resultWords,
  whenWords,
} from './trigger-rule';
import { holderNames } from './trigger-view';

/**
 * A trigger at a glance, beside its firings from `lg`: what starts it and what it does, and who it
 * acts as, who pays, who decides and who made it.
 */
@Component({
  selector: 'app-trigger-facts',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block px-4.5 py-4 text-sm leading-5', 'data-testid': 'trigger-facts' },
  template: `
    @let t = trigger();
    <div class="flex items-center gap-2 pb-2.5">
      <h2 class="min-w-0 flex-1 font-bold">What it does</h2>
      @if (t.rights.edits) {
        <a
          class="text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3"
          [routerLink]="['/c', companyId(), 'triggers', t.id, 'edit']"
          >Edit</a
        >
      }
    </div>
    <dl class="flex flex-col gap-3">
      @for (fact of does(); track fact.name) {
        <div>
          <dt class="text-muted-foreground text-xs">{{ fact.name }}</dt>
          <dd class="wrap-anywhere">{{ fact.value }}</dd>
        </div>
      }
      <div>
        <dt class="text-muted-foreground text-xs">Agent</dt>
        <dd class="wrap-anywhere">
          <a
            class="text-primary font-semibold underline-offset-2 hover:underline"
            [routerLink]="['/c', companyId(), 'agents', t.agentId]"
            >{{ t.agentName ?? 'Its agent' }}</a>, version {{ t.acceptedVersion }}
        </dd>
      </div>
    </dl>
    <h2 class="pt-6 pb-2.5 font-bold">Who</h2>
    <dl class="flex flex-col gap-3">
      @for (fact of who(); track fact.name) {
        <div [attr.data-fact]="fact.name">
          <dt class="text-muted-foreground text-xs">{{ fact.name }}</dt>
          <dd class="wrap-anywhere">{{ fact.value }}</dd>
        </div>
      }
    </dl>
  `,
})
export class TriggerFacts {
  readonly companyId = input.required<string>();
  readonly trigger = input.required<Trigger>();
  /** The reader's principal: "you". */
  readonly reader = input<string | null>(null);

  protected readonly does = computed(() => {
    const t = this.trigger();
    const only = onlyWhenWords(t);
    const hears = hearsWords(t.hears);
    return [
      { name: 'When', value: whenWords(t) },
      ...(only ? [{ name: 'Only when', value: only }] : []),
      ...(hears ? [{ name: 'Goes on', value: hears }] : []),
      ...(t.schedule ? [{ name: 'If it cannot start', value: overlapWords(t.schedule) }] : []),
      { name: 'Limit', value: limitWords(t) },
    ];
  });

  protected readonly who = computed(() => {
    const t = this.trigger();
    const acts = holderNames(t, this.reader());
    const pays =
      t.payer && t.payer.principalId === this.reader() ? 'You' : (t.payer?.name ?? 'Nobody yet');
    const author =
      t.authorPrincipalId === this.reader() ? 'you' : (t.authorName ?? 'a former member');
    return [
      ...(acts === pays
        ? [{ name: 'Acts as and pays', value: acts }]
        : [
            { name: 'Acts as', value: acts },
            { name: 'Pays', value: pays },
          ]),
      { name: 'Sees and decides', value: t.teamName ?? `Only ${author}` },
      { name: 'Results', value: resultWords(t).map(withPeriod).join(' ') },
      {
        name: 'Made by',
        value: `${author === 'you' ? 'You' : (t.authorName ?? 'A former member')}, ${formatDay(t.createdAt)}`,
      },
    ];
  });
}
