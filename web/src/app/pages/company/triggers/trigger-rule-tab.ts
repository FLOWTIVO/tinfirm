import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBot,
  lucideGauge,
  lucideListFilter,
  lucideMessageSquareText,
  lucidePencil,
  lucideRepeat2,
  lucideSlidersHorizontal,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import { getTriggerSettings } from '../../../api/generated/functions';
import type { Agent, Trigger } from '../../../api/generated/models';
import { settingsDraftOf } from '../../../shared/agent-settings-model';
import { Markdown } from '../../../shared/markdown';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { formatAbsolute, formatDay, Time } from '../../../shared/time';
import { capitalised, plural, withPeriod } from '../../../shared/words';
import { narrowedChanges, narrowedRows } from './trigger-index';
import {
  hearsWords,
  limitWords,
  onlyWhenWords,
  overlapWords,
  resultWords,
  whenWords,
} from './trigger-rule';
import type { EditorSection } from './trigger-sections';

/** A line of the rule, and the section of the editor that changes it. */
interface RuleRow {
  readonly id: string;
  readonly icon: string;
  readonly name: string;
  readonly value: string;
  readonly section: EditorSection;
  /** It opens here in full, rather than in the editor. */
  readonly opens?: Opened;
}

type Opened = 'instruction' | 'results' | 'hears';

/**
 * A trigger's rule, a row for each part of it in words (ADR-0146): what starts it, only when, how it
 * goes on, what the agent does, where the results go, its limits, and what is narrowed for its runs.
 * For whoever may change it each row opens its section of the editor; the instruction and the
 * results open here, in full, with the switch of the team's review.
 */
@Component({
  selector: 'app-trigger-rule-tab',
  imports: [RouterLink, NgIcon, HlmButton, HlmSwitch, Markdown, Time, ...PANEL, ...ROWS],
  providers: [
    provideIcons({
      lucideBot,
      lucideGauge,
      lucideListFilter,
      lucideMessageSquareText,
      lucidePencil,
      lucideRepeat2,
      lucideSlidersHorizontal,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'trigger-rule' },
  template: `
    @let t = trigger();
    <ul class="divide-y border-b">
      @for (row of rows(); track row.id) {
        <li [attr.data-testid]="'rule-' + row.id">
          @if (row.opens; as panel) {
            <button
              type="button"
              app-setting
              wrap
              aria-haspopup="dialog"
              [icon]="row.icon"
              [name]="row.name"
              (click)="open.set(panel)"
            >
              <span settingValue class="line-clamp-3">{{ row.value }}</span>
            </button>
          } @else if (t.rights.edits) {
            <a
              app-setting
              wrap
              [icon]="row.icon"
              [name]="row.name"
              [value]="row.value"
              [routerLink]="['/c', companyId(), 'triggers', t.id, 'edit']"
              [queryParams]="{ section: row.section }"
            ></a>
          } @else {
            <div
              app-setting
              wrap
              [opens]="false"
              [icon]="row.icon"
              [name]="row.name"
              [value]="row.value"
            ></div>
          }
        </li>
      }
    </ul>
    <p
      class="text-muted-foreground px-4 py-4 text-[0.8125rem] leading-[1.125rem] text-pretty @2xl:px-4.5"
      data-testid="trigger-made-by"
    >
      Made by {{ t.authorName ?? 'a former member' }} on {{ made() }}, changed
      <app-time [value]="t.updatedAt" />
    </p>

    <app-panel
      width="wide"
      testId="rule-instruction-panel"
      heading="The agent does"
      [open]="open() === 'instruction'"
      (closed)="open.set(null)"
    >
      <p class="text-muted-foreground pb-2.5 text-sm">
        <a
          class="text-primary font-semibold underline-offset-2 hover:underline"
          [routerLink]="['/c', companyId(), 'agents', t.agentId]"
          >{{ t.agentName ?? 'Its agent' }}</a>, version {{ t.acceptedVersion }}, gets this every
        time it fires:
      </p>
      <app-markdown [text]="t.instruction" />
      @if (t.rights.edits) {
        <a
          panelFoot
          hlmBtn
          variant="outline"
          class="max-md:flex-1"
          [routerLink]="['/c', companyId(), 'triggers', t.id, 'edit']"
          [queryParams]="{ section: 'agent' }"
        >
          <ng-icon name="lucidePencil" aria-hidden="true" />
          Change it
        </a>
      }
    </app-panel>

    <app-panel
      testId="rule-hears-panel"
      heading="It hears other triggers"
      [open]="open() === 'hears'"
      (closed)="open.set(null)"
    >
      <div class="flex flex-col gap-2.5 text-sm" data-testid="trigger-hears">
        <p class="text-pretty">
          What the agents of these triggers comment and push wakes it like a person’s change:
        </p>
        <ul class="divide-y rounded-[14px] border">
          @for (h of t.hears?.triggers ?? []; track h.triggerId) {
            <li class="px-3.5 py-2.5 font-semibold wrap-anywhere">
              @if (h.name) {
                <a
                  class="text-primary underline-offset-2 hover:underline"
                  [routerLink]="['/c', companyId(), 'triggers', h.triggerId]"
                  (click)="open.set(null)"
                  >{{ h.name }}</a
                >
              } @else {
                A trigger you do not see
              }
            </li>
          }
        </ul>
        <p class="text-muted-foreground text-pretty">
          After {{ plural(t.hears?.maxRounds ?? 0, 'round') }} on one issue it waits, and the inbox
          asks whether it goes on.
        </p>
      </div>
      @if (t.rights.edits) {
        <a
          panelFoot
          hlmBtn
          variant="outline"
          class="max-md:flex-1"
          [routerLink]="['/c', companyId(), 'triggers', t.id, 'edit']"
          [queryParams]="{ section: 'when' }"
        >
          <ng-icon name="lucidePencil" aria-hidden="true" />
          Change it
        </a>
      }
    </app-panel>

    <app-panel
      testId="rule-results-panel"
      heading="Results"
      [open]="open() === 'results'"
      (closed)="open.set(null)"
    >
      <div class="flex flex-col gap-4 text-sm" data-testid="trigger-results">
        <div class="flex flex-col gap-1 text-pretty">
          @for (line of results(); track $index) {
            <p>{{ line }}</p>
          }
        </div>
        <label class="flex items-start gap-3" for="trigger-page-review">
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="font-semibold">A person reviews each result first</span>
            <span class="text-muted-foreground text-[0.8125rem]">
              @if (t.teamName) {
                {{ t.teamName }} approves it, or returns it with a note.
              } @else {
                Without a team, {{ t.authorName ?? 'its author' }} reviews it.
              }
            </span>
          </span>
          <hlm-switch
            inputId="trigger-page-review"
            class="mt-0.5"
            [checked]="t.results.review"
            [disabled]="!t.rights.edits || busy()"
            (checkedChange)="reviewChange.emit($event)"
          />
        </label>
      </div>
      @if (t.rights.edits) {
        <a
          panelFoot
          hlmBtn
          variant="outline"
          class="max-md:flex-1"
          [routerLink]="['/c', companyId(), 'triggers', t.id, 'edit']"
          [queryParams]="{ section: 'results' }"
        >
          <ng-icon name="lucidePencil" aria-hidden="true" />
          Change the rest
        </a>
      }
    </app-panel>
  `,
})
export class TriggerRuleTab {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly trigger = input.required<Trigger>();
  /** Its agent, to name what is narrowed; the reader may not see it. */
  readonly agent = input<Agent | null>(null);
  /** Whose account writes the results: "svc-reader with CI bot". */
  readonly writesAs = input('its account');
  readonly busy = input(false);
  /** Turn the team's review of each result on or off. */
  readonly reviewChange = output<boolean>();

  protected readonly plural = plural;
  protected readonly open = signal<Opened | null>(null);
  protected readonly made = computed(() => formatDay(this.trigger().createdAt));

  private readonly settings = resource({
    params: () => ({ companyId: this.companyId(), triggerId: this.trigger().id }),
    loader: ({ params }) => this.api.invoke(getTriggerSettings, params),
  });
  private readonly narrowed = computed(() => {
    if (this.settings.error()) return 'Could not be read';
    const agent = this.agent();
    if (!this.settings.hasValue() || !agent) return '…';
    const settings = this.settings.value();
    const changes = narrowedChanges(
      narrowedRows(settingsDraftOf(settings), agent, settings.widening ?? null, {}),
    );
    return changes.length
      ? `${capitalised(changes.join(', '))}. The rest as the agent`
      : 'Nothing: all as the agent';
  });

  protected readonly results = computed(() => {
    const t = this.trigger();
    const [first, ...rest] = resultWords(t);
    return [t.source === 'TRACKER' ? `${first}, as ${this.writesAs()}` : first, ...rest].map(
      withPeriod,
    );
  });

  protected readonly rows = computed<readonly RuleRow[]>(() => {
    const t = this.trigger();
    const next = t.schedule?.nextRunAt;
    const only = onlyWhenWords(t);
    const channels = (t.channels ?? []).map(
      (c) =>
        `#${c.name ?? c.channelId}${c.default ? ' (its default)' : ''}${c.state === 'UNAVAILABLE' ? ' (the bot cannot use it now)' : ''}`,
    );
    const goesOn =
      t.source === 'TRACKER'
        ? [t.repeat === 'ONCE' ? 'Once per issue' : 'Every time', hearsWords(t.hears)]
            .filter(Boolean)
            .join('. ')
        : t.schedule
          ? overlapWords(t.schedule)
          : '';
    const when = (row: Omit<RuleRow, 'section'>): RuleRow => ({ ...row, section: 'when' });
    return [
      when({
        id: 'when',
        icon: 'lucideZap',
        name: 'When',
        value: whenWords(t) + (next ? `. Next: ${formatAbsolute(next)}` : ''),
      }),
      ...(channels.length
        ? [
            when({
              id: 'channels',
              icon: 'lucideListFilter',
              name: 'Channels',
              value: channels.join(', '),
            }),
          ]
        : []),
      ...(t.source === 'TRACKER' || only
        ? [
            when({
              id: 'only-when',
              icon: 'lucideListFilter',
              name: 'Only when',
              value: only || 'No conditions: every such event fires it',
            }),
          ]
        : []),
      ...(goesOn
        ? [
            when({
              id: 'goes-on',
              icon: 'lucideRepeat2',
              name: t.schedule ? 'If it cannot start' : 'Goes on with the same issue',
              value: goesOn,
              opens: t.hears?.triggers.length ? 'hears' : undefined,
            }),
          ]
        : []),
      {
        id: 'instruction',
        icon: 'lucideBot',
        name: 'The agent does',
        value: `${t.agentName ?? 'Its agent'}, version ${t.acceptedVersion}: ${t.instruction.trim()}`,
        section: 'agent',
        opens: 'instruction',
      },
      {
        id: 'results',
        icon: 'lucideMessageSquareText',
        name: 'Results',
        value: resultWords(t).map(withPeriod).join(' '),
        section: 'results',
        opens: 'results',
      },
      {
        id: 'limits',
        icon: 'lucideGauge',
        name: 'Limits',
        value: limitWords(t),
        section: 'results',
      },
      {
        id: 'narrowed',
        icon: 'lucideSlidersHorizontal',
        name: 'Narrowed for its runs',
        value: this.narrowed(),
        section: 'settings',
      },
    ];
  });
}
