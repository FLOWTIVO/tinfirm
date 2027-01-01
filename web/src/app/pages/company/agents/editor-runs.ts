import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import type { AgentRuntime } from '../../../api/generated/models';
import { RUNTIME_LABELS } from '../../../shared/labels';
import { FIELDS } from '../../../shared/place/fields';
import { ROWS } from '../../../shared/place/rows';
import {
  chosenUnavailableText,
  ISOLATION_CHANGE_WARNING,
  isolationOptions,
  showsIsolationChoice,
} from '../../../shared/runner-hosts/isolation-view';
import { TURN_TIME_LIMIT_MAX, TURN_TIME_LIMIT_MIN } from './agent-draft';
import { AgentEditing } from './agent-editing';

const RUNTIMES: readonly AgentRuntime[] = ['CLAUDE_CODE', 'CODEX', 'OPENCODE', 'PI'];

/**
 * The editor's section of how the agent runs: its runtimes with the default one, how long a turn may
 * take, where it runs when its company's hosts differ (ADR-0113), and whether it may remember
 * (ADR-0063) and notify (ADR-0133).
 */
@Component({
  selector: 'app-editor-runs',
  imports: [HlmButton, HlmInput, HlmNativeSelectImports, ...FIELDS, ...ROWS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5 pb-4 lg:pb-0' },
  template: `
    @let d = editing.draft();
    @let errors = editing.errors();
    <div class="flex flex-col gap-1.5" data-field="runtimes">
      <p
        class="text-muted-foreground max-lg:px-4 max-lg:pt-3.5 text-[0.8125rem] font-semibold"
        id="runtimes-title"
      >
        Runtimes its instructions work on
      </p>
      <app-sheet class="max-lg:rounded-none! max-lg:border-x-0! max-lg:border-y">
        <ul class="divide-y" aria-labelledby="runtimes-title" data-testid="runtimes">
          @for (r of runtimes(); track r.runtime) {
            <li class="flex min-h-12 items-center gap-3 px-4" [attr.data-runtime]="r.runtime">
              <app-option
                many
                class="flex-1"
                [heading]="labels[r.runtime]"
                [checked]="r.on"
                (picked)="editing.toggleRuntime(r.runtime, $event)"
              />
              @if (r.default) {
                <span
                  class="bg-primary/10 text-primary inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold"
                  data-testid="default-runtime"
                  >Default</span
                >
              } @else if (r.on) {
                <button
                  hlmBtn
                  variant="ghost"
                  size="sm"
                  type="button"
                  class="text-primary -me-2"
                  [attr.aria-label]="'Make ' + labels[r.runtime] + ' the default'"
                  (click)="editing.makeDefault(r.runtime)"
                >
                  Make default
                </button>
              }
            </li>
          }
        </ul>
      </app-sheet>
      @if (editing.shownSuggestion(); as s) {
        <p
          class="text-muted-foreground max-lg:px-4 text-xs text-pretty"
          data-testid="runtime-reason"
        >
          {{ labels[s.runtime] }} is the default: {{ s.reason }}
        </p>
      }
      @if (errors.runtimes; as message) {
        <p class="text-destructive max-lg:px-4 text-xs" role="alert">{{ message }}</p>
      }
    </div>

    <app-field
      class="max-lg:px-4"
      name="Time limit of a turn, in minutes"
      for="agent-turn-time-limit"
      data-field="turnTimeLimitMinutes"
      hintId="agent-turn-time-limit-hint"
      [hint]="
        'From ' + limitMin + ' to ' + limitMax + '. A stopped turn keeps its work and can go on.'
      "
      [error]="errors.turnTimeLimitMinutes"
    >
      <input
        hlmInput
        id="agent-turn-time-limit"
        class="w-full lg:w-44"
        type="number"
        inputmode="numeric"
        autocomplete="off"
        step="1"
        aria-describedby="agent-turn-time-limit-hint"
        [min]="limitMin"
        [max]="limitMax"
        [placeholder]="defaultLimit() ? 'Default: ' + defaultLimit() : 'Default'"
        [value]="d.turnTimeLimitMinutes"
        [forceInvalid]="!!errors.turnTimeLimitMinutes"
        [attr.aria-invalid]="!!errors.turnTimeLimitMinutes || null"
        (input)="
          editing.patch({ turnTimeLimitMinutes: $any($event.target).value }, 'turnTimeLimitMinutes')
        "
      />
    </app-field>

    @if (isolation(); as iso) {
      <app-field
        class="max-lg:px-4"
        name="Isolation"
        for="agent-isolation-select"
        data-field="isolation"
        data-testid="agent-isolation"
        hint="Where its turns run. A turn never moves to a weaker host by itself: it waits for one of its level."
      >
        <hlm-native-select
          class="max-w-full min-w-0"
          selectId="agent-isolation-select"
          data-testid="agent-isolation-select"
          [value]="d.isolation"
          (valueChange)="editing.patch({ isolation: $any($event) ?? 'AUTOMATIC' })"
        >
          @for (o of iso.options; track o.value) {
            <option hlmNativeSelectOption [value]="o.value">{{ o.label }}</option>
          }
        </hlm-native-select>
        @if (iso.unavailable; as notice) {
          <p class="text-destructive text-xs text-pretty" data-testid="agent-isolation-unavailable">
            {{ notice }}
          </p>
        }
        @if (d.isolation !== iso.saved && d.isolation !== 'AUTOMATIC') {
          <p
            class="text-warning text-xs text-pretty"
            role="status"
            data-testid="agent-isolation-warning"
          >
            {{ isolationWarning }}
          </p>
        }
      </app-field>
    }

    <div class="flex flex-col gap-2 max-lg:px-4">
      <app-switch
        heading="Memory"
        note="People and triggers may turn it on. Each person’s notes are their own."
        inputId="agent-memory-allowed"
        testId="memory-allowed"
        data-field="memoryAllowed"
        [checked]="d.memoryAllowed"
        (picked)="editing.patch({ memoryAllowed: $event })"
      />
      @if (!d.memoryAllowed && editing.before()?.memoryAllowed) {
        <p class="text-muted-foreground text-xs text-pretty" role="status">
          The notes it has stay, and nobody reads or writes them.
        </p>
      }
      <app-switch
        heading="Notifications"
        note="It may notify the person of the conversation, or a trigger’s author or team, and nobody else."
        inputId="agent-notifications-allowed"
        testId="notifications-allowed"
        data-field="notificationsAllowed"
        [checked]="d.notificationsAllowed"
        (picked)="editing.patch({ notificationsAllowed: $event })"
      />
      @if (d.notificationsAllowed) {
        <p class="text-muted-foreground text-xs text-pretty" data-testid="notify-hint">
          Say in its instructions when to use the tool <code class="font-mono">notify</code>. The
          message goes to their inbox and to the channels they have on, such as email.
        </p>
      }
    </div>
  `,
})
export class EditorRuns {
  protected readonly editing = inject(AgentEditing);
  protected readonly labels = RUNTIME_LABELS;
  protected readonly limitMin = TURN_TIME_LIMIT_MIN;
  protected readonly limitMax = TURN_TIME_LIMIT_MAX;
  protected readonly isolationWarning = ISOLATION_CHANGE_WARNING;

  /** In a fixed order, so that a row stays under the finger as it is picked. */
  protected readonly runtimes = computed(() => {
    const on = this.editing.draft().runtimes;
    return RUNTIMES.map((runtime) => ({
      runtime,
      on: on.includes(runtime),
      default: on[0] === runtime,
    }));
  });
  /** The deployment's limit, which an agent without its own takes; known once saved. */
  protected readonly defaultLimit = computed(
    () => this.editing.saved()?.defaultTurnTimeLimitMinutes ?? null,
  );
  /** Chosen only where the hosts report more than one level, or one is chosen. */
  protected readonly isolation = computed(() => {
    const iso = this.editing.saved()?.isolation;
    if (!iso || !showsIsolationChoice(iso)) return null;
    return {
      options: isolationOptions(iso),
      saved: iso.setting,
      unavailable: chosenUnavailableText(iso),
    };
  });
}
