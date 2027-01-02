import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  InjectionToken,
  input,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, type Params, Router, RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideBookOpen,
  lucideBot,
  lucideBrain,
  lucideCircleAlert,
  lucideFolderGit2,
  lucideKeyRound,
  lucideNotebookPen,
  lucidePlug,
  lucideRotateCw,
  lucideServer,
  lucideSlidersHorizontal,
  lucideUsers,
  lucideWallet,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  createTrigger,
  getAgent,
  getCompanySettings,
  getTrigger,
  getTriggerChoices,
  getTriggerSettings,
  listAgents,
  listGroups,
  listSystems,
  previewTrigger,
  replaceTriggerAccounts,
  saveTriggerSettings,
  updateTrigger,
} from '../../../api/generated/functions';
import type {
  Agent,
  AgentSettings,
  Trigger,
  TriggerChoice,
  TriggerPreview,
} from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { isRetryable } from '../../../core/submission-key';
import { AgentSettingsForm, type SettingsPart } from '../../../shared/agent-settings-form';
import {
  askOnEveryWrite,
  type SettingsDraft,
  settingsRequest,
} from '../../../shared/agent-settings-model';
import { browserTimeZone } from '../../../shared/cron';
import { ErrorState } from '../../../shared/error-state';
import { gatewayModels, ownServers } from '../../../shared/gateway-models';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { FIELDS } from '../../../shared/place/fields';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { type IndexItem, SectionIndex } from '../../../shared/place/section-index';
import { THING } from '../../../shared/place/thing-page';
import { capitalised, plural } from '../../../shared/words';
import { NotFound } from '../../not-found';
import { mergedTrigger, triggerPrefill } from '../drafts/draft-prefill';
import { EditedDraft, EditedDraftNote } from '../drafts/edited-draft';
import { TriggerAccountsFields } from './trigger-accounts-fields';
import { TriggerAgentFields } from './trigger-agent-fields';
import {
  allRowsOwn,
  changed,
  changeOf,
  createRequest,
  defaultSettingsDraft,
  draftErrors,
  draftOf,
  emptyDraft,
  fillFromChoice,
  previewable,
  previewRequest,
  type TriggerDraft,
  type TriggerSection,
  updateRequest,
  withSource,
} from './trigger-draft';
import { type TriggerFailure, triggerFailure } from './trigger-errors';
import {
  accountsValue,
  agentValue,
  failedPart,
  type IndexValue,
  narrowedRows,
  narrowedValue,
  resultsValue,
  whenValue,
} from './trigger-index';
import { TriggerOpenEvents } from './trigger-open-events';
import { TriggerPreviewPanel } from './trigger-preview-panel';
import { TriggerResultsFields } from './trigger-results-fields';
import type { EditorSection } from './trigger-sections';
import { SOURCES } from './trigger-source-rows';
import { TriggerStart } from './trigger-start';
import { TriggerWhenFields } from './trigger-when-fields';

/** How long the editor waits after a change before it asks for the preview again (ms). */
export const TRIGGER_PREVIEW_DEBOUNCE = new InjectionToken<number>('TRIGGER_PREVIEW_DEBOUNCE', {
  factory: () => 400,
});

/** Where "Before you save" stands beside the open section. */
const WITH_ASIDE = '(min-width: 80rem)';

/** The sections of the editor, in order. */
const SECTIONS: readonly { id: EditorSection; name: string; icon: string }[] = [
  { id: 'when', name: 'When', icon: 'lucideZap' },
  { id: 'agent', name: 'The agent does', icon: 'lucideBot' },
  { id: 'accounts', name: 'Acts as and pays', icon: 'lucideKeyRound' },
  { id: 'results', name: 'Team and results', icon: 'lucideUsers' },
  { id: 'settings', name: 'Narrowed for its runs', icon: 'lucideSlidersHorizontal' },
];

/** The section a refused save names, to open it; null: beside them, or the whole form. */
const FAILURE_SECTIONS: Record<NonNullable<TriggerFailure['at']>, EditorSection | null> = {
  name: null,
  when: 'when',
  agent: 'agent',
  accounts: 'accounts',
  payer: 'accounts',
  settings: 'settings',
  team: 'results',
  results: 'results',
  acknowledge: null,
  panel: null,
};

/** What a refused save brings into view and focuses, once its section is open. */
function failureTarget(failure: Pick<TriggerFailure, 'at' | 'systemId'>): string {
  switch (failure.at) {
    case 'name':
      return '#trigger-name';
    case 'accounts':
      return failure.systemId ? `#trigger-row-${failure.systemId}` : '[data-error=accounts]';
    case 'payer':
      return '#trigger-payer';
    case 'results':
      return '#trigger-firings';
    case 'settings':
      return '[data-testid=settings-error]';
    case 'when':
    case 'agent':
    case 'team':
      return `[data-error=${failure.at}]`;
    default:
      return '[data-testid=editor-error]';
  }
}

/**
 * The trigger editor (plan §4.5; the package 4 contract, §5.2, §5.8 and §6; ADR-0146),
 * `triggers/new` and `triggers/:triggerId/edit`: a standing rule that says, before it is saved, who
 * acts, who pays, who can drive it and what runs without approval. A new one first asks what starts
 * it (`app-trigger-start`). Then an index of five sections, each with what it holds in a few words:
 * When, The agent does, Acts as and pays, Team and results, Narrowed for its runs. The address names
 * the open one (`?section=`): beside the index on a wide screen, a screen of its own on a phone.
 *
 * "Before you save", read again after every change, stands beside the section from 80rem and in a
 * panel elsewhere ("Check"). A new trigger is one `createTrigger`; a change sends its definition
 * (`updateTrigger`), its account table and payer (`replaceTriggerAccounts`) and its settings
 * (`saveTriggerSettings`), each only when changed. Save always answers: what is missing, or what the
 * server refuses, opens where it is set right, and while anyone may drive the trigger and a write
 * still runs, it asks for "I understand" first (V14).
 */
@Component({
  selector: 'app-trigger-editor',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    HlmButton,
    HlmInput,
    HlmSpinner,
    AgentSettingsForm,
    EditedDraftNote,
    ErrorState,
    ListSkeleton,
    NotFound,
    Notice,
    SectionIndex,
    TriggerAccountsFields,
    TriggerAgentFields,
    TriggerOpenEvents,
    TriggerPreviewPanel,
    TriggerResultsFields,
    TriggerStart,
    TriggerWhenFields,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
    ...THING,
  ],
  providers: [
    EditedDraft,
    provideIcons({
      lucideBookOpen,
      lucideBot,
      lucideBrain,
      lucideCircleAlert,
      lucideFolderGit2,
      lucideKeyRound,
      lucideNotebookPen,
      lucidePlug,
      lucideRotateCw,
      lucideServer,
      lucideSlidersHorizontal,
      lucideUsers,
      lucideWallet,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let d = draft();
    <!-- What is said about the whole form, over whatever part of it shows. -->
    <ng-template #notes>
      @if (formError(); as message) {
        <app-notice tone="fail" role="alert" tabindex="-1" data-testid="editor-error">{{
          message
        }}</app-notice>
      }
      @if (saved() && saved()!.authorPrincipalId !== caller.id()) {
        <app-notice data-testid="on-behalf">
          You change {{ saved()!.authorName ?? 'its author' }}’s trigger on their behalf: every
          choice must be one they may use, and they are told what you changed.
        </app-notice>
      }
      @if (draftId()) {
        <app-edited-draft />
      }
    </ng-template>
    <ng-template #before let-titled>
      <app-trigger-preview-panel
        [titled]="titled"
        [preview]="preview()"
        [loading]="previewing()"
        [problem]="previewProblem()"
        [hint]="previewHint()"
        [reader]="author()"
        [decides]="decides()"
      />
      @if (opens(); as open) {
        <app-notice heading="Mind that" data-testid="open-notice" [tone]="open.tone">
          {{ open.text }}
          <button
            type="button"
            class="text-primary focus-visible:ring-ring/50 mt-1 block rounded-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-3"
            data-testid="see-open"
            (click)="seeOpen()"
          >
            {{ ackMissing() ? 'Confirm this' : 'See who and what' }}
          </button>
        </app-notice>
      }
      <p class="text-muted-foreground text-xs text-pretty" aria-hidden="true">
        {{ holdReason() ?? doneLine() }}
      </p>
    </ng-template>
    <ng-template #saveButton let-wide>
      <button
        hlmBtn
        type="submit"
        form="trigger-editor-form"
        data-testid="save-trigger"
        aria-describedby="save-status"
        [class]="wide ? '' : 'max-md:h-[46px] flex-1'"
        [disabled]="!canPress()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{ triggerId() ? 'Save' : 'Create trigger' }}
      </button>
    </ng-template>

    @if (notFound()) {
      <app-not-found />
    } @else if (starting()) {
      <app-trigger-start />
    } @else {
      <app-thing-page
        [heading]="title()"
        [back]="back().link"
        [backLabel]="back().label"
        [keepQuery]="!!back().query"
        [backQuery]="back().query ?? {}"
      >
        @if (onSection()) {
          <span thingState class="truncate">{{ d.name.trim() || 'New trigger' }}</span>
        }
        @if (editable() && wide()) {
          <div thingActions class="flex items-center gap-2 pe-1.5">
            @if (!aside()) {
              <button
                hlmBtn
                variant="outline"
                type="button"
                data-testid="check"
                (click)="checking.set(true)"
              >
                Check
              </button>
            }
            <a hlmBtn variant="ghost" [routerLink]="cancelLink()">Cancel</a>
            <ng-container
              [ngTemplateOutlet]="saveButton"
              [ngTemplateOutletContext]="{ $implicit: true }"
            />
          </div>
        }

        @if (loading() || fromDraft.loading()) {
          <app-list-skeleton class="p-4" [rows]="5" />
        } @else if (loadError(); as error) {
          <app-error-state [error]="error" heading="Couldn't load the trigger" (retry)="retry()" />
        } @else if (saved() && !saved()!.rights.edits) {
          <app-notice class="m-4" data-testid="not-editable">
            Only the trigger’s author and the company’s admins change it. Its team runs and pauses
            it.
          </app-notice>
        } @else {
          <form
            class="flex min-w-0 flex-col lg:h-full lg:flex-row"
            id="trigger-editor-form"
            novalidate
            data-testid="trigger-editor"
            (submit)="save($event)"
          >
            <p class="sr-only" id="save-status" aria-live="polite" data-testid="save-status">
              {{ holdReason() ?? doneLine() }}
            </p>
            @if (!onSection()) {
              <app-section-index
                data-testid="section-index"
                [items]="items()"
                [current]="opened()"
                (picked)="openSection($any($event))"
              >
                <div class="flex flex-col gap-4 border-b p-4 lg:border-b-0 lg:p-1.5 lg:pb-4">
                  @if (!wide()) {
                    <ng-container [ngTemplateOutlet]="notes" />
                  }
                  <app-field for="trigger-name" name="Name" [error]="nameError()">
                    <input
                      hlmInput
                      id="trigger-name"
                      class="w-full"
                      autocomplete="off"
                      maxlength="100"
                      placeholder="Prepare assigned issues"
                      [value]="d.name"
                      [forceInvalid]="!!nameError()"
                      [attr.aria-invalid]="!!nameError() || null"
                      (input)="patch({ name: $any($event.target).value })"
                    />
                  </app-field>
                </div>
              </app-section-index>
            }

            @if (opened(); as section) {
              <div
                id="section-pane"
                class="min-w-0 flex-1 p-4 outline-none lg:overflow-y-auto lg:px-7 lg:py-5"
                tabindex="-1"
                role="region"
                [attr.aria-label]="nameOf(section)"
                [attr.data-testid]="'editor-' + section"
              >
                <div class="flex max-w-[40rem] min-w-0 flex-col gap-5">
                  @if (wide()) {
                    <h2 class="text-base font-bold" [id]="section + '-title'">
                      {{ nameOf(section) }}
                    </h2>
                  }
                  <ng-container [ngTemplateOutlet]="notes" />
                  @switch (section) {
                    @case ('when') {
                      <app-trigger-when-fields
                        [draft]="d"
                        (draftChange)="setDraft($event)"
                        [systems]="systems()"
                        [fixed]="!!triggerId()"
                        [triggerId]="triggerId() ?? null"
                        [author]="
                          saved() && saved()!.authorPrincipalId !== caller.id() ? author() : null
                        "
                      />
                      @if (sectionError('when'); as message) {
                        <p
                          class="text-destructive text-sm outline-none"
                          role="alert"
                          tabindex="-1"
                          data-error="when"
                        >
                          {{ message }}
                        </p>
                      }
                    }
                    @case ('agent') {
                      <app-trigger-agent-fields
                        [agents]="agents()"
                        [loaded]="agentsLoaded()"
                        [agentId]="d.agentId"
                        [agent]="agent()"
                        [name]="agentName()"
                        [fixed]="!!triggerId()"
                        [instruction]="d.instruction"
                        [error]="sectionError('agent')"
                        (agentIdChange)="setAgent($event)"
                        (instructionChange)="patch({ instruction: $event })"
                      />
                    }
                    @case ('accounts') {
                      @if (choicesRes.error()) {
                        <p class="text-destructive text-sm" role="alert">{{ choicesError() }}</p>
                      }
                      <app-trigger-accounts-fields
                        [draft]="d"
                        (draftChange)="setDraft($event)"
                        [sourceKind]="sourceKind()"
                        [choices]="choices()"
                        [author]="author()"
                        [kept]="saved()?.accounts ?? []"
                        [previewAccounts]="preview()?.accounts ?? []"
                        [rowErrors]="rowErrors()"
                        [error]="sectionError('accounts')"
                        [payerError]="sectionError('payer')"
                      />
                      @if (opens(); as open) {
                        <app-field name="Who can start it" labelId="trigger-open-label">
                          <button
                            app-pick
                            more
                            id="trigger-open"
                            aria-labelledby="trigger-open-label trigger-open"
                            icon="lucideCircleAlert"
                            [value]="open.who"
                            [note]="open.note"
                            [needs]="ackMissing()"
                            (click)="seeOpen()"
                          ></button>
                        </app-field>
                      }
                    }
                    @case ('results') {
                      <app-trigger-results-fields
                        [draft]="d"
                        (draftChange)="setDraft($event)"
                        [groups]="groups()"
                        [kind]="sourceKind()"
                        [limits]="limits()"
                        [error]="sectionError('results')"
                        [creating]="!saved()"
                      />
                      @if (sectionError('team'); as message) {
                        <p
                          class="text-destructive text-sm outline-none"
                          role="alert"
                          tabindex="-1"
                          data-error="team"
                        >
                          {{ message }}
                        </p>
                      }
                    }
                    @case ('settings') {
                      <p class="text-muted-foreground text-sm text-pretty lg:-mt-3">
                        For the runs of this trigger only. It can take away, never add.
                      </p>
                      @if (askPrefilled()) {
                        <app-notice data-testid="ask-prefilled">
                          Anyone who may comment can drive this trigger, so every write asks the
                          team first. You may change that under Systems and tools.
                        </app-notice>
                      }
                      @if (sectionError('settings'); as message) {
                        <app-notice
                          tone="fail"
                          role="alert"
                          tabindex="-1"
                          data-testid="settings-error"
                          >{{ message }}</app-notice
                        >
                      }
                      <ul
                        class="divide-y max-lg:-mx-4 max-lg:border-y lg:overflow-hidden lg:rounded-[14px] lg:border"
                      >
                        @for (row of narrowed(); track row.part) {
                          <li>
                            <button
                              type="button"
                              app-setting
                              [name]="row.name"
                              [icon]="row.icon"
                              [value]="row.value"
                              [tone]="row.tone ?? 'muted'"
                              [attr.data-part]="row.part"
                              (click)="part.set(row.part)"
                            ></button>
                          </li>
                        } @empty {
                          <li class="text-muted-foreground p-4 text-sm">Pick the agent first.</li>
                        }
                      </ul>
                    }
                  }
                </div>
              </div>
            }
          </form>
        }

        @if (aside() && editable()) {
          <div thingAside class="flex flex-col gap-4 px-4.5 py-4">
            <ng-container
              [ngTemplateOutlet]="before"
              [ngTemplateOutletContext]="{ $implicit: true }"
            />
          </div>
        }
        @if (editable() && !wide()) {
          <div thingFoot class="flex w-full min-w-0 gap-2.5">
            @if (!onSection()) {
              <button
                hlmBtn
                variant="outline"
                type="button"
                class="max-md:h-[46px]"
                data-testid="check"
                (click)="checking.set(true)"
              >
                Check
              </button>
            }
            <ng-container
              [ngTemplateOutlet]="saveButton"
              [ngTemplateOutletContext]="{ $implicit: false }"
            />
          </div>
        }
      </app-thing-page>

      <app-panel
        testId="check-panel"
        heading="Before you save"
        [open]="checking() && !aside()"
        (closed)="checking.set(false)"
      >
        <div class="flex flex-col gap-4">
          <ng-container
            [ngTemplateOutlet]="before"
            [ngTemplateOutletContext]="{ $implicit: false }"
          />
        </div>
        <div panelFoot class="flex w-full gap-2.5 md:justify-end">
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="max-md:flex-1"
            (click)="checking.set(false)"
          >
            Back
          </button>
          <button
            hlmBtn
            type="button"
            class="max-md:flex-1"
            data-testid="save-checked"
            [disabled]="!canPress()"
            (click)="save($event)"
          >
            {{ triggerId() ? 'Save' : 'Create trigger' }}
          </button>
        </div>
      </app-panel>

      @if (preview()?.openToAnyone; as open) {
        <app-panel
          testId="open-panel"
          heading="Anyone can drive this agent"
          width="narrow"
          [open]="openSeen()"
          (closed)="openSeen.set(false)"
        >
          <app-trigger-open-events
            [framed]="false"
            [open]="open"
            [agentName]="agentName()"
            [acknowledgedAt]="saved()?.openEventsAcknowledgedAt ?? null"
            [acknowledged]="d.acknowledgeOpenEvents"
            (acknowledgedChange)="patch({ acknowledgeOpenEvents: $event })"
            [ackError]="sectionError('acknowledge')"
            (askEveryWrite)="askEveryWrite()"
          />
          <button
            panelFoot
            hlmBtn
            type="button"
            class="max-md:flex-1"
            data-testid="open-done"
            (click)="openSeen.set(false)"
          >
            Done
          </button>
        </app-panel>
      }

      @if (agent() && d.settings) {
        <app-panel
          testId="settings-panel"
          [heading]="partName()"
          [open]="!!part()"
          (closed)="part.set(null)"
        >
          @if (part(); as shown) {
            <app-agent-settings-form
              subject="trigger"
              [part]="shown"
              [agent]="agent()!"
              [widening]="settingsRes.value()?.widening ?? null"
              [draft]="d.settings!"
              (draftChange)="setSettings($event)"
              [offerAskEveryWrite]="true"
              [subscriptions]="caller.modelAccess()?.subscriptions ?? []"
              [allowSubscriptions]="allowSubscriptions()"
              [subscriptionsNote]="subscriptionsNote()"
              [allowedModels]="payerModels()"
              [gatewayModels]="gateway.models()"
              [modelHosting]="gateway.hosting()"
              [modelsWithoutPrice]="gateway.withoutPrice()"
              [modelsUnavailable]="modelsUnavailable()"
              [ownServers]="ownServers()"
              [ownServersAllowed]="ownAllowed()"
              ownServersNote="Only while every account of the trigger is your own: runs through a service account never reach your own servers."
              [errors]="failure()?.settings ?? {}"
              [errorAt]="failure()?.settingsAt ?? null"
              [disabled]="busy()"
            />
          }
          <button
            panelFoot
            hlmBtn
            type="button"
            class="max-md:flex-1"
            data-testid="settings-done"
            (click)="part.set(null)"
          >
            Done
          </button>
        </app-panel>
      }
    }
  `,
})
export class TriggerEditor {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly notify = inject(Notify);
  private readonly debounce = inject(TRIGGER_PREVIEW_DEBOUNCE);
  protected readonly current = inject(CurrentCompany);
  protected readonly caller = inject(CallerPrincipal);

  /** Set on `triggers/:triggerId/edit`; absent on `triggers/new`. */
  readonly triggerId = input<string | undefined>(undefined);
  /** `?agentId=` preselects the agent of a new trigger. */
  readonly agentId = input<string | undefined>(undefined);
  /** `?draftId=`: the draft that fills the form, "Edit first" (ADR-0132); Save applies it. */
  readonly draftId = input<string | undefined>(undefined);
  /** `?source=`: what starts a new trigger, as its first page took it; without one, that page. */
  readonly source = input<string | undefined>(undefined);
  /** `?section=`: the open section. */
  readonly section = input<string | undefined>(undefined);
  protected readonly fromDraft = inject(EditedDraft);

  /** The form's state; see `trigger-draft.ts`. */
  protected readonly draft = signal<TriggerDraft>(emptyDraft(browserTimeZone()));

  // --- What the editor reads ---------------------------------------------------------------------

  private readonly triggerRes = resource({
    params: () => {
      const companyId = this.current.id();
      const triggerId = this.triggerId();
      return companyId && triggerId ? { companyId, triggerId } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getTrigger, params),
  });
  protected readonly settingsRes = resource({
    params: () => {
      const companyId = this.current.id();
      const triggerId = this.triggerId();
      return companyId && triggerId ? { companyId, triggerId } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getTriggerSettings, params),
  });
  protected readonly saved = computed(() =>
    this.triggerRes.hasValue() ? (this.triggerRes.value() ?? null) : null,
  );

  private readonly agentsRes = resource({
    params: () => (this.triggerId() ? undefined : this.current.id()),
    loader: ({ params: companyId }) =>
      loadAll((cursor) =>
        this.api.invoke(listAgents, { companyId, usable: true, limit: 100, cursor }),
      ),
  });
  protected readonly agents = computed(() =>
    this.agentsRes.hasValue() ? (this.agentsRes.value() ?? []) : [],
  );
  protected readonly agentsLoaded = computed(() => this.agentsRes.hasValue());

  /** The draft's parts the reads depend on, so that a keystroke reads nothing again. */
  private readonly draftAgentId = computed(() => this.draft().agentId);
  private readonly draftSystemId = computed(() =>
    this.draft().source === 'TRACKER' ? this.draft().systemId : null,
  );
  private readonly draftSource = computed(() => this.draft().source);

  private readonly agentRes = resource({
    params: () => {
      const companyId = this.current.id();
      const agentId = this.draftAgentId();
      return companyId && agentId ? { companyId, agentId } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getAgent, params),
  });
  protected readonly agent = computed<Agent | null>(() =>
    this.agentRes.hasValue() ? (this.agentRes.value() ?? null) : null,
  );
  protected readonly agentName = computed(
    () =>
      this.agent()?.name ??
      this.saved()?.agentName ??
      this.agents().find((a) => a.id === this.draft().agentId)?.name ??
      null,
  );
  private readonly systemsRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSystems, { companyId, limit: 100, cursor })),
  });
  protected readonly systems = computed(() =>
    this.systemsRes.hasValue() ? (this.systemsRes.value() ?? []) : [],
  );
  protected readonly sourceKind = computed(
    () => this.systems().find((s) => s.id === this.draft().systemId)?.kind ?? null,
  );

  private readonly groupsRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listGroups, { companyId, limit: 100, cursor })),
  });
  protected readonly groups = computed(() =>
    this.groupsRes.hasValue() ? (this.groupsRes.value() ?? []) : [],
  );
  protected readonly team = computed(
    () => this.groups().find((g) => g.id === this.draft().teamGroupId) ?? null,
  );

  private readonly companySettingsRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getCompanySettings, { companyId }),
  });
  protected readonly limits = computed(() =>
    this.companySettingsRes.hasValue()
      ? (this.companySettingsRes.value()?.triggerFiringsPerHour ?? null)
      : null,
  );
  /** Whether the company lets a trigger pay with its author's subscription (ADR-0085, decision 7). */
  protected readonly subscriptionsOn = computed(
    () =>
      this.companySettingsRes.hasValue() && !!this.companySettingsRes.value()?.triggerSubscriptions,
  );
  /**
   * A subscription pays only where the company allows it and the author pays, and only the
   * author can choose one: the form knows the reader's own subscriptions, and an admin editing
   * on the author's behalf has no sight of the author's runner hosts.
   */
  protected readonly allowSubscriptions = computed(
    () => this.subscriptionsOn() && this.payerIsAuthor() && this.author() === this.caller.id(),
  );
  protected readonly subscriptionsNote = computed(() =>
    !this.subscriptionsOn()
      ? 'This company lets a trigger pay only with a budget: a subscription pays for your own conversations.'
      : this.author() !== this.caller.id()
        ? 'A subscription is the author’s to choose: only they see their own runner hosts.'
        : 'A subscription can pay only when you are the payer.',
  );

  /** The one choice, for the agent and the source system. */
  protected readonly choicesRes = resource({
    params: () => {
      const companyId = this.current.id();
      const agentId = this.draftAgentId();
      const systemId = this.draftSystemId();
      if (!companyId || !agentId) return undefined;
      if (this.draftSource() === 'TRACKER' && !systemId) return undefined;
      return {
        companyId,
        agentId,
        systemId: systemId ?? undefined,
        forPrincipalId: this.forAuthor(),
        triggerId: this.forAuthor() ? this.saved()?.id : undefined,
      };
    },
    loader: ({ params }) => this.api.invoke(getTriggerChoices, params),
  });
  protected readonly choices = computed<readonly TriggerChoice[]>(() =>
    this.choicesRes.hasValue() ? (this.choicesRes.value()?.items ?? []) : [],
  );
  protected readonly choicesError = computed(() => problemMessage(this.choicesRes.error()));

  protected readonly gateway = gatewayModels();
  protected readonly modelsUnavailable = computed(() =>
    this.gateway.code() !== 'GATEWAY_NOT_CONFIGURED'
      ? this.gateway.failure()
      : this.subscriptionsOn()
        ? 'The company’s model gateway is not set up yet, so no model can be picked: only a subscription can pay.'
        : 'The company’s model gateway is not set up yet, so no model can be picked: a trigger pays with a budget, which needs the gateway.',
  );

  protected readonly ownServers = ownServers();

  // --- The draft ---------------------------------------------------------------------------------

  /** The draft as saved, for "what changed"; null for a new trigger. */
  private readonly baseline = signal<TriggerDraft | null>(null);
  /**
   * A write's answer was lost on the way (no answer, a timeout or a 5xx): the trigger may hold it
   * or not, so the baseline is unknown until the trigger is read again (`reread`), and a save
   * is not held for "No changes" meanwhile.
   */
  private readonly unsettled = signal(false);
  protected readonly askPrefilled = signal(false);
  /** Set once the author changed the settings by hand: the prefill then stays away. */
  private settingsTouched = false;

  /** An admin edits on the author's behalf: the choices are the author's (`forPrincipalId`). */
  private readonly forAuthor = computed(() => {
    const trigger = this.saved();
    return trigger && trigger.authorPrincipalId !== this.caller.id()
      ? trigger.authorPrincipalId
      : undefined;
  });

  /** Whose trigger this is: the reader for a new one, its author for a change. */
  protected readonly author = computed(
    () => this.saved()?.authorPrincipalId ?? this.caller.id() ?? null,
  );
  protected readonly payerIsAuthor = computed(
    () => !this.draft().payerPrincipalId || this.draft().payerPrincipalId === this.author(),
  );
  /** The models the payer's key allows: from its choice's budget, else the reader's own. */
  protected readonly payerModels = computed(() => {
    const payer = this.draft().payerPrincipalId;
    const choice = this.choices().find((c) => c.principalId === payer);
    if (choice?.budget.models) return choice.budget.models;
    return this.payerIsAuthor() ? (this.caller.modelAccess()?.models ?? []) : [];
  });
  protected readonly ownAllowed = computed(() =>
    allRowsOwn(this.draft(), this.choices(), this.author()),
  );

  protected readonly loading = computed(
    () =>
      !!this.triggerId() &&
      ((this.triggerRes.isLoading() && !this.saved()) ||
        (this.settingsRes.isLoading() && !this.settingsRes.hasValue())),
  );
  protected readonly loadError = computed(() =>
    this.triggerId() ? (this.triggerRes.error() ?? this.settingsRes.error()) : undefined,
  );
  protected readonly notFound = computed(() => toProblem(this.triggerRes.error()).status === 404);
  /** The form shows: not while loading, refused, or for a reader who may not change it. */
  protected readonly editable = computed(
    () => !this.loading() && !this.loadError() && !(this.saved() && !this.saved()!.rights.edits),
  );

  // --- The preview -------------------------------------------------------------------------------

  protected readonly preview = signal<TriggerPreview | null>(null);
  protected readonly previewing = signal(false);
  private readonly previewError = signal<TriggerFailure | null>(null);
  private previewSeq = 0;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly previewProblem = computed(() => this.previewError()?.message ?? null);
  protected readonly previewHint = computed(() => {
    const errors = draftErrors(this.draft(), this.sourceKind());
    return errors.name ?? errors.when ?? errors.agent ?? errors.payer ?? null;
  });
  /** Who sees its conversations and decides, in words. */
  protected readonly decides = computed(() => {
    const team = this.team();
    if (team) return `${team.name}, ${plural(team.memberCount, 'person', 'people')}`;
    if (this.draft().teamGroupId) return this.saved()?.teamName ?? 'Its team';
    return this.author() === this.caller.id()
      ? 'Only you'
      : `Only ${this.saved()?.authorName ?? 'its author'}`;
  });

  /** Anyone may drive it: who, and what that means, for the notice and for its field. */
  protected readonly opens = computed(() => {
    const open = this.preview()?.openToAnyone;
    if (!open) return null;
    const who = capitalised(open.who);
    const own = open.writes.some((w) => w.own);
    const lent = open.writes.some((w) => !w.own);
    const as = [...(own ? ['you'] : []), ...(lent ? ['a service account'] : [])].join(' and ');
    const note = as ? `It writes as ${as}` : 'Every write asks the team first';
    return {
      who,
      note: this.ackMissing() ? `${note}. Confirm this` : note,
      text: as
        ? `${who} can start it, and it writes as ${as}.`
        : `${who} can start it. Every write asks the team first.`,
      tone: this.ackMissing() ? ('human' as const) : as ? ('warn' as const) : ('muted' as const),
    };
  });

  // --- Saving ------------------------------------------------------------------------------------

  protected readonly busy = signal(false);
  protected readonly failure = signal<TriggerFailure | null>(null);
  /** A refusal the form says as a whole, above the sections. */
  protected readonly formError = computed(() => {
    const f = this.failure();
    return f && (f.at === null || f.at === 'panel') ? f.message : null;
  });

  private readonly errors = computed(() => draftErrors(this.draft(), this.sourceKind()));
  protected readonly nameError = computed(
    () =>
      (this.failure()?.at === 'name' ? this.failure()!.message : null) ?? this.shownError('name'),
  );
  protected readonly rowErrors = computed<Record<string, string>>(() => {
    const f = this.failure() ?? this.previewError();
    return f?.at === 'accounts' && f.systemId ? { [f.systemId]: f.message } : {};
  });

  /** Whether the author has tried to save, so that the client's own checks show. */
  private readonly tried = signal(false);

  /**
   * The warning needs "I understand": the preview says the save would refuse without it
   * (`acknowledgementMissing`, which counts one given for this trigger before), and the author has
   * not ticked it since.
   */
  protected readonly ackMissing = computed(
    () =>
      !!this.preview()?.openToAnyone?.acknowledgementMissing && !this.draft().acknowledgeOpenEvents,
  );

  private readonly change = computed(() => {
    const base = this.baseline();
    return base ? changeOf(base, this.draft()) : null;
  });
  protected readonly holdReason = computed(() => {
    if (this.busy()) return null;
    const errors = this.errors();
    const first =
      errors.name ??
      errors.when ??
      errors.agent ??
      errors.accounts ??
      errors.payer ??
      errors.results;
    if (first) return first;
    if (this.previewError()) return this.previewError()!.message;
    if (!this.preview() || this.previewing()) return 'Waiting for the preview…';
    if (this.ackMissing()) return 'Confirm that anyone can drive this agent.';
    const change = this.change();
    if (change && !changed(change) && !this.unsettled()) return 'No changes';
    return null;
  });
  /** Save answers while something holds it, by opening it; only these leave nothing to press for. */
  protected readonly canPress = computed(() => {
    const reason = this.holdReason();
    return !this.busy() && reason !== 'No changes' && reason !== 'Waiting for the preview…';
  });
  /** Under Create while nothing holds it: what the save does. */
  protected readonly doneLine = computed(() =>
    this.triggerId()
      ? 'Its open conversations keep the accounts they started with.'
      : 'It fires from now on; nothing before counts.',
  );

  // --- Sections ----------------------------------------------------------------------------------

  /** The index stands beside the open section; on a narrower screen each is a screen of its own. */
  protected readonly wide = mediaQuery(WIDE_SCREEN, true);
  /** "Before you save" stands beside them too; elsewhere "Check" opens it. */
  protected readonly aside = mediaQuery(WITH_ASIDE, true);
  protected readonly checking = signal(false);
  protected readonly openSeen = signal(false);
  /** The part of the settings that is open. */
  protected readonly part = signal<SettingsPart | null>(null);

  /** A new trigger before its form: what starts it is not picked yet. */
  protected readonly starting = computed(
    () => !this.triggerId() && !this.draftId() && !this.picked(),
  );
  private readonly picked = computed(() => SOURCES.find((s) => s === this.source()) ?? null);

  protected readonly opened = computed<EditorSection | null>(
    () => SECTIONS.find((s) => s.id === this.section())?.id ?? (this.wide() ? 'when' : null),
  );
  /** A section fills the screen: it has the page's title, and the way back leads to the index. */
  protected readonly onSection = computed(() => !this.wide() && !!this.opened());

  protected readonly title = computed(() => {
    const opened = this.opened();
    if (this.onSection() && opened) return this.nameOf(opened);
    return this.triggerId() ? 'Edit trigger' : 'New trigger';
  });

  /** Where the way back leads, and what that changes of the query it keeps; else it keeps none. */
  protected readonly back = computed<{
    link: readonly unknown[];
    label: string;
    query?: Params;
  }>(() => {
    const triggers = ['/c', this.current.id(), 'triggers'];
    const id = this.triggerId();
    if (this.onSection()) {
      return {
        link: id ? [...triggers, id, 'edit'] : [...triggers, 'new'],
        label: 'the sections',
        query: { section: null },
      };
    }
    const draft = this.fromDraft.back();
    if (draft) return { link: draft, label: 'the draft' };
    if (id) return { link: [...triggers, id], label: this.saved()?.name ?? 'the trigger' };
    return this.picked()
      ? {
          link: [...triggers, 'new'],
          label: 'what starts it',
          query: { source: null, section: null },
        }
      : { link: triggers, label: 'triggers' };
  });
  protected readonly cancelLink = computed<readonly unknown[]>(() => {
    const id = this.triggerId();
    return this.fromDraft.back() ?? ['/c', this.current.id(), 'triggers', ...(id ? [id] : [])];
  });

  /** The index: each section with what it holds, or what is wrong with it once a save was tried. */
  protected readonly items = computed<readonly IndexItem[]>(() =>
    SECTIONS.map((s) => {
      const problem = this.problemOf(s.id);
      return {
        ...s,
        ...(problem ? { value: problem, tone: 'fail' as const } : this.valueOf(s.id)),
      };
    }),
  );

  protected readonly narrowed = computed(() => {
    const agent = this.agent();
    const settings = this.draft().settings;
    if (!agent || !settings) return [];
    const widening = this.settingsRes.hasValue() ? this.settingsRes.value()?.widening : null;
    return narrowedRows(settings, agent, widening ?? null, this.failure()?.settings ?? {});
  });
  protected readonly partName = computed(
    () => this.narrowed().find((row) => row.part === this.part())?.name ?? '',
  );

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => clearTimeout(this.previewTimer));

    // A change: its draft, once the trigger and its settings are read.
    effect(() => {
      const trigger = this.saved();
      const settings = this.settingsRes.hasValue() ? (this.settingsRes.value() ?? null) : null;
      if (!trigger || !settings) return;
      untracked(() => this.adopt(trigger, settings));
    });

    // A new trigger a draft describes: the draft fills the form, once.
    effect(() => {
      if (!this.current.id() || !this.draftId() || this.triggerId()) return;
      untracked(() => void this.fillFromDraft(null));
    });

    // A new trigger: what starts it, as its first page took it.
    effect(() => {
      const source = this.picked();
      if (!source || this.triggerId() || this.draftId()) return;
      untracked(() => this.draft.update((d) => withSource(d, source)));
    });

    // A new trigger: the agent in the address.
    effect(() => {
      const agentId = this.agentId();
      if (!agentId || this.triggerId()) return;
      untracked(() => {
        if (!this.draft().agentId) this.setAgent(agentId);
      });
    });

    // A new trigger: its agent's version and default settings, once the agent is read.
    effect(() => {
      const agent = this.agent();
      if (!agent || this.triggerId()) return;
      untracked(() =>
        this.draft.update((d) =>
          d.agentId === agent.id && (d.settings === null || d.agentVersion === null)
            ? {
                ...d,
                agentVersion: agent.version,
                settings: d.settings ?? defaultSettingsDraft(),
              }
            : d,
        ),
      );
    });

    // The one choice: the first offered fills a new trigger's table (service accounts come
    // first while anyone can drive it); a picked choice fills it again when the source changes.
    effect(() => {
      const choices = this.choices();
      if (!choices.length || this.triggerId()) return;
      untracked(() => {
        const d = this.draft();
        const picked = choices.find((c) => c.principalId === d.choice);
        if (picked) this.draft.set(fillFromChoice(d, picked, this.author()));
        else if (!d.accounts.length) this.draft.set(fillFromChoice(d, choices[0], this.author()));
      });
    });

    // The preview, after every change.
    effect(() => {
      const d = this.draft();
      const companyId = this.current.id();
      untracked(() => this.schedulePreview(companyId, d));
    });

    // Open events: every write asks, once, on a new trigger whose settings were not touched.
    effect(() => {
      const open = this.preview()?.openToAnyone;
      const agent = this.agent();
      if (!open || !agent || this.triggerId()) return;
      untracked(() => {
        if (this.askPrefilled() || this.settingsTouched || !this.draft().settings) return;
        this.askPrefilled.set(true);
        this.draft.update((d) => ({
          ...d,
          settings: askOnEveryWrite(agent, d.settings!),
        }));
      });
    });
  }

  private adopt(trigger: Trigger, settings: AgentSettings): void {
    const draft = draftOf(trigger, settings);
    this.baseline.set(draft);
    this.draft.set(draft);
    void this.fillFromDraft({ trigger, settings });
  }

  /** "Edit first": the form as the draft would make or leave the trigger; what is saved stays the baseline. */
  private async fillFromDraft(
    saved: { trigger: Trigger; settings: AgentSettings } | null,
  ): Promise<void> {
    const companyId = this.current.id();
    const draftId = this.draftId();
    if (!companyId || !draftId) return;
    const opened = await this.fromDraft.open(
      companyId,
      draftId,
      saved ? ['TRIGGER_CHANGE'] : ['TRIGGER'],
      saved?.trigger.id ?? null,
    );
    if (!opened) return;
    const { body, facts } = opened;
    if (saved) {
      this.draft.set(mergedTrigger(body, saved.trigger, saved.settings));
      return;
    }
    const kind = facts.systems.find((s) => s.id === body['systemId'])?.kind ?? null;
    this.draft.set(triggerPrefill(body, kind));
  }

  /** Where a save leads: the draft it applied, with what waits next, else the trigger. */
  private async leave(companyId: string, triggerId: string): Promise<void> {
    const back = this.fromDraft.back();
    await this.fromDraft.saved(triggerId);
    void this.router.navigate(back ?? ['/c', companyId, 'triggers', triggerId]);
  }

  protected retry(): void {
    this.triggerRes.reload();
    this.settingsRes.reload();
  }

  protected sectionError(section: TriggerSection | 'acknowledge'): string | null {
    const f = this.failure();
    if (f?.at === section && !(section === 'accounts' && f.systemId)) return f.message;
    if (section === 'accounts' || section === 'payer') {
      const p = this.previewError();
      if (p?.at === section && !(section === 'accounts' && p.systemId)) return p.message;
    }
    if (section === 'acknowledge' && this.tried() && this.ackMissing()) {
      return 'Tick “I understand” to save, or let every write ask first.';
    }
    return this.shownError(section);
  }

  private shownError(section: TriggerSection | 'name' | 'acknowledge'): string | null {
    if (!this.tried() || section === 'acknowledge') return null;
    return this.errors()[section] ?? null;
  }

  // --- The index ---------------------------------------------------------------------------------

  protected nameOf(id: EditorSection): string {
    return SECTIONS.find((s) => s.id === id)!.name;
  }

  private problemOf(id: EditorSection): string | null {
    switch (id) {
      case 'accounts':
        return (
          this.sectionError('accounts') ??
          this.sectionError('payer') ??
          Object.values(this.rowErrors())[0] ??
          null
        );
      case 'results':
        return this.sectionError('results') ?? this.sectionError('team');
      case 'settings':
        return (
          this.sectionError('settings') ??
          Object.values(this.failure()?.settings ?? {}).find(Boolean) ??
          null
        );
      default:
        return this.sectionError(id);
    }
  }

  private valueOf(id: EditorSection): IndexValue {
    const d = this.draft();
    switch (id) {
      case 'when':
        return whenValue(
          d,
          this.systems().find((s) => s.id === d.systemId)?.name ?? this.saved()?.systemName ?? null,
        );
      case 'agent':
        return agentValue(d, this.agentName());
      case 'accounts': {
        const acts = accountsValue(d, {
          choices: this.choices(),
          saved: this.saved(),
          author: this.author(),
        });
        return this.ackMissing()
          ? { value: `${acts.value}. Confirm who can start it`, tone: 'human' }
          : acts;
      }
      case 'results':
        return resultsValue(d, this.team()?.name ?? this.saved()?.teamName ?? null);
      case 'settings':
        return narrowedValue(this.narrowed());
    }
  }

  // --- Moving between the sections ---------------------------------------------------------------

  /** Opens a section, or the index; on a wide screen in place of the last one, so that Back leaves. */
  protected async openSection(section: EditorSection | null): Promise<void> {
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { section },
      queryParamsHandling: 'merge',
      replaceUrl: this.wide(),
    });
    if (this.wide()) return;
    // The row that was pressed is gone: the focus goes to what took its place, at its top.
    setTimeout(() => {
      const page = document.getElementById('page-part');
      if (page) page.scrollTop = 0;
      document.getElementById('section-pane')?.focus({ preventScroll: true });
    });
  }

  protected seeOpen(): void {
    this.checking.set(false);
    this.openSeen.set(true);
  }

  // --- Changing the draft ------------------------------------------------------------------------

  protected setDraft(draft: TriggerDraft): void {
    this.draft.set(draft);
    this.failure.set(null);
  }

  protected patch(change: Partial<TriggerDraft>): void {
    this.setDraft({ ...this.draft(), ...change });
  }

  protected setSettings(settings: SettingsDraft): void {
    // Only what the prefill sets keeps it away: the model comes first, as the preview refuses a budget without one.
    const before = this.draft().settings;
    if (
      !before ||
      before.systemsOff !== settings.systemsOff ||
      before.toolModes !== settings.toolModes ||
      before.ownServers !== settings.ownServers
    ) {
      this.settingsTouched = true;
    }
    this.patch({ settings });
  }

  protected setAgent(agentId: string): void {
    const agent = this.agents().find((a) => a.id === agentId);
    this.setDraft({
      ...this.draft(),
      agentId: agentId || null,
      agentVersion: agent?.version ?? null,
      settings: null,
      choice: null,
      accounts: [],
      payerPrincipalId: null,
    });
    this.askPrefilled.set(false);
    this.settingsTouched = false;
  }

  protected askEveryWrite(): void {
    const agent = this.agent();
    const d = this.draft();
    if (!agent || !d.settings) return;
    this.settingsTouched = true;
    this.patch({ settings: askOnEveryWrite(agent, d.settings) });
  }

  private schedulePreview(companyId: string | undefined, draft: TriggerDraft): void {
    clearTimeout(this.previewTimer);
    const seq = ++this.previewSeq;
    if (!companyId || !previewable(draft, this.sourceKind()) || !draft.settings) {
      this.previewing.set(false);
      this.preview.set(null);
      this.previewError.set(null);
      return;
    }
    this.previewing.set(true);
    this.previewTimer = setTimeout(async () => {
      try {
        const preview = await this.api.invoke(previewTrigger, {
          companyId,
          body: previewRequest(draft, this.triggerId() ?? null),
        });
        if (seq !== this.previewSeq) return;
        this.preview.set(preview);
        this.previewError.set(null);
      } catch (error) {
        if (seq !== this.previewSeq) return;
        this.preview.set(null);
        this.previewError.set(triggerFailure(error));
      } finally {
        if (seq === this.previewSeq) this.previewing.set(false);
      }
    }, this.debounce);
  }

  // --- Saving ------------------------------------------------------------------------------------

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    this.tried.set(true);
    const companyId = this.current.id();
    if (!companyId || !this.canPress()) return;
    if (this.holdReason()) {
      await this.showHold();
      return;
    }
    const draft = this.draft();
    const triggerId = this.triggerId();
    this.busy.set(true);
    this.failure.set(null);
    try {
      if (!triggerId) {
        const trigger = await this.api.invoke(createTrigger, {
          companyId,
          body: createRequest(draft),
        });
        this.notify.success('Trigger created', 'It fires from now on; nothing before counts.');
        await this.leave(companyId, trigger.id);
        return;
      }
      // Each step that is written moves the baseline: when a later one fails, a save again
      // compares the draft with what the trigger now holds, not with what the page loaded. After
      // an answer that was lost, the trigger is read first: only then is what it holds known.
      if (this.unsettled()) await this.reread(companyId, triggerId);
      const change = this.change();
      if (change?.definition) {
        await this.api.invoke(updateTrigger, { companyId, triggerId, body: updateRequest(draft) });
        this.baseline.update((b) =>
          b
            ? {
                ...draft,
                choice: b.choice,
                accounts: b.accounts,
                payerPrincipalId: b.payerPrincipalId,
                settings: b.settings,
              }
            : b,
        );
      }
      if (change?.accounts) {
        await this.api.invoke(replaceTriggerAccounts, {
          companyId,
          triggerId,
          body: {
            accounts: draft.accounts.map((a) => ({ ...a })),
            payerPrincipalId: draft.payerPrincipalId ?? '',
            acknowledgeOpenEvents: draft.acknowledgeOpenEvents,
          },
        });
        this.baseline.update((b) =>
          b
            ? {
                ...b,
                choice: draft.choice,
                accounts: draft.accounts,
                payerPrincipalId: draft.payerPrincipalId,
              }
            : b,
        );
      }
      if (change?.settings && draft.settings) {
        await this.api.invoke(saveTriggerSettings, {
          companyId,
          triggerId,
          body: settingsRequest(draft.settings),
        });
        this.baseline.update((b) => (b ? { ...b, settings: draft.settings } : b));
      }
      this.notify.success(
        'Trigger saved',
        'Its open conversations keep the accounts they started with.',
      );
      await this.leave(companyId, triggerId);
    } catch (error) {
      const failure = triggerFailure(error);
      this.failure.set(failure);
      await this.showFailure(failure);
      if (triggerId && isRetryable(error)) {
        this.unsettled.set(true);
        // What the trigger holds now, if it can be read: "what changed" then counts from it.
        await this.reread(companyId, triggerId).catch(() => undefined);
      }
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * After a write whose answer was lost: what the trigger and its settings hold now becomes the
   * baseline, so that the next save writes every part where the draft differs from it, a part the
   * draft set back to what the page loaded too. The draft stays as the author left it.
   */
  private async reread(companyId: string, triggerId: string): Promise<void> {
    const [trigger, settings] = await Promise.all([
      this.api.invoke(getTrigger, { companyId, triggerId }),
      this.api.invoke(getTriggerSettings, { companyId, triggerId }),
    ]);
    this.baseline.set(draftOf(trigger, settings));
    this.unsettled.set(false);
  }

  /** What holds the save, opened where the author sets it right. */
  private async showHold(): Promise<void> {
    const refused = this.previewError();
    const errors = this.errors();
    const at = (['name', 'when', 'agent', 'accounts', 'payer', 'results'] as const).find(
      (section) => errors[section],
    );
    if (at) await this.show({ at, systemId: null });
    else if (refused) await this.showFailure(refused);
    else this.seeOpen();
  }

  private async showFailure(failure: TriggerFailure): Promise<void> {
    if (failure.at === 'acknowledge') {
      this.seeOpen();
      return;
    }
    await this.show(failure);
    if (failure.at === 'settings') this.part.set(failedPart(failure.settings));
  }

  /** Opens the section a problem is in and brings its field, or its message, to the reader. */
  private async show(problem: Pick<TriggerFailure, 'at' | 'systemId'>): Promise<void> {
    this.checking.set(false);
    const section = problem.at ? FAILURE_SECTIONS[problem.at] : null;
    if (section && section !== this.opened()) await this.openSection(section);
    // The name stands over the index, which a phone shows alone.
    if (problem.at === 'name' && this.onSection()) await this.openSection(null);
    setTimeout(() => {
      const target = document.querySelector<HTMLElement>(failureTarget(problem));
      target?.scrollIntoView?.({ block: 'center' });
      target?.focus({ preventScroll: true });
    });
  }
}
