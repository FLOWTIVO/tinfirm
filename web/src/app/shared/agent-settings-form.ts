import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideClock, lucideInfo, lucideServer } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { HlmInput } from '@spartan-ng/helm/input';
import type {
  Agent,
  AgentEffort,
  AgentRepository,
  AgentToolMode,
  AgentWidening,
  ModelHosting,
  ModelSubscription,
  SystemKind,
} from '../api/generated/models';
import {
  ALL_PRICED,
  askOnEveryWrite,
  modelChoices,
  effectOfPick,
  type OwnServerOption,
  ownServerTools,
  ownToolMode,
  OWN_TOOL_CHOICES,
  payerOptions,
  payerValue,
  runtimeOf,
  runtimeOptions,
  type SettingsDraft,
  type SettingsErrorAt,
  settingsErrorAt,
  type SettingsErrors,
  type SettingsOwnServer,
  type SettingsOwnTool,
  type SettingsSystemRow,
  type SettingsToolChoice,
  type SettingsToolRow,
  settingsSystemRows,
  subscriptionGone,
  systemSummary,
  toolChoice,
  toolChoices,
  withPayer,
  type WithoutPrice,
  withToolChoice,
} from './agent-settings-model';
import {
  ACCESS_LABELS,
  EFFORT_LABELS,
  RUNTIME_LABELS,
  SYSTEM_KIND_LABELS,
  TOOL_EFFECT_LABELS,
} from './labels';
import { Choice } from './place/choice';
import { Segmented } from './segmented';
import { SECURITY_LEVEL_HINTS, SECURITY_LEVEL_LABELS } from './security-levels';
import { capitalised } from './words';

/** The parts of the agent the form needs. */
export type SettingsAgent = Pick<
  Agent,
  'name' | 'runtimes' | 'systems' | 'repositories' | 'memoryAllowed'
> &
  Partial<Pick<Agent, 'skills' | 'securityLevel'>>;

const EFFORTS: readonly AgentEffort[] = ['DEFAULT', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH', 'MAX'];

/** Trackers, whose projects a conversation may start in. */
const PROJECT_KINDS: ReadonlySet<SystemKind> = new Set<SystemKind>([
  'JIRA_DC',
  'JIRA_CLOUD',
  'GITHUB',
  'GITLAB',
  'LINEAR',
  'BITBUCKET_CLOUD',
  'BITBUCKET_DC',
]);

/** Whose settings these are: a person's own, or a trigger's (package 4). */
export type SettingsSubject = 'person' | 'trigger';

interface Words {
  readonly you: string;
  readonly yourBudget: string;
  readonly ownServers: string;
  readonly fixed: string;
  readonly nextTurn: string;
  readonly payerHelp: string;
  readonly budgetNeedsModel: string;
  readonly systemOff: string;
  readonly openConversations: string;
  readonly budgetWas: string;
  readonly pending: (version: number | string) => string;
  /** What memory does, after the agent's name (ADR-0063). */
  readonly memory: string;
  readonly memoryOn: string;
  /** What automatic retries do, after "A turn of" (ADR-0073). */
  readonly autoRetry: string;
  readonly autoRetryOn: string;
  readonly skillOff: string;
}

const WORDS: Record<SettingsSubject, Words> = {
  person: {
    you: 'you',
    yourBudget: 'Your budget',
    ownServers: 'Your own MCP servers',
    fixed:
      'Fixed when a conversation starts: your open conversations keep the ones they started with.',
    nextTurn: 'Saved changes reach your open conversations too, from their next turn.',
    payerHelp:
      'Your budget pays through the company’s model gateway. A subscription of yours pays only on its host.',
    budgetNeedsModel:
      'Your budget pays through the company’s model gateway, so a model is required.',
    systemOff: 'Off for your conversations',
    openConversations: 'Open conversations',
    budgetWas: 'your budget',
    pending: (v) => `yours after you accept version ${v}`,
    memory:
      'keeps short notes of what it learns in your conversations: how you work, your repositories, your systems. Only you see them, and only your conversations read them.',
    memoryOn: 'Remember across your conversations',
    autoRetry: 'your conversations',
    autoRetryOn: 'Retry your failed turns by themselves',
    skillOff: 'Off for your conversations',
  },
  trigger: {
    you: 'the trigger',
    yourBudget: 'The payer’s budget',
    ownServers: 'Your own MCP servers',
    fixed:
      'Fixed when a conversation starts: the trigger’s open conversations keep the ones they started with.',
    nextTurn: 'Saved changes reach the trigger’s open conversations too, from their next turn.',
    payerHelp:
      'A budget pays through the company’s model gateway. A subscription pays only on its host.',
    budgetNeedsModel: 'A budget pays through the company’s model gateway, so a model is required.',
    systemOff: 'Off for the trigger’s conversations',
    openConversations: 'The trigger’s open conversations',
    budgetWas: 'the payer’s budget',
    pending: (v) => `after you accept version ${v}`,
    memory:
      'keeps short notes for the trigger’s later conversations. Each note waits for the trigger’s team to accept it before any conversation reads it.',
    memoryOn: 'Remember across the trigger’s conversations',
    autoRetry: 'the trigger’s conversations',
    autoRetryOn: 'Retry the trigger’s failed turns by themselves',
    skillOff: 'Off for the trigger’s conversations',
  },
};

let nextId = 0;

/** The parts of the settings, each of which a page may show alone. */
export type SettingsPart =
  | 'model'
  | 'payer'
  | 'instructions'
  | 'systems'
  | 'skills'
  | 'start'
  | 'servers'
  | 'memory'
  | 'retries';

/**
 * The settings of one agent (plan §4.4), shared by the agent's page and the trigger editor
 * (`subject="trigger"`), which show one `part` of them at a time, or all as sheets. Who pays and
 * the runtime, which open conversations keep from their start; the rest applies from each
 * conversation's next turn: the model and effort; added instructions (a person's only: a trigger
 * has its own instruction); each of the agent's systems on or off and its tools, each as the agent
 * says, asking first, or off (never "Allowed" where the agent asks: settings narrow, I4); the
 * agent's skills, each on or off (ADR-0064); the repositories and projects a conversation starts
 * with; one's own MCP servers with each tool "Allowed" or "Asks first"; memory and retries. What a
 * version not accepted yet adds is shown, disabled. It edits `draft` only; the page saves it and
 * maps a failed save to `errors`.
 */
@Component({
  selector: 'app-agent-settings-form',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSwitch,
    HlmTextarea,
    Segmented,
    Choice,
    NgTemplateOutlet,
  ],
  providers: [provideIcons({ lucideChevronDown, lucideClock, lucideInfo, lucideServer })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5', 'data-testid': 'agent-settings-form' },
  template: `
    @let d = draft();
    @let w = words();
    @let a = agent();
    @let was = saved();
    <fieldset class="m-0 flex min-w-0 flex-col gap-5 border-0 p-0" [disabled]="disabled()">
      @if (shows('payer')) {
        <!-- Fixed when a conversation starts. -->
        <section [class]="frame()" [attr.aria-labelledby]="part() ? null : id + '-start'">
          @if (!part()) {
            <div
              role="heading"
              [class]="title"
              [attr.aria-level]="headingLevel()"
              [id]="id + '-start'"
            >
              Who pays and runtime
            </div>
          }
          <div class="flex min-w-0 flex-col gap-2" data-field="payer">
            <div class="text-sm font-semibold" [id]="id + '-payer-label'">Who pays</div>
            <div
              class="flex w-full min-w-0 flex-col gap-2"
              role="radiogroup"
              [attr.aria-labelledby]="id + '-payer-label'"
            >
              @for (option of payers(); track option.value) {
                <label
                  class="has-checked:border-primary has-focus-visible:ring-ring/50 flex min-h-13 cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-2.5 has-disabled:cursor-not-allowed has-disabled:opacity-70 has-focus-visible:ring-3"
                  [attr.data-payer]="option.value"
                >
                  <input
                    type="radio"
                    class="accent-primary mt-0.5 size-4.5 shrink-0"
                    [name]="id + '-payer'"
                    [value]="option.value"
                    [checked]="payer() === option.value"
                    [disabled]="disabled() || option.disabled"
                    (change)="setPayer(option.value)"
                  />
                  <span class="flex min-w-0 flex-col">
                    <span class="text-sm font-semibold">{{ option.label }}</span>
                    @if (option.detail) {
                      <span class="text-muted-foreground text-[0.8125rem] wrap-anywhere">{{
                        option.detail
                      }}</span>
                    }
                  </span>
                </label>
              }
              @if (payerWas(); as text) {
                <span [class]="hint" data-testid="payer-was">was {{ text }}</span>
              }
            </div>
            <p [class]="hint">{{ w.payerHelp }}</p>
            @if (gone()) {
              <p
                class="text-warning flex items-start gap-1.5 text-xs"
                data-testid="subscription-gone"
              >
                <ng-icon name="lucideClock" size="14" class="mt-px shrink-0" aria-hidden="true" />
                The subscription in these settings cannot pay now: new conversations are refused
                until you pick another, or your budget.
              </p>
            }
            @if (!allowSubscriptions()) {
              <p [class]="hint" data-testid="subscriptions-note">
                {{ subscriptionsNote() ?? 'A subscription can pay only when you are the payer.' }}
              </p>
            }
            @if (errors().payer; as message) {
              <p class="text-destructive text-sm" role="alert" data-error="payer">{{ message }}</p>
            }
          </div>
          <div class="flex min-w-0 flex-col gap-2" data-field="runtime">
            <div class="text-sm font-semibold" [id]="id + '-runtime-label'">Runtime</div>
            @if (a.runtimes.length > 1) {
              <app-segmented
                class="self-start"
                [inputId]="id + '-runtime-choice'"
                [labelledBy]="id + '-runtime-label'"
                [options]="runtimes()"
                [value]="runtime()"
                [disabled]="disabled()"
                (valueChange)="setRuntime($event)"
              />
            } @else {
              <p class="text-sm" data-testid="only-runtime">
                {{ runtimeLabels[runtime()] }}
                <span class="text-muted-foreground">· {{ a.name }}’s only runtime</span>
              </p>
            }
            @if (errors().runtime; as message) {
              <p class="text-destructive text-sm" role="alert" data-error="runtime">
                {{ message }}
              </p>
            }
          </div>
          <p [class]="hint" data-testid="fixed-note">{{ w.fixed }}</p>
        </section>
      }

      @if (shows('model')) {
        <!-- From each open conversation's next turn, like all that follows. -->
        <section [class]="frame()" [attr.aria-labelledby]="part() ? null : id + '-turn'">
          @if (!part()) {
            <div
              role="heading"
              [class]="title"
              [attr.aria-level]="headingLevel()"
              [id]="id + '-turn'"
            >
              Model
            </div>
          }
          <div class="flex min-w-0 flex-col gap-1.5" data-field="model">
            <label class="text-sm font-semibold" [for]="id + '-model'">Model</label>
            <hlm-native-select
              class="w-full"
              [selectId]="id + '-model'"
              [value]="d.model"
              [disabled]="disabled() || modelsUnavailable() !== null"
              (valueChange)="patch({ model: $event ?? '' })"
            >
              @if (d.modelAccess === 'SUBSCRIPTION') {
                <option hlmNativeSelectOption value="">The runtime’s default</option>
              } @else {
                <option hlmNativeSelectOption value="" disabled>Choose a model</option>
              }
              @for (m of models(); track m.value) {
                <option hlmNativeSelectOption [value]="m.value">{{ m.label }}</option>
              }
            </hlm-native-select>
            @if (was && was.model !== d.model) {
              <span [class]="hint" data-testid="model-was"
                >was
                @if (was.model) {
                  <span class="font-mono">{{ was.model }}</span>
                } @else {
                  the runtime’s default
                }
              </span>
            }
            <p [class]="hint">
              Among the models your model access allows.
              @if (d.modelAccess !== 'SUBSCRIPTION') {
                {{ w.budgetNeedsModel }}
              }
            </p>
            @if (levelNote(); as note) {
              <p class="flex items-start gap-1.5" [class]="hint" data-testid="model-level-note">
                <ng-icon name="lucideInfo" size="14" class="mt-0.5 shrink-0" aria-hidden="true" />
                {{ note }}
              </p>
            }
            @if (modelsUnavailable(); as reason) {
              <p class="flex items-start gap-1.5" [class]="hint" data-testid="models-unavailable">
                <ng-icon name="lucideInfo" size="14" class="mt-0.5 shrink-0" aria-hidden="true" />
                {{ reason }}
              </p>
            }
            @if (errors().model; as message) {
              <p class="text-destructive text-sm" role="alert" data-error="model">{{ message }}</p>
            }
          </div>
          <div class="flex min-w-0 flex-col gap-1.5" data-field="effort">
            <label class="text-sm font-semibold" [for]="id + '-effort'">Effort</label>
            <hlm-native-select
              class="w-full"
              [selectId]="id + '-effort'"
              [value]="d.effort"
              [disabled]="disabled()"
              (valueChange)="patch({ effort: $any($event) || 'DEFAULT' })"
            >
              @for (e of efforts; track e) {
                <option hlmNativeSelectOption [value]="e">{{ effortLabels[e] }}</option>
              }
            </hlm-native-select>
            @if (was && was.effort !== d.effort) {
              <span [class]="hint" data-testid="effort-was"
                >was
                {{
                  was.effort === 'DEFAULT' ? 'the runtime’s default' : effortLabels[was.effort]
                }}</span
              >
            }
            <p [class]="hint">How much the runtime thinks before it acts.</p>
          </div>
          <p [class]="hint" data-testid="next-turn">{{ w.nextTurn }}</p>
        </section>
      }

      @if (subject() === 'person' && shows('instructions')) {
        <section [class]="frame()" data-field="instructions">
          <div class="flex min-w-0 flex-col gap-1.5">
            <label class="text-sm font-semibold" [for]="id + '-instructions'">{{
              part() ? 'Added after its own instructions' : 'Added instructions'
            }}</label>
            <textarea
              hlmTextarea
              rows="5"
              class="min-h-32 w-full [field-sizing:content]"
              [id]="id + '-instructions'"
              [value]="d.instructions"
              [attr.aria-describedby]="id + '-instructions-help'"
              placeholder="Answer in German. Keep briefs under a page."
              (input)="patch({ instructions: $any($event.target).value })"
            ></textarea>
            <p [class]="hint" [id]="id + '-instructions-help'">{{ w.nextTurn }}</p>
          </div>
        </section>
      }

      @if (shows('systems')) {
        <!-- What the agent may do, narrowed. -->
        <section
          data-field="systems"
          [class]="frame()"
          [attr.aria-labelledby]="part() ? null : id + '-tools'"
        >
          @if (!part()) {
            <div
              role="heading"
              [class]="title"
              [attr.aria-level]="headingLevel()"
              [id]="id + '-tools'"
            >
              Systems and tools
            </div>
          }
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p class="min-w-0 flex-[1_1_12rem]" [class]="hint">
              You can only make it stricter. {{ w.openConversations }} take this at their next turn.
            </p>
            @if (askEveryWriteShown() && systemRows().length > 0) {
              <button
                hlmBtn
                variant="outline"
                size="sm"
                type="button"
                class="shrink-0"
                data-testid="settings-ask-every-write"
                [disabled]="disabled() || !askEveryWriteChanges()"
                (click)="askEveryWrite()"
              >
                Ask before every write
              </button>
            }
          </div>
          <div class="divide-y border-y">
            @for (s of systemRows(); track s.systemId) {
              @let off = d.systemsOff.includes(s.systemId);
              @let open = isOpen(s.systemId, $first) && !off && s.tools.length > 0;
              <div
                class="min-w-0"
                role="group"
                [attr.aria-labelledby]="id + '-sys-' + s.systemId"
                [attr.data-system]="s.systemId"
              >
                <div class="flex min-h-14 items-center gap-3 py-2">
                  <ng-template #named>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="text-[0.9375rem] leading-5">
                        <span class="font-semibold" [id]="id + '-sys-' + s.systemId">{{
                          s.name
                        }}</span>
                        @if (kindLabel(s); as kind) {
                          <span class="text-muted-foreground ms-1.5 text-[0.8125rem]">{{
                            kind
                          }}</span>
                        }
                      </span>
                      <span [class]="hint" data-summary>{{ summaryOf(s, off) }}</span>
                    </span>
                  </ng-template>
                  @if (s.tools.length > 0) {
                    <button
                      type="button"
                      class="focus-visible:ring-ring/50 flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg text-start outline-none focus-visible:ring-3 disabled:cursor-default"
                      [attr.aria-expanded]="open"
                      [attr.aria-controls]="open ? id + '-tools-' + s.systemId : null"
                      [attr.data-testid]="'system-expand-' + s.systemId"
                      [disabled]="off"
                      (click)="toggleOpen(s.systemId, $first)"
                    >
                      <ng-container [ngTemplateOutlet]="named" />
                      @if (!off) {
                        <ng-icon
                          name="lucideChevronDown"
                          class="text-muted-foreground shrink-0 transition-transform motion-reduce:transition-none"
                          [class.rotate-180]="open"
                          aria-hidden="true"
                        />
                      }
                    </button>
                  } @else {
                    <ng-container [ngTemplateOutlet]="named" />
                  }
                  <hlm-switch
                    [checked]="!off"
                    [disabled]="disabled() || s.pending"
                    [attr.data-testid]="'system-switch-' + s.systemId"
                    [aria-label]="(off ? 'Switch on ' : 'Switch off ') + s.name"
                    (checkedChange)="toggleSystem(s.systemId, $event)"
                  />
                </div>
                @if (open) {
                  <ul
                    class="m-0 list-none divide-y border-t p-0 ps-4"
                    [id]="id + '-tools-' + s.systemId"
                  >
                    @for (t of s.tools; track t.name) {
                      @let choice = choiceOf(t);
                      <li
                        class="flex min-h-14 min-w-0 items-center gap-3 py-2"
                        [attr.data-tool]="t.name"
                        [attr.data-agent-mode]="t.agentMode"
                        [attr.data-choice]="choice"
                      >
                        <span class="flex min-w-0 flex-1 flex-col">
                          <span class="text-sm leading-5 font-medium wrap-anywhere">{{
                            t.title
                          }}</span>
                          <span [class]="hint"
                            >{{ toolLine(t) }}
                            @if (choice !== '' && !t.pending) {
                              <span data-testid="narrowed">· {{ narrowedText(choice) }}</span>
                            }
                          </span>
                        </span>
                        <app-choice
                          [inputId]="id + '-tool-' + s.systemId + '-' + t.name"
                          [label]="t.title + ' on ' + s.name"
                          [options]="choicesOf(t, choice)"
                          [value]="choice"
                          [disabled]="disabled() || t.pending"
                          (valueChange)="setTool(s.systemId, t.name, $any($event))"
                        />
                      </li>
                    }
                  </ul>
                }
                @if (pointedAt('system', s.systemId); as message) {
                  <p
                    class="text-destructive border-t py-2 text-sm"
                    role="alert"
                    data-error-at
                    data-error="systems"
                  >
                    {{ message }}
                  </p>
                }
              </div>
            } @empty {
              <p class="text-muted-foreground py-3 text-sm">{{ a.name }} uses no system.</p>
            }
          </div>
          @if (errors().systems ?? pointedAt('section'); as message) {
            <p class="text-destructive text-sm" role="alert" data-error="systems">{{ message }}</p>
          }
        </section>
      }

      @if (skills().length > 0 && shows('skills')) {
        <!-- The agent's know-how, each switched on or off (ADR-0064). -->
        <section
          data-testid="settings-skills"
          [class]="frame()"
          [attr.aria-labelledby]="part() ? null : id + '-skills'"
        >
          @if (!part()) {
            <div
              role="heading"
              [class]="title"
              [attr.aria-level]="headingLevel()"
              [id]="id + '-skills'"
            >
              Skills
            </div>
          }
          <ul class="m-0 flex list-none flex-col divide-y p-0" data-field="skills">
            @for (k of skills(); track k.skillId) {
              @let off = d.skillsOff.includes(k.skillId);
              <li
                class="flex min-h-14 min-w-0 items-center gap-3 py-2"
                [attr.data-skill]="k.skillId"
              >
                <div class="flex min-w-0 flex-1 flex-col">
                  <span class="min-w-0 text-[0.9375rem] leading-5">
                    <span class="font-semibold" [id]="id + '-skill-' + k.skillId">{{
                      k.name
                    }}</span>
                    <span class="text-muted-foreground ms-1.5 font-mono text-xs"
                      >v{{ k.version }}</span
                    >
                  </span>
                  <span [class]="hint">{{ k.description }}</span>
                  @if (off) {
                    <span [class]="hint" data-summary>{{ w.skillOff }}</span>
                  }
                </div>
                <hlm-switch
                  [checked]="!off"
                  [disabled]="disabled()"
                  [attr.data-testid]="'skill-switch-' + k.skillId"
                  [aria-label]="(off ? 'Switch on ' : 'Switch off ') + k.name"
                  (checkedChange)="toggleSkill(k.skillId, $event)"
                />
              </li>
            }
          </ul>
          <p [class]="hint">
            It reads a skill when a task fits. {{ w.openConversations }} take this at their next
            turn.
          </p>
          @if (errors().skills; as message) {
            <p class="text-destructive text-sm" role="alert" data-error="skills">{{ message }}</p>
          }
        </section>
      }

      @if (startsSomewhere() && shows('start')) {
        <section [class]="frame()" [attr.aria-labelledby]="part() ? null : id + '-where'">
          @if (!part()) {
            <div
              role="heading"
              [class]="title"
              [attr.aria-level]="headingLevel()"
              [id]="id + '-where'"
            >
              Repositories and projects
            </div>
          }
          @if (a.repositories.length > 0) {
            <div class="flex min-w-0 flex-col gap-1.5" data-field="repositories">
              <div class="text-sm font-semibold" [id]="id + '-repositories-label'">
                Repositories
              </div>
              <div
                class="flex w-full min-w-0 flex-col divide-y"
                role="group"
                [attr.aria-labelledby]="id + '-repositories-label'"
              >
                @for (r of a.repositories; track r.repositoryId) {
                  @let pending = repositoryPending(r);
                  <label
                    class="flex min-h-12 min-w-0 cursor-pointer items-center gap-3 py-1.5 has-disabled:cursor-not-allowed"
                    [attr.data-repository]="r.repositoryId"
                  >
                    <input
                      type="checkbox"
                      class="accent-primary size-4.5 shrink-0"
                      [checked]="d.defaultRepositoryIds.includes(r.repositoryId)"
                      [disabled]="disabled() || pending === 'new'"
                      (change)="toggleRepository(r.repositoryId, $any($event.target).checked)"
                    />
                    <span class="flex min-w-0 flex-col">
                      <span class="truncate font-mono text-[0.8125rem]">{{ r.name }}</span>
                      <span [class]="hint">{{ repositoryAccess(r, pending) }}</span>
                    </span>
                  </label>
                }
              </div>
              <p [class]="hint">
                A new conversation’s workspace. None picked: every repository of {{ a.name }}.
              </p>
              @if (errors().repositories; as message) {
                <p class="text-destructive text-sm" role="alert" data-error="repositories">
                  {{ message }}
                </p>
              }
            </div>
          }
          @if (projectSystems().length > 0) {
            <div class="flex min-w-0 flex-col gap-3" data-field="projects">
              @for (s of projectSystems(); track s.systemId) {
                <div class="flex min-w-0 flex-col gap-1.5">
                  <label class="text-sm font-semibold" [for]="id + '-projects-' + s.systemId"
                    >Projects in {{ s.name }}</label
                  >
                  <input
                    hlmInput
                    class="w-full font-mono"
                    autocomplete="off"
                    [id]="id + '-projects-' + s.systemId"
                    [value]="projectsText(s.systemId)"
                    [placeholder]="projectsExample(s.kind)"
                    (change)="setProjects(s.systemId, $any($event.target).value)"
                  />
                </div>
              }
              <p [class]="hint">Where a new conversation looks first. Separate them with commas.</p>
            </div>
          }
        </section>
      }

      @if (shows('servers')) {
        <section [class]="frame()" data-field="own-servers">
          @if (!part()) {
            <div role="heading" [class]="title" [attr.aria-level]="headingLevel()">
              {{ w.ownServers }}
            </div>
          }
          <p [class]="hint">
            Add an MCP server of your own: only you see it, and its tools act with your account.
          </p>
          @if (!ownServersAllowed()) {
            <p [class]="hint" data-testid="own-servers-not-allowed">
              {{ ownServersNote() ?? 'Your own MCP servers cannot be added here.' }}
            </p>
          } @else {
            <div class="divide-y border-y empty:hidden">
              @for (o of ownServers(); track o.system.id) {
                @let added = ownServerOf(o.system.id);
                <div
                  class="min-w-0"
                  role="group"
                  [attr.aria-labelledby]="id + '-own-' + o.system.id"
                  [attr.data-own-server]="o.system.id"
                >
                  <div class="flex min-h-14 items-center justify-between gap-3 py-2">
                    <span
                      class="min-w-0 truncate text-[0.9375rem] font-semibold"
                      [id]="id + '-own-' + o.system.id"
                      >{{ o.system.name }}</span
                    >
                    <hlm-switch
                      [checked]="!!added"
                      [disabled]="disabled()"
                      [aria-label]="(added ? 'Remove ' : 'Add ') + o.system.name"
                      (checkedChange)="toggleOwnServer(o, $event)"
                    />
                  </div>
                  @if (added?.tools; as tools) {
                    <ul class="m-0 list-none divide-y border-t p-0 ps-4">
                      @for (t of tools; track t.name) {
                        <li
                          class="flex min-h-14 min-w-0 items-center gap-3 py-2"
                          [attr.data-tool]="t.name"
                        >
                          <span class="flex min-w-0 flex-1 flex-col">
                            <span class="text-sm leading-5 font-medium wrap-anywhere">{{
                              ownToolTitle(o, t.name)
                            }}</span>
                            <span [class]="hint"
                              >{{ ownToolEffect(o, t.name) }}
                              @if (ownAsksSinceItWrites(o, t)) {
                                <span data-testid="own-asks-since-it-writes"
                                  >· asks first: it was allowed while it read, and now writes. Pick
                                  “Allowed” to allow it for writes too.</span
                                >
                              }
                            </span>
                          </span>
                          <app-choice
                            [inputId]="id + '-own-' + o.system.id + '-' + t.name"
                            [label]="ownToolTitle(o, t.name) + ' on ' + o.system.name"
                            [options]="ownChoices"
                            [value]="ownModeOf(o, t)"
                            [disabled]="disabled()"
                            (valueChange)="setOwnTool(o, t.name, $any($event))"
                          />
                        </li>
                      }
                    </ul>
                  } @else if (added) {
                    <p class="border-t py-2" [class]="hint">
                      Its reads are allowed and its writes ask first, as it serves them.
                    </p>
                  }
                  @if (pointedAt('own', o.system.id); as message) {
                    <p
                      class="text-destructive border-t py-2 text-sm"
                      role="alert"
                      data-error-at
                      data-error="ownServers"
                    >
                      {{ message }}
                    </p>
                  }
                </div>
              }
            </div>
            @if (ownServers().length === 0) {
              <p
                class="border-input text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-dashed px-3.5 py-3 text-[0.8125rem]"
                data-testid="no-own-servers"
              >
                <ng-icon name="lucideServer" class="shrink-0" aria-hidden="true" />
                You have no MCP server of your own.
                @if (accountsLink(); as link) {
                  <a
                    class="text-primary inline-flex min-h-11 items-center font-semibold underline-offset-2 hover:underline sm:min-h-0"
                    [routerLink]="link"
                    >Register one under Accounts</a
                  >
                } @else {
                  Register one under Accounts.
                }
              </p>
            }
          }
          @if (errors().ownServers; as message) {
            <p class="text-destructive text-sm" role="alert" data-error="ownServers">
              {{ message }}
            </p>
          }
        </section>
      }

      @if (shows('memory') || shows('retries')) {
        <section
          class="flex flex-col divide-y"
          [class]="part() ? '' : 'bg-card rounded-xl border px-4 sm:px-5'"
        >
          @if (shows('memory')) {
            <div class="flex items-center gap-3.5 py-2.5" data-field="memory">
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="text-[0.9375rem] leading-5 font-semibold">{{
                  part() ? w.memoryOn : 'Memory'
                }}</span>
                <span [class]="hint" data-testid="memory-hint" [id]="id + '-memory-help'">
                  @if (!memoryAllowed()) {
                    {{ a.name }}’s editor does not allow memory, so none is read or written.
                    @if (d.memory) {
                      The notes it kept stay until they are deleted.
                    }
                  } @else {
                    {{ a.name }} {{ w.memory }} Off keeps the notes, unread and unwritten.
                  }
                </span>
              </div>
              <hlm-switch
                data-testid="memory-switch"
                [inputId]="id + '-memory'"
                [checked]="d.memory"
                [disabled]="disabled() || !memoryAllowed()"
                [aria-label]="w.memoryOn"
                [aria-describedby]="id + '-memory-help'"
                (checkedChange)="patch({ memory: $event })"
              />
            </div>
          }
          @if (shows('retries')) {
            <div class="flex items-center gap-3.5 py-2.5" data-field="autoRetry">
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="text-[0.9375rem] leading-5 font-semibold">Retry failed turns</span>
                <span [class]="hint" data-testid="auto-retry-hint" [id]="id + '-auto-retry-help'">
                  A turn of {{ w.autoRetry }} that fails because the model’s provider is overloaded
                  or unavailable, or its runner host was lost, is tried again by itself up to three
                  times, after 1, 2 and 4 minutes. Each retry is paid as the turn was.
                </span>
              </div>
              <hlm-switch
                data-testid="auto-retry-switch"
                [inputId]="id + '-auto-retry'"
                [checked]="d.autoRetry"
                [disabled]="disabled()"
                [aria-label]="w.autoRetryOn"
                [aria-describedby]="id + '-auto-retry-help'"
                (checkedChange)="patch({ autoRetry: $event })"
              />
            </div>
          }
        </section>
      }
    </fieldset>
  `,
})
export class AgentSettingsForm {
  readonly agent = input.required<SettingsAgent>();
  /** What a version the reader has not accepted adds: its tools and systems are not theirs yet. */
  readonly widening = input<AgentWidening | null>(null);
  readonly draft = model.required<SettingsDraft>();
  /** The one part to show, without a sheet or a heading of its own; none shows all of them. */
  readonly part = input<SettingsPart | null>(null);

  /** The reader's subscriptions on their own runner hosts (`getMyModelAccess`). */
  readonly subscriptions = input<readonly ModelSubscription[]>([]);
  /**
   * False where a subscription may not pay: a trigger whose payer is not its author, or one of a
   * company that lets a trigger pay only with a budget (ADR-0085, decision 7).
   */
  readonly allowSubscriptions = input(true);
  /** Why a subscription may not pay, in place of the default note. */
  readonly subscriptionsNote = input<string | null>(null);
  /** The gateway's models (`listGatewayModels`). */
  readonly gatewayModels = input<readonly string[]>([]);
  /** Where each model runs, as an admin confirmed it (`GatewayModelList.hosting`, ADR-0131). */
  readonly modelHosting = input<Readonly<Record<string, ModelHosting>>>({});
  /** The models without a price, which no budget limits (`GatewayModelList.withoutPrice`, ADR-0135). */
  readonly modelsWithoutPrice = input<WithoutPrice>(ALL_PRICED);
  /** The models the reader's key allows; empty allows every one. */
  readonly allowedModels = input<readonly string[]>([]);
  /** Why no model can be picked (the gateway is not configured), which disables the field. */
  readonly modelsUnavailable = input<string | null>(null);

  /** The reader's own MCP servers, with their tools. */
  readonly ownServers = input<readonly OwnServerOption[]>([]);
  /** False where one's own servers may not be added (a trigger acting as someone else). */
  readonly ownServersAllowed = input(true);
  readonly ownServersNote = input<string | null>(null);

  readonly errors = input<SettingsErrors>({});
  /** What a refused save named (`settingsFailure(error).at`), said where it stands. */
  readonly errorAt = input<SettingsErrorAt | null>(null);
  readonly disabled = input(false);
  readonly subject = input<SettingsSubject>('person');

  /** The settings as saved, to say what a changed field "was"; none, nothing is said. */
  readonly saved = input<SettingsDraft | null>(null);
  /** What the budget has left ("$38.20 of $50.00 left, resets 1 Nov"), under its choice. */
  readonly budgetDetail = input<string | null>(null);
  /** Why the budget cannot pay (the gateway is not set up), which disables its choice. */
  readonly budgetUnavailable = input<string | null>(null);
  /** Where one's own MCP servers are registered, linked when there is none. */
  readonly accountsLink = input<readonly string[] | null>(null);
  /** Whether the systems start open; by default a person's start closed and a trigger's open. */
  readonly systemsExpanded = input<boolean | null>(null);
  /** "Ask before every write" above the systems; by default on a person's settings only. */
  readonly offerAskEveryWrite = input<boolean | null>(null);

  protected readonly id = `settings-${nextId++}`;
  protected readonly efforts = EFFORTS;
  protected readonly runtimeLabels = RUNTIME_LABELS;
  protected readonly effortLabels = EFFORT_LABELS;
  protected readonly ownChoices = OWN_TOOL_CHOICES;

  protected readonly words = computed(() => WORDS[this.subject()]);
  /** Whether the agent's editor lets its people and triggers turn memory on (absent: allowed). */
  protected readonly memoryAllowed = computed(() => this.agent().memoryAllowed !== false);
  /** A person's page names its sheets under its h1; the trigger editor, under its own h2. */
  protected readonly headingLevel = computed(() => (this.subject() === 'trigger' ? 3 : 2));
  protected readonly title = 'text-base font-bold';
  protected readonly hint = 'text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty';
  protected readonly frame = computed(() =>
    this.part()
      ? 'flex min-w-0 flex-col gap-4'
      : 'bg-card flex min-w-0 flex-col gap-4 rounded-xl border p-4 sm:p-5',
  );
  protected shows(part: SettingsPart): boolean {
    return !this.part() || this.part() === part;
  }
  protected readonly askEveryWriteShown = computed(
    () => this.offerAskEveryWrite() ?? this.subject() === 'person',
  );

  private readonly pointed = computed(() => {
    const at = this.errorAt();
    return at ? { at, ...settingsErrorAt(at, this.agent(), this.ownServers()) } : null;
  });

  /** The sentence of a refused save that names this system or own server, or the section. */
  protected pointedAt(place: 'system' | 'own' | 'section', systemId?: string): string | null {
    const p = this.pointed();
    if (!p || p.place !== place) return null;
    return place === 'section' || p.at.systemId === systemId ? p.message : null;
  }
  protected readonly runtimes = computed(() => runtimeOptions(this.agent()));
  protected readonly runtime = computed(() => runtimeOf(this.draft(), this.agent()));
  protected readonly payer = computed(() => payerValue(this.draft()));
  private readonly offeredSubscriptions = computed(() =>
    this.allowSubscriptions() ? this.subscriptions() : [],
  );
  protected readonly payers = computed(() =>
    payerOptions(
      this.offeredSubscriptions(),
      this.runtime(),
      this.draft(),
      this.words().yourBudget,
    ).map((option) => {
      if (option.value !== 'BUDGET') return option;
      const unavailable = this.budgetUnavailable();
      return unavailable
        ? { ...option, detail: unavailable, disabled: true }
        : { ...option, detail: this.budgetDetail() };
    }),
  );
  /** Who paid as saved, while the draft picks another. */
  protected readonly payerWas = computed(() => {
    const saved = this.saved();
    if (!saved || payerValue(saved) === this.payer()) return null;
    return saved.modelAccess === 'SUBSCRIPTION'
      ? `“${saved.subscription?.label ?? 'a subscription'}”`
      : this.words().budgetWas;
  });
  protected readonly gone = computed(() =>
    subscriptionGone(this.offeredSubscriptions(), this.runtime(), this.draft()),
  );
  protected readonly models = computed(() =>
    modelChoices(
      this.gatewayModels(),
      this.allowedModels(),
      this.draft().model,
      this.modelHosting(),
      this.agent().securityLevel ?? 'STANDARD',
      this.modelsWithoutPrice(),
    ),
  );
  /** What the agent's systems' level asks of the model (ADR-0131); null for Standard. */
  protected readonly levelNote = computed(() => {
    const level = this.agent().securityLevel ?? 'STANDARD';
    if (level === 'STANDARD') return null;
    return `This agent uses ${SECURITY_LEVEL_LABELS[level]} systems. ${SECURITY_LEVEL_HINTS[level]} A subscription counts as Cloud.`;
  });
  protected readonly systemRows = computed(() => settingsSystemRows(this.agent(), this.widening()));
  /** The agent's skills, each switched on or off for the reader. */
  protected readonly skills = computed(() => this.agent().skills ?? []);
  protected readonly projectSystems = computed(() =>
    this.agent().systems.filter((s) => PROJECT_KINDS.has(s.kind)),
  );
  /** The agent has repositories or projects a conversation may start with. */
  protected readonly startsSomewhere = computed(
    () => this.agent().repositories.length > 0 || this.projectSystems().length > 0,
  );
  /** The version whose additions wait, as the rows name it. */
  private readonly pendingVersion = computed(() => this.widening()?.currentVersion ?? null);
  /** Whether "Ask before every write" would change anything. */
  protected readonly askEveryWriteChanges = computed(
    () =>
      askOnEveryWrite(this.agent(), this.draft(), this.widening()).toolModes.length !==
      this.draft().toolModes.length,
  );

  /** The systems the reader opened or closed; the rest follow `systemsExpanded`. */
  private readonly toggled = signal<Readonly<Record<string, boolean>>>({});

  /** Alone on the page, the first system shows its tools; among the others it follows the page. */
  protected isOpen(systemId: string, first: boolean): boolean {
    return (
      this.toggled()[systemId] ??
      this.systemsExpanded() ??
      (this.part() ? first : this.subject() === 'trigger')
    );
  }

  protected toggleOpen(systemId: string, first: boolean): void {
    const open = this.isOpen(systemId, first);
    this.toggled.update((t) => ({ ...t, [systemId]: !open }));
  }

  protected kindLabel(row: SettingsSystemRow): string | null {
    const label = SYSTEM_KIND_LABELS[row.kind];
    return label && label !== row.name ? label : null;
  }

  protected summaryOf(row: SettingsSystemRow, off: boolean): string {
    const w = this.words();
    if (row.pending) {
      const pending = w.pending(this.pendingVersion() ?? 'not accepted yet');
      return capitalised(pending);
    }
    if (off) return w.systemOff;
    if (row.tools.length === 0) return 'Offers no tool';
    return systemSummary(row, this.draft(), this.pendingVersion());
  }

  /** "Writes", and when a version not accepted yet brings it. */
  protected toolLine(row: SettingsToolRow): string {
    return [
      row.effectLabel,
      row.pending ? this.words().pending(this.pendingVersion() ?? 'not accepted yet') : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /** Who made it stricter than the agent: the reader, or whoever set the trigger up. */
  protected narrowedText(choice: SettingsToolChoice): string {
    const does = choice === 'OFF' ? 'off' : choice === 'ASK' ? 'asks' : 'asks two approvers';
    return this.subject() === 'trigger' ? `${does} for the trigger` : `${does} for you`;
  }

  protected choicesOf(row: SettingsToolRow, choice: SettingsToolChoice) {
    return toolChoices(row, choice);
  }

  /** How a version not accepted yet changes a repository: `new`, `widened`, or not at all. */
  protected repositoryPending(repo: AgentRepository): 'new' | 'widened' | null {
    const widened = this.widening()?.repositories.find((r) => r.repositoryId === repo.repositoryId);
    if (!widened) return null;
    return widened.was ? 'widened' : 'new';
  }

  protected repositoryAccess(repo: AgentRepository, pending: 'new' | 'widened' | null): string {
    const version = this.pendingVersion() ?? 'not accepted yet';
    const widened = this.widening()?.repositories.find((r) => r.repositoryId === repo.repositoryId);
    if (pending === 'new') {
      return `${ACCESS_LABELS[repo.access]} · ${this.words().pending(version)}`;
    }
    if (pending === 'widened' && widened?.was) {
      return `${ACCESS_LABELS[widened.was]} · ${ACCESS_LABELS[widened.access]} after you accept version ${version}`;
    }
    return ACCESS_LABELS[repo.access];
  }

  protected patch(change: Partial<SettingsDraft>): void {
    this.draft.update((d) => ({ ...d, ...change }));
  }

  protected setRuntime(value: string): void {
    if (value === this.runtime()) return;
    this.patch({ runtime: value as SettingsDraft['runtime'] });
  }

  protected setPayer(value: string): void {
    this.draft.update((d) => withPayer(d, value, this.offeredSubscriptions()));
  }

  protected toggleRepository(repositoryId: string, on: boolean): void {
    this.draft.update((d) => ({
      ...d,
      defaultRepositoryIds: on
        ? [...d.defaultRepositoryIds.filter((id) => id !== repositoryId), repositoryId]
        : d.defaultRepositoryIds.filter((id) => id !== repositoryId),
    }));
  }

  /** Keys as the kind has them: a tracker's projects or teams, a code host's repositories. */
  protected projectsExample(kind: SystemKind): string {
    if (kind === 'LINEAR') return 'ENG, OPS';
    if (kind === 'BITBUCKET_DC') return 'SHOP/web';
    return kind === 'JIRA_DC' || kind === 'JIRA_CLOUD' ? 'SHOP, OPS' : 'acme/shop';
  }

  protected projectsText(systemId: string): string {
    return this.draft()
      .defaultProjects.filter((p) => p.systemId === systemId)
      .map((p) => p.key)
      .join(', ');
  }

  protected setProjects(systemId: string, text: string): void {
    const keys = [
      ...new Set(
        text
          .split(/[\s,]+/)
          .map((k) => k.trim())
          .filter(Boolean),
      ),
    ];
    this.draft.update((d) => ({
      ...d,
      defaultProjects: [
        ...d.defaultProjects.filter((p) => p.systemId !== systemId),
        ...keys.map((key) => ({ systemId, key })),
      ],
    }));
  }

  protected toggleSystem(systemId: string, on: boolean): void {
    this.draft.update((d) => ({
      ...d,
      systemsOff: on
        ? d.systemsOff.filter((id) => id !== systemId)
        : [...d.systemsOff.filter((id) => id !== systemId), systemId],
    }));
  }

  protected toggleSkill(skillId: string, on: boolean): void {
    this.draft.update((d) => ({
      ...d,
      skillsOff: on
        ? d.skillsOff.filter((id) => id !== skillId)
        : [...d.skillsOff.filter((id) => id !== skillId), skillId],
    }));
  }

  protected choiceOf(row: SettingsToolRow): SettingsToolChoice {
    return toolChoice(this.draft(), row.systemId, row.name);
  }

  protected setTool(systemId: string, tool: string, choice: SettingsToolChoice): void {
    // Only the choices of `toolChoices` reach here; anything else is never stored.
    if (choice !== '' && choice !== 'ASK' && choice !== 'ASK_TWO' && choice !== 'OFF') return;
    this.draft.update((d) => withToolChoice(d, systemId, tool, choice));
  }

  protected askEveryWrite(): void {
    this.draft.update((d) => askOnEveryWrite(this.agent(), d, this.widening()));
  }

  protected ownServerOf(systemId: string): SettingsOwnServer | undefined {
    return this.draft().ownServers.find((s) => s.systemId === systemId);
  }

  protected toggleOwnServer(option: OwnServerOption, on: boolean): void {
    this.draft.update((d) => ({
      ...d,
      ownServers: on
        ? [
            ...d.ownServers.filter((s) => s.systemId !== option.system.id),
            {
              systemId: option.system.id,
              name: option.system.name,
              tools: ownServerTools(option.tools),
            },
          ]
        : d.ownServers.filter((s) => s.systemId !== option.system.id),
    }));
  }

  protected ownToolTitle(option: OwnServerOption, name: string): string {
    return option.tools?.find((t) => t.name === name)?.title || name;
  }

  protected ownToolEffect(option: OwnServerOption, name: string): string {
    const effect = option.tools?.find((t) => t.name === name)?.effect;
    return effect ? TOOL_EFFECT_LABELS[effect] : 'No longer served';
  }

  private effectOf(option: OwnServerOption, name: string) {
    return option.tools?.find((t) => t.name === name)?.effect ?? null;
  }

  /**
   * What the switch shows: what the tool does now, an "Allowed" that asks since it writes as
   * "Needs approval".
   */
  protected ownModeOf(option: OwnServerOption, tool: SettingsOwnTool): AgentToolMode {
    return ownToolMode(tool, this.effectOf(option, tool.name));
  }

  protected ownAsksSinceItWrites(option: OwnServerOption, tool: SettingsOwnTool): boolean {
    return !tool.picked && this.ownModeOf(option, tool) !== tool.mode;
  }

  /** The reader's pick, for the effect the row shows: the server chooses the mode anew for it. */
  protected setOwnTool(option: OwnServerOption, tool: string, mode: AgentToolMode): void {
    if (mode !== 'ALLOW' && mode !== 'ASK') return;
    const picked = effectOfPick(this.effectOf(option, tool));
    this.draft.update((d) => ({
      ...d,
      ownServers: d.ownServers.map((s) =>
        s.systemId === option.system.id
          ? {
              ...s,
              tools: (s.tools ?? []).map((t) => (t.name === tool ? { ...t, mode, picked } : t)),
            }
          : s,
      ),
    }));
  }
}
