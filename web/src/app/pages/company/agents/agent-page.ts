import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCopy,
  lucideDownload,
  lucideFileInput,
  lucideMessageSquarePlus,
  lucidePause,
  lucidePencil,
  lucidePlay,
  lucideTrash2,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  deleteAgent,
  exportAgent,
  getAgent,
  pauseAgent,
  resumeAgent,
} from '../../../api/generated/functions';
import type { Agent } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN, THREE_COLUMNS, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { canEditAgent, canUseAgent, isViewer, mayWork } from '../../../core/permissions';
import type { SettingsPart } from '../../../shared/agent-settings-form';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { saveFile } from '../../../shared/files/save-file';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Markdown } from '../../../shared/markdown';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { Notice } from '../../../shared/place/notice';
import { THING, type ThingTab } from '../../../shared/place/thing-page';
import { Tile } from '../../../shared/place/tile';
import {
  chosenUnavailableText,
  containerWarningText,
} from '../../../shared/runner-hosts/isolation-view';
import { Time } from '../../../shared/time';
import { ViewerNotice } from '../../../shared/viewer-notice';
import { NotFound } from '../../not-found';
import { AgentAccess } from './agent-access';
import { AgentFacts } from './agent-facts';
import { AgentImportDialog } from './agent-import-dialog';
import { notUsableText } from './agent-labels';
import { AgentMySettings, SCREEN_PARTS } from './agent-my-settings';
import { AgentSkills } from './agent-skills';
import { AgentVersion } from './agent-version';
import { MY_SETTING_FORM, MySetting } from './my-setting';
import { MySettings, type MySettingsOf } from './my-settings';
import { changesOnlyContent } from './widening-card';

const NOT_EDITABLE = {
  AGENT_NOT_EDITABLE: 'Only the agent’s owner and the company’s admins can do this.',
};

/** What of the agent shows: a tab, or a screen that one of them leads to. */
type AgentPart = 'about' | 'access' | 'settings' | 'instructions' | 'version';

const SETTING_NAMES: Partial<Record<SettingsPart, string>> = {
  systems: 'Systems and tools',
  memory: 'Memory',
};

/**
 * One agent (plan §4.3), beside or over the list of agents. Three tabs: About (what it does, who
 * acts and who pays when the reader uses it, its instructions, skills, test cases, sharing and
 * version), Access (what it may use and how much of it was used, `app-agent-access`) and My settings
 * (`app-agent-my-settings`). What must be read first is a notice at the top of About: that it is
 * paused, a new version to accept (`app-agent-version`), why the reader cannot use it. Talk to is the
 * main action; Edit stands beside the rare ones, which are behind three dots: Duplicate, Export,
 * Import a change, Pause and Delete.
 *
 * Its address says which part shows (`agents/:agentId/{part}/{setting}`). On a phone the
 * instructions and the long settings are screens of their own, with the way back to their tab.
 */
@Component({
  selector: 'app-agent-page',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    ActionsMenu,
    AgentAccess,
    AgentFacts,
    AgentImportDialog,
    AgentMySettings,
    AgentSkills,
    AgentVersion,
    ConfirmDialog,
    ErrorState,
    ListSkeleton,
    Markdown,
    MySetting,
    NotFound,
    Notice,
    ...THING,
    Tile,
    Time,
    ViewerNotice,
  ],
  providers: [
    provideIcons({
      lucideCopy,
      lucideDownload,
      lucideFileInput,
      lucideMessageSquarePlus,
      lucidePause,
      lucidePencil,
      lucidePlay,
      lucideTrash2,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let a = agent();
    @let screen = ownScreen();
    @if (notFound()) {
      <app-not-found />
    } @else if (a && a.widening && shown() === 'version') {
      <app-agent-version
        [companyId]="companyId"
        [agent]="a"
        [widening]="a.widening"
        [back]="link()"
        [beside]="beside()"
        (accepted)="onAccepted()"
      />
    } @else {
      <app-thing-page
        [heading]="screen?.heading ?? a?.name ?? 'Agent'"
        [back]="screen ? link(screen.back) : ['/c', companyId, 'agents']"
        [backLabel]="screen ? (a?.name ?? 'the agent') : 'agents'"
        [beside]="beside()"
        [tabs]="a && !screen ? tabs() : []"
        [tab]="shown()"
        (tabChange)="go($event)"
        data-testid="agent-page"
      >
        <app-tile thingLead [agent]="a?.name ?? ''" [off]="a?.status === 'PAUSED'" />
        <ng-container thingState>
          @if (a) {
            @if (screen) {
              <span class="truncate">{{ screen.of }}</span>
            } @else {
              <span class="truncate" data-testid="agent-handle">&#64;{{ a.handle }}</span>
              @if (a.status === 'PAUSED') {
                <span data-testid="agent-status">· Paused</span>
              }
            }
          }
        </ng-container>
        <ng-container thingActions>
          @if (a) {
            @if (talks() && !phone()) {
              <a
                hlmBtn
                data-testid="talk-to"
                [routerLink]="['/c', companyId, 'conversations', 'new']"
                [queryParams]="{ agentId: a.id }"
              >
                <ng-icon name="lucideMessageSquarePlus" aria-hidden="true" />
                Talk to
              </a>
            }
            @if (editable() && (!screen || shown() === 'instructions')) {
              <a
                hlmBtn
                class="max-md:size-11 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:text-xl"
                variant="outline"
                data-testid="edit-agent"
                aria-label="Edit"
                [routerLink]="link('edit')"
                [queryParams]="screen ? { tab: 'instructions' } : {}"
              >
                <ng-icon name="lucidePencil" aria-hidden="true" />
                <span class="max-md:hidden">Edit</span>
              </a>
            }
            @if (!screen) {
              <app-actions-menu
                testId="agent-menu"
                [actions]="actions()"
                [heading]="a.name"
                [label]="'More actions for ' + a.name"
                (picked)="act($event)"
              />
            }
          }
        </ng-container>

        @if (!a) {
          @if (agentRes.error()) {
            <app-error-state
              class="block p-4"
              [error]="agentRes.error()"
              heading="Couldn't load this agent"
              (retry)="agentRes.reload()"
            />
          } @else {
            <app-list-skeleton class="block p-4" [rows]="4" />
          }
        } @else {
          @switch (shown()) {
            @case ('access') {
              <app-agent-access [companyId]="companyId" [agent]="a" (changed)="changed()" />
            }
            @case ('settings') {
              @if (screen && setting(); as part) {
                <app-my-setting
                  [companyId]="companyId"
                  [agent]="a"
                  [mine]="mine"
                  [part]="$any(part)"
                  (save)="saveSetting()"
                />
              } @else {
                <app-agent-my-settings
                  [companyId]="companyId"
                  [agent]="a"
                  [mine]="mine"
                  [setting]="$any(setting()) ?? null"
                  (opened)="openSetting($event)"
                />
              }
            }
            @case ('instructions') {
              <div class="p-4" data-testid="agent-instructions">
                @if (a.instructions.trim()) {
                  <app-markdown class="text-[0.9375rem]" [text]="a.instructions" />
                } @else {
                  <p class="text-muted-foreground text-sm">None yet.</p>
                }
              </div>
            }
            @default {
              <div class="flex flex-col gap-3 px-4 pt-3.5 empty:hidden md:px-5">
                @if (a.status === 'PAUSED') {
                  <app-notice brief data-testid="paused-banner">
                    @if (a.pausedAt) {
                      Paused since <app-time mode="day" [value]="a.pausedAt" />. Its turns wait.
                    } @else {
                      Paused. Its turns wait.
                    }
                    @if (editable()) {
                      <button
                        noticeAction
                        hlmBtn
                        variant="outline"
                        type="button"
                        data-testid="resume-agent"
                        [disabled]="busy()"
                        (click)="resume()"
                      >
                        @if (busy()) {
                          <hlm-spinner aria-hidden="true" />
                        } @else {
                          <ng-icon name="lucidePlay" aria-hidden="true" />
                        }
                        Resume
                      </button>
                    }
                  </app-notice>
                }
                @if (a.widening; as widening) {
                  <app-notice brief tone="human" data-testid="widening-notice">
                    @if (onlyTold()) {
                      Version {{ widening.currentVersion }} changes what it is told.
                    } @else {
                      Version {{ widening.currentVersion }} may do more.
                    }
                    Your conversations keep version {{ widening.acceptedVersion }} until you accept
                    it.
                    <a
                      noticeAction
                      hlmBtn
                      variant="outline"
                      data-testid="review-version"
                      queryParamsHandling="preserve"
                      [routerLink]="link('version')"
                      >Look at version {{ widening.currentVersion }}</a
                    >
                  </app-notice>
                }
                @if (!usable()) {
                  <app-notice heading="You cannot use this agent" data-testid="not-usable">{{
                    notUsable()
                  }}</app-notice>
                }
                @if (isolationUnavailable(); as notice) {
                  <app-notice
                    tone="fail"
                    heading="No runner host of its level"
                    data-testid="isolation-unavailable"
                    >{{ notice }}</app-notice
                  >
                }
                @if (containerWarning(); as warning) {
                  <app-notice
                    tone="warn"
                    heading="Outside input runs in a container"
                    data-testid="container-warning"
                    >{{ warning }}</app-notice
                  >
                }
                @if (viewer()) {
                  <app-viewer-notice place="agents" />
                }
              </div>
              @if (a.description) {
                <p
                  class="px-4 py-3.5 text-[0.9375rem] leading-6 text-pretty lg:text-muted-foreground md:px-5 max-lg:border-b"
                >
                  {{ a.description }}
                </p>
              }
              @if (wide()) {
                <div class="flex max-w-3xl flex-col gap-5 px-5 pt-1 pb-6">
                  <section data-testid="agent-instructions">
                    <h2 class="pb-2 text-[0.9375rem] font-bold">Instructions</h2>
                    @if (a.instructions.trim()) {
                      <app-markdown class="text-sm" [text]="a.instructions" />
                    } @else {
                      <p class="text-muted-foreground text-sm">None yet.</p>
                    }
                  </section>
                  <section data-testid="agent-skills-section">
                    <h2 class="pb-1 text-[0.9375rem] font-bold">
                      Skills
                      @if (a.skills?.length; as count) {
                        <span class="text-muted-foreground ms-1 font-mono text-xs font-medium">{{
                          count
                        }}</span>
                      }
                    </h2>
                    <app-agent-skills [companyId]="companyId" [agent]="a" />
                  </section>
                </div>
              } @else {
                <app-agent-facts [companyId]="companyId" [agent]="a" />
              }
            }
          }
        }

        @if (a && wide() && shown() === 'about') {
          <app-agent-facts thingAside aside [companyId]="companyId" [agent]="a" />
        }
        @if (screen && shown() === 'settings' && setting() !== 'memory') {
          <ng-container thingFoot>
            <button hlmBtn variant="outline" class="h-11.5" type="button" (click)="leaveSetting()">
              Cancel
            </button>
            <button
              hlmBtn
              type="submit"
              class="h-11.5 max-md:flex-1"
              data-testid="save-settings"
              [attr.form]="settingForm"
              [disabled]="mine.busy()"
            >
              @if (mine.busy()) {
                <hlm-spinner aria-hidden="true" />
              }
              Save
            </button>
          </ng-container>
        } @else if (a && talks() && phone() && !screen && shown() !== 'settings') {
          <a
            thingFoot
            hlmBtn
            class="h-11.5 flex-1"
            data-testid="talk-to"
            [routerLink]="['/c', companyId, 'conversations', 'new']"
            [queryParams]="{ agentId: a.id }"
          >
            <ng-icon name="lucideMessageSquarePlus" aria-hidden="true" />
            <span class="truncate">Talk to {{ a.name }}</span>
          </a>
        }
      </app-thing-page>
    }

    @if (a) {
      <app-agent-import-dialog
        [companyId]="companyId"
        [open]="importing()"
        [target]="a"
        (closed)="importing.set(false)"
      />
    }

    <app-confirm-dialog
      [open]="pauseOpen()"
      heading="Pause {{ a?.name }}?"
      confirmLabel="Pause agent"
      [destructive]="false"
      [busy]="busy()"
      [error]="actionError()"
      confirmTestId="confirm-pause"
      errorTestId="pause-error"
      (confirm)="pause()"
      (closed)="pauseOpen.set(false)"
    >
      Its conversations start no turn and run no approved call until you resume it. People see that
      it is paused.

      <label confirmDetails class="flex items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          class="accent-primary mt-0.5 size-4.5 shrink-0"
          data-testid="stop-running"
          [checked]="stopRunning()"
          (change)="stopRunning.set($any($event.target).checked)"
        />
        <span>
          Also stop the turns running now
          <span class="text-muted-foreground block text-[0.8125rem]"
            >For an agent that misbehaves</span
          >
        </span>
      </label>
    </app-confirm-dialog>

    <app-confirm-dialog
      [open]="deleteOpen()"
      heading="Delete {{ a?.name }}?"
      confirmLabel="Delete agent"
      cancelLabel="Keep it"
      [busy]="busy()"
      [error]="actionError()"
      confirmTestId="confirm-delete"
      errorTestId="delete-error"
      (confirm)="remove()"
      (closed)="deleteOpen.set(false)"
    >
      Its conversations end and everyone’s settings of it go; their history stays. Its name and
      handle are free again. You can’t undo this.
    </app-confirm-dialog>
  `,
})
export class AgentPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);
  private readonly changes = inject(ListChanges);

  readonly agentId = input.required<string>();
  /** What of it shows, as its address says; About without one. */
  readonly part = input<string | undefined>();
  /** The setting that is open, of My settings. */
  readonly setting = input<string | undefined>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly wide = mediaQuery(WIDE_SCREEN);
  protected readonly beside = mediaQuery(THREE_COLUMNS);

  /** A member who may work: a Viewer starts and edits nothing (ADR-0077). */
  protected readonly member = computed(() => mayWork(this.current.access()));
  protected readonly viewer = computed(() => isViewer(this.current.access()));

  protected readonly agentRes = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, agentId: this.agentId() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getAgent, params),
  });

  /** The agent as last read or as the last action answered it. */
  protected readonly agent = computed<Agent | undefined>(() =>
    this.agentRes.hasValue() ? this.agentRes.value() : undefined,
  );
  protected readonly notFound = computed(
    () => !this.agent() && toProblem(this.agentRes.error()).status === 404,
  );
  protected readonly usable = computed(() => {
    const a = this.agent();
    return !!a && canUseAgent(a);
  });
  protected readonly editable = computed(() => {
    const a = this.agent();
    return !!a && canEditAgent(a);
  });
  /** Who may use it and works here may talk to it, and keeps settings of it. */
  protected readonly talks = computed(() => this.usable() && this.member());

  // --- What shows -----------------------------------------------------------------------------

  /** The part of the address, where the reader has it; else About, which says why. */
  protected readonly shown = computed<AgentPart>(() => {
    const part = this.part();
    if (part === 'access') return 'access';
    if (part === 'settings' && (this.talks() || !this.agent())) return 'settings';
    // A wide screen has the instructions on About.
    if (part === 'instructions' && !this.wide()) return 'instructions';
    if (part === 'version' && this.agent()?.widening) return 'version';
    return 'about';
  });
  protected readonly tabs = computed<readonly ThingTab[]>(() => [
    { id: 'about', label: 'About' },
    { id: 'access', label: 'Access' },
    ...(this.talks() ? [{ id: 'settings', label: 'My settings' }] : []),
  ]);
  /** A part that a narrow screen shows on its own: its name, and the tab it leads back to. */
  protected readonly ownScreen = computed<{
    readonly heading: string;
    readonly of: string;
    readonly back: string;
  } | null>(() => {
    if (this.wide()) return null;
    const name = this.agent()?.name ?? '';
    if (this.shown() === 'instructions') {
      return { heading: 'Instructions', of: name, back: '' };
    }
    const setting = this.setting() as SettingsPart | undefined;
    return this.shown() === 'settings' && setting && SCREEN_PARTS.has(setting)
      ? { heading: SETTING_NAMES[setting] ?? '', of: `${name}, for you`, back: 'settings' }
      : null;
  });

  protected link(...parts: string[]): string[] {
    const companyId = this.current.id() ?? '';
    return ['/c', companyId, 'agents', this.agentId(), ...parts.filter(Boolean)];
  }

  /** Another tab takes the place of this one: the way back leads to the list. */
  protected go(tab: string): void {
    void this.router.navigate(this.link(tab === 'about' ? '' : tab), {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
  }

  // --- My settings ----------------------------------------------------------------------------

  protected readonly settingForm = MY_SETTING_FORM;
  /** Read once they are opened, and kept with what the reader changed while the page shows this agent. */
  private readonly settingsOf = linkedSignal<
    { at: MySettingsOf | undefined; open: boolean },
    MySettingsOf | undefined
  >({
    source: () => {
      const companyId = this.current.id();
      const agentId = this.agent()?.id;
      return {
        at: companyId && agentId ? { companyId, agentId } : undefined,
        open: this.shown() === 'settings',
      };
    },
    computation: ({ at, open }, before) => {
      const kept = before?.value;
      if (kept && at && kept.companyId === at.companyId && kept.agentId === at.agentId) return kept;
      return open ? at : undefined;
    },
  });
  protected readonly mine = new MySettings(this.settingsOf, this.agent);

  /** Opens a setting over the page on a narrow screen, so that the way back closes it. */
  protected openSetting(setting: SettingsPart | null): void {
    void this.router.navigate(this.link('settings', setting ?? ''), {
      queryParamsHandling: 'preserve',
      replaceUrl: this.wide() || !setting,
    });
  }

  protected leaveSetting(): void {
    this.mine.discard();
    this.openSetting(null);
  }

  protected async saveSetting(): Promise<void> {
    const part = this.setting() as SettingsPart;
    if (this.mine.changed().size === 0 || (await this.mine.save(part))) this.openSetting(null);
  }

  // --- Notices --------------------------------------------------------------------------------

  /** ADR-0113: hostile input that would run in a container, and a chosen level no host reports. */
  protected readonly containerWarning = computed(() =>
    containerWarningText(this.agent()?.isolation),
  );
  protected readonly isolationUnavailable = computed(() =>
    chosenUnavailableText(this.agent()?.isolation),
  );

  protected readonly notUsable = computed(() => {
    const a = this.agent();
    return a ? notUsableText(a) : '';
  });

  protected readonly onlyTold = computed(() => {
    const widening = this.agent()?.widening;
    return !!widening && changesOnlyContent(widening);
  });

  /** The agent is another than the list and the page show: both read it again. */
  protected changed(): void {
    this.agentRes.reload();
    this.changes.changed('agents');
  }

  protected onAccepted(): void {
    this.changed();
    this.mine.retry();
    void this.router.navigate(this.link(), { queryParamsHandling: 'preserve', replaceUrl: true });
    this.notify.success('Version accepted', 'Your conversations use it from their next turn.');
  }

  // --- The rare actions -----------------------------------------------------------------------

  protected readonly actions = computed<readonly MenuAction[]>(() => {
    const a = this.agent();
    if (!a || a.builtIn) return [];
    const copy: MenuAction = {
      id: 'duplicate-agent',
      label: 'Duplicate',
      note: 'A new agent of your own, filled in like this one',
      icon: 'lucideCopy',
    };
    const file: MenuAction = {
      id: 'export-agent',
      label: 'Export as a file',
      note: 'Without accounts or secrets',
      icon: 'lucideDownload',
    };
    const edit: MenuAction[] = [
      {
        id: 'import-change',
        label: 'Import a change…',
        note: 'You check it before it applies',
        icon: 'lucideFileInput',
      },
      ...(a.status === 'ACTIVE'
        ? [
            {
              id: 'pause-agent',
              label: 'Pause…',
              note: 'Its turns wait until you resume it',
              icon: 'lucidePause',
            },
          ]
        : []),
      { id: 'delete-agent', label: 'Delete agent…', icon: 'lucideTrash2', danger: true },
    ];
    return [...(this.member() ? [copy] : []), file, ...(this.editable() ? edit : [])];
  });

  protected act(id: string): void {
    if (id === 'duplicate-agent') this.duplicate();
    else if (id === 'export-agent') void this.export();
    else if (id === 'import-change') this.importing.set(true);
    else if (id === 'pause-agent') this.askPause();
    else if (id === 'delete-agent') this.askDelete();
  }

  // --- Copy, export, import (ADR-0139) --------------------------------------------------------

  protected readonly importing = signal(false);

  protected duplicate(): void {
    void this.router.navigate(['/c', this.current.id(), 'agents', 'new'], {
      queryParams: { from: this.agentId() },
    });
  }

  protected async export(): Promise<void> {
    const companyId = this.current.id();
    const a = this.agent();
    if (!companyId || !a) return;
    try {
      const file = await this.api.invoke(exportAgent, { companyId, agentId: a.id });
      saveFile(file, `${a.handle}.agent.md`);
    } catch (error) {
      this.notify.error(`Couldn't export ${a.name}`, error);
    }
  }

  // --- Pause, resume, delete ------------------------------------------------------------------

  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly pauseOpen = signal(false);
  protected readonly stopRunning = signal(false);
  protected readonly deleteOpen = signal(false);

  protected askPause(): void {
    this.stopRunning.set(false);
    this.actionError.set(null);
    this.pauseOpen.set(true);
  }

  protected async pause(): Promise<void> {
    const companyId = this.current.id();
    const a = this.agent();
    if (!companyId || !a || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const paused = await this.api.invoke(pauseAgent, {
        companyId,
        agentId: a.id,
        body: { stopRunning: this.stopRunning() },
      });
      this.agentRes.set(paused);
      this.changes.changed('agents');
      this.pauseOpen.set(false);
      this.notify.success(
        `${a.name} paused`,
        this.stopRunning()
          ? 'Its running turns were stopped; its conversations wait until you resume it.'
          : 'Turns already running finish; new ones wait until you resume it.',
      );
    } catch (error) {
      this.actionError.set(problemMessage(error, NOT_EDITABLE));
    } finally {
      this.busy.set(false);
    }
  }

  protected async resume(): Promise<void> {
    const companyId = this.current.id();
    const a = this.agent();
    if (!companyId || !a || this.busy()) return;
    this.busy.set(true);
    try {
      const resumed = await this.api.invoke(resumeAgent, { companyId, agentId: a.id });
      this.agentRes.set(resumed);
      this.changes.changed('agents');
      this.notify.success(`${a.name} resumed`, 'Its waiting turns start again.');
    } catch (error) {
      this.notify.error(`Couldn't resume ${a.name}`, error, NOT_EDITABLE);
    } finally {
      this.busy.set(false);
    }
  }

  protected askDelete(): void {
    this.actionError.set(null);
    this.deleteOpen.set(true);
  }

  protected async remove(): Promise<void> {
    const companyId = this.current.id();
    const a = this.agent();
    if (!companyId || !a || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      await this.api.invoke(deleteAgent, { companyId, agentId: a.id });
      this.deleteOpen.set(false);
      this.changes.changed('agents');
      this.notify.success(`${a.name} deleted`);
      void this.router.navigate(['/c', companyId, 'agents'], { queryParamsHandling: 'preserve' });
    } catch (error) {
      this.actionError.set(problemMessage(error, NOT_EDITABLE));
    } finally {
      this.busy.set(false);
    }
  }
}
