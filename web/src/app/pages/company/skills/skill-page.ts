import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload, lucideTrash2, lucideUpload } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { deleteSkill, getSkill, getSkillVersion } from '../../../api/generated/functions';
import type { Skill, SkillVersionSummary } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN, THREE_COLUMNS, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Markdown } from '../../../shared/markdown';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { THING, type ThingTab } from '../../../shared/place/thing-page';
import { ShareWith } from '../../../shared/share-with';
import { Time } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { NotFound } from '../../not-found';
import { NewSkillVersion } from './new-skill-version';
import { SkillFacts, SkillSharedWith, skillSharingNote } from './skill-facts';
import { ownerText, skillVersionUrl, zipName } from './skill-labels';
import { SkillSharing } from './skill-sharing';
import { readSkillText } from './skill-text';
import { SkillVersions } from './skill-versions';

const NOT_EDITABLE = {
  SKILL_NOT_EDITABLE: 'Only the skill’s owner and the company’s admins can change this skill.',
};

/** What of the skill shows: a tab, or a screen that one of them leads to. */
type SkillPart = 'text' | 'versions' | 'version' | 'sharing' | 'new-version';

/**
 * One skill of the library (the skills contract §4, §6), beside or over the list of skills: the text
 * an agent reads, its versions, each to read and to download, and whom it is shared with. A computer
 * shows the text, and the rest at its side; a narrow screen has a tab for each, and an older version
 * is a screen of its own. Whoever edits it saves a new version (`app-new-skill-version`), shares it
 * and deletes it: the agents that pin a version keep it.
 *
 * Its address says which part shows (`skills/:skillId/{part}/{version}`).
 */
@Component({
  selector: 'app-skill-page',
  imports: [
    ActionsMenu,
    ConfirmDialog,
    ErrorAlert,
    ErrorState,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    Markdown,
    NewSkillVersion,
    NgIcon,
    NotFound,
    Notice,
    ...PANEL,
    RouterLink,
    ShareWith,
    SkillFacts,
    SkillSharedWith,
    SkillVersions,
    ...THING,
    Time,
  ],
  providers: [provideIcons({ lucideDownload, lucideTrash2, lucideUpload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let s = skill();
    @let own = ownScreen();
    @if (notFound()) {
      <app-not-found />
    } @else if (s && shown() === 'new-version' && latestRead()) {
      <app-new-skill-version
        [companyId]="companyId"
        [skill]="s"
        [skillMd]="read()?.skillMd ?? null"
        [write]="write()"
        (saved)="onVersion($event)"
      />
    } @else {
      <app-thing-page
        [heading]="own ? 'Version ' + viewing() : (s?.name ?? 'Skill')"
        [back]="own ? link('versions') : ['/c', companyId, 'skills']"
        [backLabel]="own ? (s?.name ?? 'the skill') : 'skills'"
        [beside]="beside()"
        [tabs]="s && !wide() && !own ? tabs : []"
        [tab]="shown()"
        (tabChange)="go($event)"
        data-testid="skill-page"
      >
        <span thingState class="truncate" data-testid="skill-meta">
          @if (s && own) {
            {{ s.name }}
          } @else if (s && older() && viewed(); as v) {
            Version {{ v.version }}{{ v.createdByName ? ', by ' + v.createdByName : '' }},
            <app-time mode="day" [value]="v.createdAt" />
          } @else if (s) {
            Version {{ s.latestVersion }}, {{ owner() }}
          }
        </span>
        <ng-container thingActions>
          @if (s && own) {
            <a
              hlmBtn
              variant="ghost"
              size="icon"
              class="text-xl"
              data-testid="download-viewed"
              [href]="zipUrl()"
              [attr.download]="zip()"
              [attr.aria-label]="'Download version ' + viewing()"
            >
              <ng-icon name="lucideDownload" aria-hidden="true" />
            </a>
          } @else if (s) {
            @if (s.editableByMe && !phone()) {
              <a
                hlmBtn
                data-testid="new-version"
                queryParamsHandling="preserve"
                [routerLink]="link('new-version')"
              >
                <ng-icon name="lucideUpload" aria-hidden="true" />
                New version
              </a>
            }
            <app-actions-menu
              testId="skill-menu"
              [actions]="actions()"
              [heading]="s.name"
              [label]="'More actions for ' + s.name"
              (picked)="act($event)"
            />
          }
        </ng-container>

        @if (!s) {
          @if (skillRes.error()) {
            <app-error-state
              class="block p-4"
              [error]="skillRes.error()"
              heading="Couldn't load this skill"
              (retry)="skillRes.reload()"
            />
          } @else {
            <app-list-skeleton class="block p-4" [rows]="4" />
          }
        } @else if (shown() === 'versions') {
          <p class="text-muted-foreground border-b px-4 py-2.5 text-[0.8125rem]">
            A version never changes. Open one to read it.
          </p>
          <app-skill-versions class="border-b" [companyId]="companyId" [skill]="s" />
        } @else if (shown() === 'sharing') {
          @if (s.editableByMe) {
            <div class="flex flex-col gap-3.5 py-3" data-testid="share-skill">
              <p class="text-muted-foreground px-4 text-[0.8125rem] leading-[1.125rem] text-pretty">
                {{ sharingNote() }}
              </p>
              <app-error-alert
                class="px-4 empty:hidden"
                testId="share-error"
                [message]="sharing.error()"
              />
              <app-share-with
                [groups]="sharing.groups()"
                [people]="sharing.people()"
                [groupsRes]="sharing.groupsRes"
                [membersRes]="sharing.membersRes"
                [groupIds]="sharing.groupIds()"
                [principalIds]="sharing.principalIds()"
                [disabled]="sharing.saving()"
                (groupPicked)="sharing.pickGroup($event)"
                (personPicked)="sharing.pickPerson($event)"
              />
            </div>
          } @else {
            <app-skill-shared-with
              class="p-4"
              data-testid="skill-sharing"
              [skill]="s"
              [sharing]="sharing"
            />
          }
        } @else {
          <div data-testid="version-view" [attr.data-version]="viewing()">
            @if (older() && wide()) {
              <app-notice class="mx-5 mt-4" data-testid="not-latest">
                Not the latest. Version {{ s.latestVersion }} is.
                <a
                  noticeAction
                  hlmBtn
                  variant="link"
                  class="h-auto p-0"
                  queryParamsHandling="preserve"
                  [routerLink]="link()"
                  >Read version {{ s.latestVersion }}</a
                >
              </app-notice>
            }
            @if (own && viewed(); as v) {
              <div class="flex flex-col gap-0.5 border-b px-4 py-3.5">
                <p class="text-[0.9375rem] text-pretty" [class.text-muted-foreground]="!v.note">
                  {{ v.note || 'No note' }}
                </p>
                <p class="text-muted-foreground text-[0.8125rem]">
                  {{ v.createdByName ? 'By ' + v.createdByName + ', ' : ''
                  }}<app-time mode="day" [value]="v.createdAt" />
                </p>
              </div>
            } @else {
              <p
                class="text-muted-foreground px-4 py-3.5 text-[0.9375rem] leading-6 text-pretty max-lg:border-b md:px-5 lg:pb-0"
                data-testid="skill-description"
              >
                {{ viewed()?.description ?? s.description }}
              </p>
            }
            @if (!wide()) {
              <app-skill-facts
                [companyId]="companyId"
                [skill]="s"
                [sharing]="sharing"
                [summary]="viewed()"
                [version]="read()"
                [filesOnly]="!!own"
              />
            }
            <div class="flex max-w-3xl flex-col gap-4 px-4 py-4 md:px-5" data-testid="skill-text">
              @if (read(); as read) {
                @if (text()?.others; as others) {
                  <pre
                    class="bg-code m-0 overflow-x-auto rounded-[14px] border px-3.5 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                    data-testid="skill-front-matter"
                    >{{ others }}</pre>
                }
                @if (!text()) {
                  <pre
                    class="bg-code m-0 overflow-x-auto rounded-[14px] border px-3.5 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                    >{{ read.skillMd }}</pre>
                } @else if (text()!.body.trim()) {
                  <app-markdown class="text-[0.9375rem] md:text-sm" [text]="text()!.body" />
                } @else {
                  <p class="text-muted-foreground text-sm">It has no instructions.</p>
                }
              } @else if (versionRes.error()) {
                <app-error-state
                  [error]="versionRes.error()"
                  heading="Couldn't load version {{ viewing() }}"
                  (retry)="versionRes.reload()"
                />
              } @else {
                <app-list-skeleton [rows]="3" />
              }
            </div>
          </div>
        }

        @if (s && wide()) {
          <div thingAside>
            <app-skill-facts
              aside
              [companyId]="companyId"
              [skill]="s"
              [sharing]="sharing"
              [summary]="viewed()"
              [version]="read()"
            />
            <app-skill-versions aside [companyId]="companyId" [skill]="s" [viewing]="viewing()" />
          </div>
        }
        @if (s?.editableByMe && shown() === 'sharing') {
          <button
            thingFoot
            hlmBtn
            type="button"
            class="h-11.5 max-md:flex-1"
            data-testid="save-shares"
            [disabled]="!sharing.changed() || sharing.saving()"
            (click)="saveShares()"
          >
            @if (sharing.saving()) {
              <hlm-spinner aria-hidden="true" />
            }
            Save sharing
          </button>
        } @else if (s?.editableByMe && phone() && !own) {
          <a
            thingFoot
            hlmBtn
            class="h-11.5 flex-1"
            data-testid="new-version"
            queryParamsHandling="preserve"
            [routerLink]="link('new-version')"
          >
            <ng-icon name="lucideUpload" aria-hidden="true" />
            New version
          </a>
        }
      </app-thing-page>
    }

    @if (s?.editableByMe && wide()) {
      <app-panel
        testId="share-skill"
        [heading]="'Share ' + s?.name"
        [description]="sharingNote()"
        [open]="part() === 'sharing'"
        (closed)="leaveSharing()"
      >
        <div class="flex flex-col gap-3.5">
          <app-error-alert class="empty:hidden" testId="share-error" [message]="sharing.error()" />
          <app-share-with
            [groups]="sharing.groups()"
            [people]="sharing.people()"
            [groupsRes]="sharing.groupsRes"
            [membersRes]="sharing.membersRes"
            [groupIds]="sharing.groupIds()"
            [principalIds]="sharing.principalIds()"
            [disabled]="sharing.saving()"
            (groupPicked)="sharing.pickGroup($event)"
            (personPicked)="sharing.pickPerson($event)"
          />
        </div>
        <ng-container panelFoot>
          <button hlmBtn variant="outline" type="button" (click)="leaveSharing()">Cancel</button>
          <button
            hlmBtn
            type="button"
            data-testid="save-shares"
            [disabled]="!sharing.changed() || sharing.saving()"
            (click)="saveShares()"
          >
            @if (sharing.saving()) {
              <hlm-spinner aria-hidden="true" />
            }
            Save sharing
          </button>
        </ng-container>
      </app-panel>
    }

    <app-confirm-dialog
      [open]="deleteOpen()"
      heading="Delete {{ s?.name }}?"
      confirmLabel="Delete skill"
      cancelLabel="Keep it"
      [busy]="deleting()"
      [error]="deleteError()"
      testId="delete-dialog"
      confirmTestId="confirm-delete"
      errorTestId="delete-error"
      (confirm)="remove()"
      (closed)="deleteOpen.set(false)"
    >
      It leaves the library and its name is free again. You can’t undo this.
      @if (s?.agentCount !== 0) {
        <label confirmDetails class="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            class="accent-primary mt-0.5 size-4.5 shrink-0"
            data-testid="remove-from-agents"
            [checked]="removeFromAgents()"
            [disabled]="deleting()"
            (change)="removeFromAgents.set($any($event.target).checked)"
          />
          <span>
            Also remove it from {{ itsAgents() }}
            <span
              class="text-muted-foreground block text-[0.8125rem] text-pretty"
              data-testid="delete-consequence"
              >{{
                removeFromAgents()
                  ? 'They lose it at their next turn, also agents you don’t edit'
                  : 'Otherwise they keep the version they have'
              }}</span
            >
          </span>
        </label>
      }
    </app-confirm-dialog>
  `,
})
export class SkillPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly caller = inject(CallerPrincipal);
  private readonly changes = inject(ListChanges);
  protected readonly current = inject(CurrentCompany);

  readonly skillId = input.required<string>();
  /** What of it shows, as its address says; its text without one. */
  readonly part = input<string | undefined>();
  /** The version that is open, of its versions. */
  readonly version = input<string | undefined>();
  /** `?write=file` writes the whole SKILL.md of a new version. */
  readonly write = input<string | undefined>(undefined);

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly wide = mediaQuery(WIDE_SCREEN);
  protected readonly beside = mediaQuery(THREE_COLUMNS);

  protected readonly skillRes = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, skillId: this.skillId() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getSkill, params),
  });
  /** The skill as last read, or as the last change answered it. */
  protected readonly skill = computed<Skill | undefined>(() =>
    this.skillRes.hasValue() ? this.skillRes.value() : undefined,
  );
  protected readonly notFound = computed(
    () => !this.skill() && toProblem(this.skillRes.error()).status === 404,
  );
  private readonly mine = computed(() => {
    const me = this.caller.id();
    return !!me && me === this.skill()?.ownerPrincipalId;
  });
  protected readonly owner = computed(() => ownerText(this.skill()?.ownerName, this.mine()));

  // --- What shows -----------------------------------------------------------------------------

  protected readonly tabs: readonly ThingTab[] = [
    { id: 'text', label: 'Text' },
    { id: 'versions', label: 'Versions' },
    { id: 'sharing', label: 'Shared with' },
  ];

  /** The part of the address; a wide screen has the versions and the sharing beside the text. */
  protected readonly shown = computed<SkillPart>(() => {
    const part = this.part();
    if (part === 'new-version' && (this.skill()?.editableByMe ?? true)) return 'new-version';
    if (this.wide()) return 'text';
    if (part === 'versions') return this.opened() ? 'version' : 'versions';
    return part === 'sharing' ? 'sharing' : 'text';
  });
  /** A version of its own screen. */
  protected readonly ownScreen = computed(() => this.shown() === 'version');

  protected link(...parts: string[]): string[] {
    return ['/c', this.current.id() ?? '', 'skills', this.skillId(), ...parts];
  }

  /** Another tab takes the place of this one: the way back leads to the list. */
  protected go(tab: string): void {
    void this.router.navigate(tab === 'text' ? this.link() : this.link(tab), {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
  }

  // --- The version in view ---------------------------------------------------------------------

  /** The version of the address, where the skill has it. */
  private readonly opened = computed(() => {
    const version = this.part() === 'versions' ? Number(this.version()) : NaN;
    return this.skill()?.versions.find((v) => v.version === version)?.version;
  });
  protected readonly viewing = computed(() => this.opened() ?? this.skill()?.latestVersion ?? null);
  protected readonly older = computed(() => this.viewing() !== this.skill()?.latestVersion);
  protected readonly viewed = computed<SkillVersionSummary | undefined>(() =>
    this.skill()?.versions.find((v) => v.version === this.viewing()),
  );
  protected readonly versionRes = resource({
    params: () => {
      const companyId = this.current.id();
      const version = this.viewing();
      return companyId && version ? { companyId, skillId: this.skillId(), version } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getSkillVersion, params),
  });
  /** The version read, once it is the one in view. */
  protected readonly read = computed(() => {
    const read = this.versionRes.hasValue() ? this.versionRes.value() : undefined;
    return read && read.version === this.viewing() ? read : undefined;
  });
  protected readonly text = computed(() => {
    const read = this.read();
    return read ? readSkillText(read.skillMd) : null;
  });
  /** A new version starts from the latest, once it was read or could not be. */
  protected readonly latestRead = computed(() => !!this.read() || !!this.versionRes.error());

  protected zipUrl(): string {
    return skillVersionUrl(this.current.id() ?? '', this.skillId(), this.viewing() ?? 1);
  }

  protected zip(): string {
    return zipName(this.skill()?.name ?? 'skill', this.viewing() ?? 1);
  }

  /** A new version was stored, or there was nothing new: the skill shows as the server has it. */
  protected onVersion(skill: Skill): void {
    this.skillRes.set(skill);
    this.changes.changed('skills');
    void this.router.navigate(this.link(), {
      queryParams: { write: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  // --- Sharing ---------------------------------------------------------------------------------

  protected readonly sharing = new SkillSharing(
    computed(() => this.current.id()),
    this.skill,
    computed(() => this.part() === 'sharing' && !!this.skill()?.editableByMe),
  );
  protected readonly sharingNote = computed(() => {
    const skill = this.skill();
    return skill ? skillSharingNote(skill, this.caller.id(), true) : '';
  });

  constructor() {
    // What was ticked and not saved goes with the sharing it was ticked in.
    effect(() => {
      if (this.part() !== 'sharing') untracked(() => this.sharing.discard());
    });
  }

  protected async saveShares(): Promise<void> {
    const saved = await this.sharing.save();
    if (!saved) return;
    this.skillRes.set(saved);
    this.changes.changed('skills');
    if (this.wide()) this.leaveSharing();
  }

  protected leaveSharing(): void {
    void this.router.navigate(this.link(), {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
  }

  // --- The rare actions ------------------------------------------------------------------------

  protected readonly actions = computed<readonly MenuAction[]>(() => {
    const v = this.viewed();
    return [
      {
        id: 'download-skill',
        label: 'Download as a zip',
        note: v ? `Version ${v.version}, ${plural(v.fileCount, 'file')}` : undefined,
        icon: 'lucideDownload',
      },
      ...(this.skill()?.editableByMe
        ? [{ id: 'delete-skill', label: 'Delete skill…', icon: 'lucideTrash2', danger: true }]
        : []),
    ];
  });

  protected act(id: string): void {
    if (id === 'delete-skill') this.askDelete();
    else if (id === 'download-skill') this.download();
  }

  private download(): void {
    const link = document.createElement('a');
    link.href = this.zipUrl();
    link.download = this.zip();
    link.click();
  }

  // --- Delete ----------------------------------------------------------------------------------

  protected readonly deleteOpen = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal<string | null>(null);
  /** Whether the delete also takes the skill from every agent that pins it. */
  protected readonly removeFromAgents = signal(false);
  protected readonly itsAgents = computed(() => {
    const n = this.skill()?.agentCount;
    if (n === null || n === undefined) return 'the agents that have it';
    return n === 1 ? 'the agent that has it' : `the ${n} agents`;
  });

  private askDelete(): void {
    this.deleteError.set(null);
    this.removeFromAgents.set(false);
    this.deleteOpen.set(true);
  }

  protected async remove(): Promise<void> {
    const companyId = this.current.id();
    const s = this.skill();
    if (!companyId || !s || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set(null);
    try {
      const removing = this.removeFromAgents();
      await this.api.invoke(deleteSkill, {
        companyId,
        skillId: s.id,
        ...(removing ? { removeFromAgents: true } : {}),
      });
      this.deleteOpen.set(false);
      this.changes.changed('skills');
      const agents = removing
        ? 'It was removed from the agents that had it.'
        : 'The agents that have it keep their version.';
      this.notify.success(`${s.name} deleted`, s.agentCount === 0 ? undefined : agents);
      void this.router.navigate(['/c', companyId, 'skills'], { queryParamsHandling: 'preserve' });
    } catch (error) {
      this.deleteError.set(problemMessage(error, NOT_EDITABLE));
    } finally {
      this.deleting.set(false);
    }
  }
}
