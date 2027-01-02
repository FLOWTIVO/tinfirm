import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCalendarClock,
  lucideMessageSquare,
  lucideRss,
  lucideWebhook,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import type { ExternalSystem, TriggerSource } from '../../../api/generated/models';
import { SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { Segmented } from '../../../shared/segmented';
import { TriggerChannelsField } from './trigger-channels-field';
import { TriggerConditionsField } from './trigger-conditions-field';
import { TriggerDeliveryFields } from './trigger-delivery-fields';
import { subjectFor, type TriggerDraft, withSource } from './trigger-draft';
import { TriggerEventsField } from './trigger-events-field';
import { TriggerHearsField } from './trigger-hears-field';
import {
  eventsFor,
  REPEAT_CHOICES,
  scopeHint,
  SOURCE_LABELS,
  sourceKinds,
  SUBJECT_LABELS,
  subjectsFor,
} from './trigger-labels';
import { TriggerScheduleFields } from './trigger-schedule-fields';
import { TriggerSourceRows } from './trigger-source-rows';
import { SOURCE_ICONS } from './trigger-state';

const NO_SYSTEM: Record<string, string> = {
  TRACKER:
    'No Jira, Linear, GitHub, GitLab or Bitbucket system is set up in this company yet. An admin adds one under Systems.',
  CHANNEL:
    'No Slack or Teams system is set up in this company yet. An admin adds one under Systems.',
  WEBHOOK: 'No webhook is set up in this company yet. An admin registers one under Systems.',
  FEED: 'No feed is set up in this company yet. An admin registers one under Systems.',
};

const SYSTEM_NAMES: Record<Exclude<TriggerSource, 'SCHEDULE'>, string> = {
  TRACKER: 'System',
  CHANNEL: 'Chat',
  WEBHOOK: 'Webhook',
  FEED: 'Feed',
};

/**
 * "When" of the trigger editor (plan §4.5, step 1): what starts it and the system of the company it
 * belongs to, which a change keeps; then what fits that source. A tracker: where, what happens, what
 * must hold, how often, and which other triggers it hears. A chat: its channels. A webhook or a
 * feed: what must stand in a delivery. A schedule: when.
 */
@Component({
  selector: 'app-trigger-when-fields',
  imports: [
    HlmInput,
    HlmNativeSelectImports,
    Segmented,
    TriggerChannelsField,
    TriggerConditionsField,
    TriggerDeliveryFields,
    TriggerEventsField,
    TriggerHearsField,
    TriggerScheduleFields,
    TriggerSourceRows,
    ...FIELDS,
    ...PANEL,
  ],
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
  host: { class: '@container flex flex-col gap-5' },
  template: `
    @let d = draft();
    <app-field
      name="It starts when"
      labelId="trigger-source-label"
      [hint]="
        fixed() ? 'What starts a trigger stays. For another start, make another trigger.' : ''
      "
    >
      <button
        app-pick
        id="trigger-source"
        aria-labelledby="trigger-source-label trigger-source"
        [icon]="icons[d.source]"
        [value]="labels[d.source]"
        [disabled]="fixed()"
        (click)="picking.set(true)"
      ></button>
    </app-field>
    @if (!fixed()) {
      <app-panel
        bare
        testId="source-panel"
        heading="It starts when"
        [open]="picking()"
        (closed)="picking.set(false)"
      >
        <app-trigger-source-rows class="pb-2" (picked)="setSource($event)" />
      </app-panel>
    }

    @if (d.source !== 'SCHEDULE') {
      <div class="grid min-w-0 items-start gap-5 @lg:grid-cols-2 @lg:gap-3">
        <app-field
          [for]="fixed() ? '' : 'trigger-system'"
          [name]="systemNames[d.source]"
          [class.@lg:col-span-2]="d.source !== 'TRACKER' || !d.systemId"
        >
          @if (fixed()) {
            <p
              class="bg-muted/60 flex min-h-11 items-center rounded-[14px] border px-3.5 text-sm md:min-h-9"
              data-testid="fixed-system"
            >
              {{ system()?.name ?? 'Its system' }}
            </p>
          } @else {
            <hlm-native-select
              class="w-full"
              selectId="trigger-system"
              [value]="d.systemId ?? ''"
              (valueChange)="setSystem($event ?? '')"
            >
              <option hlmNativeSelectOption value="">Pick one</option>
              @for (s of sourceSystems(); track s.id) {
                <option hlmNativeSelectOption [value]="s.id" [selected]="s.id === d.systemId">
                  {{ s.name }}{{ s.name === kindLabels[s.kind] ? '' : ' · ' + kindLabels[s.kind] }}
                </option>
              }
            </hlm-native-select>
            @if (sourceSystems().length === 0) {
              <p class="text-muted-foreground text-xs text-pretty" data-testid="no-trackers">
                {{ noSystem[d.source] }}
              </p>
            }
          }
        </app-field>
        @if (d.source === 'TRACKER' && d.systemId) {
          @let where = scope();
          <app-field
            for="trigger-scope"
            hintId="trigger-scope-hint"
            [name]="where.label"
            [hint]="where.hint"
          >
            <input
              hlmInput
              id="trigger-scope"
              autocomplete="off"
              spellcheck="false"
              maxlength="140"
              aria-describedby="trigger-scope-hint"
              [placeholder]="where.placeholder"
              [value]="d.scope"
              (input)="patch({ scope: $any($event.target).value })"
            />
          </app-field>
        }
      </div>
    }

    @switch (d.source) {
      @case ('CHANNEL') {
        @if (d.systemId; as systemId) {
          <app-trigger-channels-field
            [systemId]="systemId"
            [authorPrincipalId]="author()"
            [draft]="d.channels"
            (draftChange)="patch({ channels: $event })"
          />
        }
      }
      @case ('SCHEDULE') {
        <app-trigger-schedule-fields
          [schedule]="d.schedule"
          (scheduleChange)="patch({ schedule: $event })"
        />
      }
      @case ('TRACKER') {
        @if (d.systemId) {
          @let kind = system()?.kind;
          @if (subjects().length > 1) {
            <app-field for="trigger-subject" name="On">
              <hlm-native-select
                selectId="trigger-subject"
                [value]="d.subject"
                (valueChange)="patch({ subject: $any($event) })"
              >
                @for (s of subjects(); track s) {
                  <option hlmNativeSelectOption [value]="s">{{ subjectLabels[s] }}</option>
                }
              </hlm-native-select>
            </app-field>
          }
          <app-trigger-events-field
            [kind]="kind"
            [events]="d.events"
            (eventsChange)="patch({ events: $event })"
          />
          <app-trigger-conditions-field
            [kind]="kind"
            [conditions]="d.conditions"
            (conditionsChange)="patch({ conditions: $event })"
          />
          <app-field name="How often" labelId="trigger-repeat-label" [hint]="repeatHint()">
            <app-segmented
              class="self-start"
              inputId="trigger-repeat"
              labelledBy="trigger-repeat-label"
              [options]="repeatChoices"
              [value]="d.repeat"
              (valueChange)="patch({ repeat: $any($event) })"
            />
          </app-field>
          <app-trigger-hears-field
            [draft]="d.hears"
            [triggerId]="triggerId()"
            [firesOnce]="d.repeat === 'ONCE'"
            (draftChange)="patch({ hears: $event })"
          />
        }
      }
      @default {
        @if (d.systemId) {
          <app-trigger-delivery-fields [(draft)]="draft" />
        }
      }
    }
  `,
})
export class TriggerWhenFields {
  readonly draft = model.required<TriggerDraft>();
  /** The company's systems; those its source may belong to are offered. */
  readonly systems = input<readonly ExternalSystem[]>([]);
  /** A change: the source and its system are fixed. */
  readonly fixed = input(false);
  /** The trigger being changed; null for a new one. */
  readonly triggerId = input<string | null>(null);
  /** The trigger's author when someone else (an admin) edits it: the channels they see. */
  readonly author = input<string | null>(null);

  protected readonly picking = signal(false);
  protected readonly labels = SOURCE_LABELS;
  protected readonly icons = SOURCE_ICONS;
  protected readonly systemNames = SYSTEM_NAMES;
  protected readonly kindLabels = SYSTEM_KIND_LABELS;
  protected readonly subjectLabels = SUBJECT_LABELS;
  protected readonly repeatChoices = REPEAT_CHOICES;
  protected readonly noSystem = NO_SYSTEM;

  /** The company systems the source may belong to. */
  protected readonly sourceSystems = computed(() => {
    const kinds = sourceKinds(this.draft().source);
    return this.systems().filter((s) => !s.personal && kinds.includes(s.kind));
  });
  protected readonly system = computed(() =>
    this.systems().find((s) => s.id === this.draft().systemId),
  );
  protected readonly subjects = computed(() => subjectsFor(this.system()?.kind));
  protected readonly scope = computed(() => scopeHint(this.system()?.kind));
  protected readonly repeatHint = computed(
    () => REPEAT_CHOICES.find((choice) => choice.value === this.draft().repeat)?.detail ?? '',
  );

  protected patch(change: Partial<TriggerDraft>): void {
    this.draft.update((d) => ({ ...d, ...change }));
  }

  protected setSource(source: TriggerSource): void {
    this.picking.set(false);
    this.draft.update((d) => withSource(d, source));
  }

  protected setSystem(id: string): void {
    const kind = this.systems().find((s) => s.id === id)?.kind;
    const allowed = eventsFor(kind);
    this.draft.update((d) => {
      const events = d.events.filter((e) => allowed.includes(e.event));
      return {
        ...d,
        systemId: id || null,
        subject: subjectFor(kind, d.subject),
        events: events.length ? events : [{ event: allowed[0], value: '' }],
      };
    });
  }
}
