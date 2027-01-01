import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideFlaskConical,
  lucideIdCard,
  lucideLibraryBig,
  lucidePlug,
  lucideScrollText,
  lucideServer,
  lucideUsers,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  createAgent,
  getAgent,
  replaceAgentHosts,
  replaceAgentRepositories,
  replaceAgentShares,
  replaceAgentSkills,
  replaceAgentSystems,
  updateAgent,
} from '../../../api/generated/functions';
import type { Agent, AgentRuntime } from '../../../api/generated/models';
import { toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { canEditAgent } from '../../../core/permissions';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { Setting } from '../../../shared/place/rows';
import { SectionIndex } from '../../../shared/place/section-index';
import { THING } from '../../../shared/place/thing-page';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { plural } from '../../../shared/words';
import { NotFound } from '../../not-found';
import { mergedAgent } from '../drafts/draft-change';
import { agentPrefill } from '../drafts/draft-prefill';
import { EditedDraft, EditedDraftNote } from '../drafts/edited-draft';
import type { EditorSection } from './agent-changes';
import { AgentChanges } from './agent-changes-list';
import {
  type AgentSection,
  changedSections,
  changeOf,
  createRequest,
  draftOf,
} from './agent-draft';
import { AgentEditing } from './agent-editing';
import {
  editorFailure,
  type EditorErrors,
  FIELD_INPUTS,
  FIELD_ORDER,
  FIELD_SECTIONS,
} from './agent-editor-errors';
import { AgentStart, AgentStartNote } from './agent-start';
import { AgentTestCases } from './agent-test-cases';
import { testChangeOf } from './agent-test-view';
import { EditorInstructions, type InstructionsView } from './editor-instructions';
import { EditorReach } from './editor-reach';
import { EditorRuns } from './editor-runs';
import { editorIndex, SECTIONS } from './editor-sections';
import { EditorSharing } from './editor-sharing';
import { EditorSkills } from './editor-skills';
import { EditorSystem } from './editor-system';
import { EditorWho } from './editor-who';

/** Room for what changes beside the open section. */
const ASIDE_SCREEN = '(min-width: 80rem)';

/** What the editor shows: a section, on a narrow screen perhaps one system of it, or the test cases. */
interface Place {
  readonly section: EditorSection | 'tests' | null;
  readonly systemId: string | null;
}

const INSTRUCTION_VIEWS: readonly SegmentedOption[] = [
  { value: 'write', label: 'Write' },
  { value: 'changes', label: 'Changes' },
];

/** The parts a save sends, each in a call of its own, as a failure names them. */
const PART_NAMES: Record<AgentSection, string> = {
  about: 'name, instructions and how it runs',
  skills: 'skills',
  systems: 'systems and tools',
  repositories: 'repositories',
  hosts: 'network hosts',
  shares: 'sharing',
};

/** The runtimes with `first` as the default, when it is one of them. */
function withFirst(runtimes: readonly AgentRuntime[], first: AgentRuntime): AgentRuntime[] {
  return runtimes.includes(first) ? [first, ...runtimes.filter((r) => r !== first)] : [...runtimes];
}

/**
 * The agent editor (plan §4.3, ADR-0146), `agents/new` and `agents/:agentId/edit`: an index of the
 * agent's sections with how each stands, and one section at a time, which `?tab=` names, beside the
 * index or on a phone on a screen of its own (`&system=` one system's tools there). The sections
 * share one `AgentEditing`, so nothing typed is lost when one closes.
 *
 * One Save: a new agent in one `createAgent` (version 1); a change first says what it changes and
 * whether the agent may do more, which its people accept before they get it, then sends only the
 * parts it changed, in order. `?tab=tests` runs the change on the agent's test cases before it is
 * saved (ADR-0138).
 */
@Component({
  selector: 'app-agent-editor',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    AgentChanges,
    AgentStartNote,
    AgentTestCases,
    ConfirmDialog,
    EditedDraftNote,
    EditorInstructions,
    EditorReach,
    EditorRuns,
    EditorSharing,
    EditorSkills,
    EditorSystem,
    EditorWho,
    ErrorAlert,
    ErrorState,
    ListSkeleton,
    NotFound,
    Notice,
    ...PANEL,
    SectionIndex,
    Segmented,
    Setting,
    ...THING,
  ],
  providers: [
    AgentEditing,
    AgentStart,
    EditedDraft,
    provideIcons({
      lucideFlaskConical,
      lucideIdCard,
      lucideLibraryBig,
      lucidePlug,
      lucideScrollText,
      lucideServer,
      lucideUsers,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id();
    <ng-template #buttons>
      @if (isNew() || !editing.changed()) {
        <a hlmBtn variant="outline" data-testid="cancel-edit" [routerLink]="home()">Cancel</a>
      } @else {
        <button
          hlmBtn
          variant="outline"
          type="button"
          data-testid="discard"
          [disabled]="saving()"
          (click)="discarding.set(true)"
        >
          Discard
        </button>
      }
      <button
        hlmBtn
        type="submit"
        form="agent-form"
        class="max-lg:flex-1"
        data-testid="save-agent"
        [disabled]="saving() || (!isNew() && !editing.changed())"
      >
        @if (saving()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{ saveLabel() }}
      </button>
    </ng-template>
    <ng-template #notes>
      @if (draftId()) {
        <app-edited-draft />
      } @else if (isNew()) {
        <app-agent-start-note />
      }
    </ng-template>

    @if (notFound()) {
      <app-not-found />
    } @else if (place().section === 'tests' && companyId && editing.saved(); as saved) {
      <app-agent-test-cases
        trying
        backLabel="the editor"
        data-testid="agent-tests-panel"
        [companyId]="companyId"
        [agentId]="saved.id"
        [agentName]="saved.name"
        [version]="saved.version"
        [change]="testChange()"
        [check]="checkForTest"
        [here]="here()"
        [back]="here()"
        [backQuery]="{ tab: null, system: null }"
        [caseId]="caseId()"
      />
    } @else {
      <app-thing-page
        [heading]="heading()"
        [back]="onSection() ? here() : home()"
        [backLabel]="onSection() ? backTo() : (editing.saved()?.name ?? 'agents')"
        [keepQuery]="onSection()"
        [backQuery]="{ tab: place().systemId ? 'reach' : null, system: null }"
      >
        <span thingState class="truncate" aria-live="polite" data-testid="save-status">{{
          status()
        }}</span>
        @if (ready() && wide()) {
          <ng-container thingActions><ng-container [ngTemplateOutlet]="buttons" /></ng-container>
        } @else if (ready() && place().section === 'instructions' && instructionsChanged()) {
          <button
            thingActions
            hlmBtn
            variant="ghost"
            type="button"
            class="text-primary"
            data-testid="toggle-changes"
            (click)="view.set(view() === 'write' ? 'changes' : 'write')"
          >
            {{ view() === 'write' ? 'Changes' : 'Write' }}
          </button>
        }

        @if (loading()) {
          <app-list-skeleton class="block p-4" [rows]="6" />
        } @else if (agentRes.error() && !editing.saved()) {
          <app-error-state
            class="block p-4"
            [error]="agentRes.error()"
            heading="Couldn't load this agent"
            (retry)="agentRes.reload()"
          />
        } @else if (!mayEdit()) {
          <app-notice class="m-4" heading="You cannot edit this agent" data-testid="not-editable">
            Only its owner and the company’s admins can change it.
          </app-notice>
        } @else {
          <form
            id="agent-form"
            class="flex h-full min-h-0 min-w-0"
            novalidate
            data-testid="agent-editor"
            [class.flex-col]="!wide()"
            (submit)="askSave($event)"
          >
            @if (wide() || !onSection()) {
              <app-section-index
                class="max-lg:border-b"
                label="Sections of the agent"
                data-testid="section-index"
                [items]="index()"
                [current]="wide() ? section() : null"
                (picked)="go($any($event))"
              >
                @if (!wide()) {
                  <app-error-alert
                    class="m-4 block empty:hidden"
                    [message]="formError()"
                    testId="editor-error"
                  />
                  <div class="empty:hidden [&>*]:m-4">
                    <ng-container [ngTemplateOutlet]="notes" />
                  </div>
                }
              </app-section-index>
            }
            @if (!wide() && !onSection()) {
              @if (isNew()) {
                <p class="text-muted-foreground p-4 text-[0.8125rem] text-pretty">
                  Only a name and a runtime are required. The rest can wait for a later version.
                </p>
              } @else {
                <div class="p-4">
                  <button
                    app-setting
                    type="button"
                    class="bg-muted rounded-[14px]"
                    name="Try it on your test cases"
                    value="Runs the change before you save it"
                    icon="lucideFlaskConical"
                    data-testid="try-on-tests"
                    (click)="tryFirst()"
                  ></button>
                </div>
              }
            }
            @if (wide() || onSection()) {
              @let shown = section();
              <section
                class="min-h-0 min-w-0 flex-1 overflow-y-auto lg:px-5 lg:pt-4 lg:pb-5"
                [class]="shown === 'instructions' ? 'flex flex-col' : ''"
                [attr.aria-labelledby]="shown + '-title'"
                [attr.data-testid]="'editor-' + shown"
              >
                @if (wide()) {
                  <app-error-alert
                    class="mb-3 block empty:hidden"
                    [message]="formError()"
                    testId="editor-error"
                  />
                  @if (!roomy()) {
                    <div class="empty:hidden [&>*]:mb-4">
                      <ng-container [ngTemplateOutlet]="notes" />
                    </div>
                  }
                }
                <div class="flex flex-wrap items-center gap-x-4 gap-y-2 max-lg:sr-only lg:pb-3.5">
                  <div class="min-w-0 flex-1">
                    <h2
                      class="text-base font-bold outline-none"
                      tabindex="-1"
                      [id]="shown + '-title'"
                    >
                      {{ nameOf(shown) }}
                    </h2>
                    @if (ledeOf(shown); as lede) {
                      <p class="text-muted-foreground text-[0.8125rem] text-pretty">{{ lede }}</p>
                    }
                  </div>
                  @if (wide() && shown === 'instructions' && instructionsChanged()) {
                    <app-segmented
                      inputId="instructions-view"
                      label="What to show of the instructions"
                      [options]="views"
                      [value]="view()"
                      (valueChange)="view.set($any($event))"
                    />
                  }
                </div>
                @switch (shown) {
                  @case ('who') {
                    <app-editor-who />
                  }
                  @case ('instructions') {
                    <app-editor-instructions [view]="view()" />
                  }
                  @case ('skills') {
                    <app-editor-skills [companyId]="companyId ?? ''" />
                  }
                  @case ('reach') {
                    @if (openSystem(); as system) {
                      <app-editor-system
                        [system]="system"
                        (removed)="removeSystem(system.systemId)"
                      />
                    } @else {
                      <app-editor-reach (opened)="go('reach', $event)" />
                    }
                  }
                  @case ('sharing') {
                    <app-editor-sharing />
                  }
                  @case ('runs') {
                    <app-editor-runs />
                  }
                }
              </section>
            }
            @if (roomy()) {
              <aside
                class="flex w-74 shrink-0 flex-col items-start gap-3 overflow-y-auto border-s px-4 py-4"
                data-testid="before-save"
                [attr.aria-label]="isNew() ? 'Before you create it' : 'What changes'"
              >
                <ng-container [ngTemplateOutlet]="notes" />
                @if (isNew()) {
                  <p class="text-muted-foreground text-[0.8125rem] text-pretty">
                    Only a name and a runtime are required. The rest can wait for a later version.
                    It holds no credentials: it acts as whoever uses it.
                  </p>
                } @else {
                  <h2 class="text-sm font-bold">What changes</h2>
                  @if (editing.changes().length === 0) {
                    <p class="text-muted-foreground text-[0.8125rem]">Nothing yet.</p>
                  } @else {
                    <p
                      class="text-muted-foreground text-[0.8125rem] text-pretty"
                      data-testid="widening-sentence"
                    >
                      {{
                        editing.widens()
                          ? 'People keep version ' +
                            editing.saved()?.version +
                            ' until they accept what lets it do more.'
                          : 'It applies from everyone’s next turn.'
                      }}
                    </p>
                    <app-agent-changes [changes]="editing.changes()" />
                  }
                  <button
                    hlmBtn
                    variant="outline"
                    type="button"
                    data-testid="try-on-tests"
                    (click)="tryFirst()"
                  >
                    <ng-icon name="lucideFlaskConical" aria-hidden="true" />
                    Try on test cases
                  </button>
                }
              </aside>
            }
          </form>
        }
        @if (ready() && !wide()) {
          <ng-container thingFoot><ng-container [ngTemplateOutlet]="buttons" /></ng-container>
        }
      </app-thing-page>
    }

    <app-panel
      width="narrow"
      testId="save-panel"
      [heading]="saveLabel() + '?'"
      [open]="asking()"
      (closed)="asking.set(false)"
    >
      <div class="flex flex-col gap-4">
        @if (editing.widens()) {
          <app-notice tone="warn" data-testid="widening-notice">
            <b class="font-semibold">It may do more than before.</b> People keep version
            {{ editing.saved()?.version }} until they accept this one. What you take away is gone
            from their next turn.
          </app-notice>
        }
        <section aria-labelledby="what-changes">
          <h3 class="text-muted-foreground pb-2 text-[0.8125rem] font-semibold" id="what-changes">
            What changes
            <span class="ms-1 font-mono text-xs font-medium">{{ editing.changes().length }}</span>
          </h3>
          <app-agent-changes [changes]="editing.changes()" />
        </section>
      </div>
      <ng-container panelFoot>
        <button
          hlmBtn
          variant="outline"
          type="button"
          data-testid="try-first"
          [disabled]="saving()"
          (click)="tryFirst()"
        >
          Try it first
        </button>
        <button
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="confirm-save"
          [disabled]="saving()"
          (click)="save()"
        >
          @if (saving()) {
            <hlm-spinner aria-hidden="true" />
          }
          Save
        </button>
      </ng-container>
    </app-panel>

    <app-confirm-dialog
      heading="Discard your changes?"
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      testId="discard-dialog"
      confirmTestId="confirm-discard"
      [open]="discarding()"
      (confirm)="leave()"
      (closed)="discarding.set(false)"
    >
      {{ editing.saved()?.name }} stays as it is. {{ changesText() }}
      {{ editing.changes().length === 1 ? 'is' : 'are' }} lost.
    </app-confirm-dialog>
  `,
})
export class AgentEditor {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly lists = inject(ListChanges);
  protected readonly current = inject(CurrentCompany);
  protected readonly editing = inject(AgentEditing);

  /** The agent to change; absent on `agents/new`. */
  readonly agentId = input<string | undefined>(undefined);
  /** `?tab=`: the section that is open, or `tests`. */
  readonly tab = input<string | undefined>(undefined);
  /** `?system=`: with `tab=reach` on a narrow screen, the system whose tools show. */
  readonly system = input<string | undefined>(undefined);
  /** `?caseId=`: with `tab=tests`, the test case that is open. */
  readonly caseId = input<string | undefined>(undefined);
  /** `?draftId=`: the draft that fills the form, "Edit first" (ADR-0132); Save applies it. */
  readonly draftId = input<string | undefined>(undefined);
  protected readonly fromDraft = inject(EditedDraft);
  /** `?from=`: the agent a new one copies; `?template=`: the template it starts from (ADR-0139). */
  readonly from = input<string | undefined>(undefined);
  readonly template = input<string | undefined>(undefined);
  protected readonly start = inject(AgentStart);

  protected readonly wide = mediaQuery(WIDE_SCREEN);
  protected readonly roomy = mediaQuery(ASIDE_SCREEN);
  protected readonly views = INSTRUCTION_VIEWS;
  protected readonly isNew = computed(() => !this.agentId());

  protected readonly formError = signal<string | null>(null);
  protected readonly saving = signal(false);
  /** The Save panel, which says what the save changes, is open. */
  protected readonly asking = signal(false);
  protected readonly discarding = signal(false);

  // --- Loading -----------------------------------------------------------------------------------

  protected readonly agentRes = resource({
    params: () => {
      const companyId = this.current.id();
      const agentId = this.agentId();
      return companyId && agentId ? { companyId, agentId } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getAgent, params),
  });
  protected readonly notFound = computed(
    () => !this.editing.saved() && toProblem(this.agentRes.error()).status === 404,
  );
  protected readonly loading = computed(
    () =>
      (!this.isNew() && !this.editing.saved() && !this.agentRes.error()) ||
      this.fromDraft.loading() ||
      this.start.loading(),
  );
  protected readonly mayEdit = computed(() => {
    const saved = this.editing.saved();
    return !saved || canEditAgent(saved);
  });
  /** There is a form to fill and to save. */
  protected readonly ready = computed(
    () => !this.loading() && this.mayEdit() && (this.isNew() || !!this.editing.saved()),
  );

  // --- Where the reader is -----------------------------------------------------------------------

  /** What the address names; moved at once when the reader goes on, before the address follows. */
  protected readonly place = linkedSignal<Place>(() => {
    const tab = this.tab();
    const section =
      tab === 'tests' && !this.isNew() ? tab : (SECTIONS.find((s) => s.id === tab)?.id ?? null);
    return { section, systemId: section === 'reach' ? (this.system() ?? null) : null };
  });
  /** The section beside the index, the first until one is picked. */
  protected readonly section = computed<EditorSection>(() => {
    const { section } = this.place();
    return section && section !== 'tests' ? section : 'who';
  });
  /** On a narrow screen: a section covers the index. */
  protected readonly onSection = computed(() => !this.wide() && !!this.place().section);
  protected readonly openSystem = computed(() => {
    const { systemId } = this.place();
    return this.wide()
      ? null
      : (this.editing.draft().systems.find((s) => s.systemId === systemId) ?? null);
  });
  /** The editor's own address. */
  protected readonly here = computed(() => {
    const agentId = this.agentId();
    return ['/c', this.current.id(), 'agents', ...(agentId ? [agentId, 'edit'] : ['new'])];
  });
  /** Where the editor was opened from: the draft it applies, the agent, or the list. */
  protected readonly home = computed(() => {
    const agentId = this.agentId();
    return (
      this.fromDraft.back() ?? ['/c', this.current.id(), 'agents', ...(agentId ? [agentId] : [])]
    );
  });

  protected readonly index = computed(() =>
    editorIndex(this.editing.draft(), {
      isNew: this.isNew(),
      handle: this.editing.handle(),
      sharedNames: this.editing.sharedNames(),
      changes: this.editing.changes(),
      errors: this.editing.errors(),
      defaultTimeLimit: this.editing.saved()?.defaultTurnTimeLimitMinutes ?? null,
    }),
  );
  protected readonly heading = computed(() => {
    if (this.onSection()) return this.openSystem()?.name ?? this.nameOf(this.section());
    return this.isNew() ? 'New agent' : `Edit ${this.editing.saved()?.name ?? 'agent'}`;
  });
  protected readonly changesText = computed(() => plural(this.editing.changes().length, 'change'));
  /** Under the heading: of which agent, and what is not saved. */
  protected readonly status = computed(() => {
    if (!this.ready()) return '';
    const name = this.isNew() ? 'New agent' : (this.editing.saved()?.name ?? '');
    const text = this.isNew()
      ? this.startText()
      : this.editing.changed()
        ? `${this.changesText()}, not saved`
        : 'No changes';
    return this.onSection() ? [name, text].filter(Boolean).join(' · ') : text;
  });
  private readonly startText = computed(() => {
    const started = this.start.started();
    if (started?.kind === 'copy') return `A copy of ${started.name}`;
    if (started) return `From the template ${started.name}`;
    return this.editing.sharedNames().length > 0 ? '' : 'Private to you until you share it';
  });
  protected readonly saveLabel = computed(() => {
    if (this.isNew()) return 'Create agent';
    const version = this.editing.nextVersion();
    return version === this.editing.saved()?.version ? 'Save' : `Save version ${version}`;
  });

  /** The instructions as one writes them, or what the change does to them. */
  protected readonly view = linkedSignal<boolean, InstructionsView>({
    source: () => this.instructionsChanged(),
    computation: (changed, before) => (changed ? (before?.value ?? 'write') : 'write'),
  });
  protected readonly instructionsChanged = computed(() => {
    const before = this.editing.before();
    return !!before && before.instructions !== this.editing.draft().instructions;
  });

  protected nameOf(section: EditorSection): string {
    return SECTIONS.find((s) => s.id === section)?.name ?? '';
  }

  protected ledeOf(section: EditorSection): string {
    return SECTIONS.find((s) => s.id === section)?.lede ?? '';
  }

  protected backTo(): string {
    return this.place().systemId ? 'what it may use' : 'all sections';
  }

  /**
   * Opens a section, a system of it or the test cases, and puts it in the address: a phone's way back
   * leads from one to the other, beside the index they take each other's place.
   */
  protected go(section: Place['section'], systemId: string | null = null): void {
    const onPhone = !this.wide();
    this.place.set({ section, systemId });
    void this.router.navigate([], {
      queryParams: { tab: section, system: systemId },
      queryParamsHandling: 'merge',
      replaceUrl: this.wide() && section !== 'tests',
    });
    // The test cases take the editor's place, and on a phone a section the index's: the focus follows.
    if (section === 'tests') this.focus('test-cases-title');
    else if (onPhone && section) this.focus(`${section}-title`);
  }

  protected removeSystem(systemId: string): void {
    this.editing.removeSystem(systemId);
    this.go('reach');
  }

  private focus(id: string): void {
    setTimeout(() => {
      const target = document.getElementById(id);
      target?.focus();
      target?.scrollIntoView?.({ block: 'center' });
    });
  }

  // --- Trying the change -------------------------------------------------------------------------

  protected readonly testChange = computed(() => {
    const saved = this.editing.saved();
    return saved ? testChangeOf(saved, this.editing.draft()) : null;
  });
  /** Before a test starts: what is wrong with the form, as Save says it. */
  protected readonly checkForTest = (): boolean => this.valid();

  protected tryFirst(): void {
    this.asking.set(false);
    if (this.valid()) this.go('tests');
  }

  constructor() {
    effect(() => this.editing.isNew.set(this.isNew()));
    // A new agent starts on the suggested runtime, until the person picks: the first of a template's.
    effect(() => {
      const s = this.editing.suggestion();
      const template = this.start.started();
      if (!s) return;
      untracked(() => {
        if (this.editing.runtimesPicked()) return;
        this.editing.draft.update((d) => ({
          ...d,
          runtimes: template ? withFirst(d.runtimes, s.runtime) : [s.runtime],
        }));
      });
    });
    // The agent as read becomes the baseline and the draft, once.
    effect(() => {
      const agent = this.agentRes.hasValue() ? this.agentRes.value() : undefined;
      if (!agent) return;
      untracked(() => {
        if (this.editing.saved()?.id === agent.id) return;
        this.editing.saved.set(agent);
        this.editing.draft.set(draftOf(agent));
        void this.fillFromDraft(agent);
      });
    });
    // A new agent a draft describes: the draft fills the form, once.
    effect(() => {
      if (!this.current.id() || !this.draftId() || this.agentId()) return;
      untracked(() => void this.fillFromDraft(null));
    });
    // A new agent that copies another, or starts from a template: likewise.
    effect(() => {
      const companyId = this.current.id();
      const from = this.from();
      const template = this.template();
      if (!companyId || this.agentId() || this.draftId() || !(from || template)) return;
      untracked(() => void this.fillFromStart(companyId, from, template));
    });
    // Each system on the draft: its tools; each code host: its repositories.
    effect(() => {
      this.current.id();
      this.editing.draft();
      untracked(() => this.editing.readServed());
    });
  }

  /** "Edit first": the form as the draft would make or leave the agent, opened where that shows. */
  private async fillFromDraft(agent: Agent | null): Promise<void> {
    const companyId = this.current.id();
    const draftId = this.draftId();
    if (!companyId || !draftId) return;
    const opened = await this.fromDraft.open(
      companyId,
      draftId,
      agent ? ['AGENT_CHANGE', 'AGENT_SYSTEMS', 'AGENT_HOSTS', 'AGENT_DEFINITION'] : ['AGENT'],
      agent?.id ?? null,
    );
    if (!opened) return;
    const { draft, body, facts } = opened;
    this.editing.draft.set(
      agent ? mergedAgent(draft, agent, facts) : agentPrefill(body, facts, this.editing.draft()),
    );
    if (Array.isArray(body['runtimes'])) this.editing.runtimesPicked.set(true);
    // On a phone the index says what changed; beside it, the changed section stands open.
    if (!this.wide() || this.place().section) return;
    if (draft.kind === 'AGENT_SYSTEMS' || draft.kind === 'AGENT_HOSTS') this.go('reach');
    else if (agent && 'instructions' in body) this.go('instructions');
  }

  private async fillFromStart(
    companyId: string,
    from: string | undefined,
    template: string | undefined,
  ): Promise<void> {
    const started = from
      ? await this.start.copy(companyId, from)
      : await this.start.template(companyId, template!);
    // The address may name another start, or none, by now.
    const asked = companyId === this.current.id() && !this.agentId() && !this.draftId();
    if (!started || !asked || from !== this.from() || template !== this.template()) return;
    // A copy runs on what the agent runs on, whatever the company would suggest.
    if (started.kind === 'copy') this.editing.runtimesPicked.set(true);
    this.editing.draft.set(started.draft);
  }

  // --- Saving ------------------------------------------------------------------------------------

  /** Whether the form may be sent; else its first problem is brought to the reader. */
  private valid(): boolean {
    const problems = this.editing.validate();
    this.editing.errors.set(problems);
    this.editing.errorAt.set(null);
    if (Object.keys(problems).length === 0) return true;
    this.showProblem(problems);
    return false;
  }

  /** Opens the section of the first field with a problem, and brings the field to the reader. */
  private showProblem(errors: EditorErrors): void {
    const first = FIELD_ORDER.find((field) => errors[field]);
    if (!first) return;
    const section = FIELD_SECTIONS[first];
    if (this.place().section !== section) this.go(section);
    this.focus(FIELD_INPUTS[first] ?? `${section}-title`);
  }

  protected askSave(event: Event): void {
    event.preventDefault();
    if (this.saving()) return;
    this.formError.set(null);
    if (!this.valid()) return;
    if (this.isNew()) void this.save();
    else if (this.editing.changed()) this.asking.set(true);
  }

  protected async save(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.saving()) return;
    this.formError.set(null);
    this.saving.set(true);
    try {
      const saved = this.editing.saved();
      if (!saved) await this.create(companyId);
      else await this.change(companyId, saved);
    } finally {
      this.saving.set(false);
      this.asking.set(false);
    }
  }

  private async create(companyId: string): Promise<void> {
    try {
      const agent = await this.api.invoke(createAgent, {
        companyId,
        body: createRequest(this.editing.draft()),
      });
      this.notify.success(
        `${agent.name} created`,
        agent.shares.length > 0 || agent.memberShares.length > 0
          ? 'Version 1, shared with the groups and people you picked.'
          : 'Version 1, private to you until you share it.',
      );
      await this.saved(companyId, agent.id);
    } catch (error) {
      this.fail(error, 'create');
    }
  }

  /** Sends the changed parts in order; each answer becomes the baseline of the next. */
  private async change(companyId: string, start: Agent): Promise<void> {
    const change = changeOf(start, this.editing.draft());
    const agentId = start.id;
    const send: Record<AgentSection, () => Promise<Agent>> = {
      about: () => this.api.invoke(updateAgent, { companyId, agentId, body: change.about! }),
      skills: () =>
        this.api.invoke(replaceAgentSkills, { companyId, agentId, body: change.skills! }),
      systems: () =>
        this.api.invoke(replaceAgentSystems, { companyId, agentId, body: change.systems! }),
      repositories: () =>
        this.api.invoke(replaceAgentRepositories, {
          companyId,
          agentId,
          body: change.repositories!,
        }),
      hosts: () => this.api.invoke(replaceAgentHosts, { companyId, agentId, body: change.hosts! }),
      shares: () =>
        this.api.invoke(replaceAgentShares, { companyId, agentId, body: change.shares! }),
    };
    let agent = start;
    const done: AgentSection[] = [];
    for (const part of changedSections(change)) {
      try {
        agent = await send[part]();
      } catch (error) {
        this.fail(error, part, done);
        return;
      }
      this.editing.saved.set(agent);
      this.lists.changed('agents');
      done.push(part);
    }
    this.notify.success(
      `${agent.name} saved`,
      agent.version > start.version ? `Version ${agent.version}.` : undefined,
    );
    await this.saved(companyId, agentId);
  }

  /** Where a save leads: the draft it applied, with what waits next, else the agent. */
  private async saved(companyId: string, agentId: string): Promise<void> {
    this.lists.changed('agents');
    const back = this.fromDraft.back();
    await this.fromDraft.saved(agentId);
    void this.router.navigate(back ?? ['/c', companyId, 'agents', agentId]);
  }

  protected leave(): void {
    this.discarding.set(false);
    void this.router.navigate(this.home());
  }

  private fail(error: unknown, part: AgentSection | 'create', done: AgentSection[] = []): void {
    const failure = editorFailure(error, part, this.editing.draft());
    this.editing.errors.set(failure.errors);
    this.editing.errorAt.set(failure.at);
    const partly =
      done.length > 0
        ? `Saved: ${done.map((s) => PART_NAMES[s]).join(', ')}. Not saved yet: ${PART_NAMES[part as AgentSection]} and what follows.`
        : null;
    const message = [partly, failure.message].filter(Boolean).join(' ') || null;
    this.formError.set(message);
    if (failure.at) this.showErrorAt(failure.at);
    else if (Object.keys(failure.errors).length > 0) this.showProblem(failure.errors);
    // A phone says it over the index.
    else if (!this.wide()) this.go(null);
  }

  /** Opens the system, tool or repository a refused save names, and brings its message into view. */
  private showErrorAt(at: NonNullable<ReturnType<AgentEditing['errorAt']>>): void {
    const systemId =
      at.systemId ??
      this.editing.draft().repositories.find((r) => r.repositoryId === at.repositoryId)?.systemId;
    this.go('reach', this.wide() ? null : (systemId ?? null));
    setTimeout(() => {
      const message = document.querySelector<HTMLElement>('[data-error-at]');
      message?.scrollIntoView?.({ block: 'center' });
      message?.focus({ preventScroll: true });
    });
  }
}
