import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type Resource,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideAppWindow,
  lucideArchive,
  lucideBadgeCheck,
  lucideBell,
  lucideBuilding2,
  lucideChevronRight,
  lucideClipboardCheck,
  lucideLockKeyhole,
  lucideLogIn,
  lucideMail,
  lucideNotebookPen,
  lucideSparkles,
  lucideUserCheck,
  lucideWebhook,
} from '@ng-icons/lucide';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { PlacePage } from '../../../shared/place/place-page';
import { Sheet } from '../../../shared/place/rows';
import { StateText } from '../../../shared/place/state-text';
import { SettingsData } from './settings-data';
import {
  aiAppsStanding,
  assistantStanding,
  licenceStanding,
  membersStanding,
  memoryStanding,
  needsEdition,
  notificationsStanding,
  retentionStanding,
  reviewsStanding,
  secretsStanding,
  SECTION_GROUPS,
  type SectionId,
  signInStanding,
  type Standing,
} from './settings-view';

const UNREAD: Standing = { text: 'Couldn’t read this' };

/**
 * Settings (ADR-0146): every section in one list, each with how it stands, so that most questions
 * are answered without opening anything. A section opens as a page: over the list on a phone,
 * beside it from 72rem, where one is always open.
 */
@Component({
  selector: 'app-settings',
  imports: [ListAndPageFrame, NgIcon, PlacePage, RouterLink, RouterOutlet, Sheet, StateText],
  providers: [
    SettingsData,
    provideIcons({
      lucideAppWindow,
      lucideArchive,
      lucideBadgeCheck,
      lucideBell,
      lucideBuilding2,
      lucideChevronRight,
      lucideClipboardCheck,
      lucideLockKeyhole,
      lucideLogIn,
      lucideMail,
      lucideNotebookPen,
      lucideSparkles,
      lucideUserCheck,
      lucideWebhook,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-list-and-page [at]="data.at">
      <app-place-page list id="settings" [beside]="data.at.beside()">
        <app-sheet>
          <nav aria-label="Sections of the settings" data-testid="settings-sections">
            @for (group of groups(); track group.name) {
              <h2
                class="text-muted-foreground px-4 pt-2.5 pb-1.5 text-[0.8125rem] leading-[1.125rem] font-semibold not-first:border-t"
                [id]="'settings-' + $index"
              >
                {{ group.name }}
              </h2>
              <ul [attr.aria-labelledby]="'settings-' + $index">
                @for (section of group.sections; track section.id) {
                  <li>
                    <a
                      class="hover:bg-accent/50 aria-[current]:bg-accent focus-visible:ring-ring/50 flex min-h-12 items-center gap-3.5 border-t px-4 py-1 outline-none focus-visible:ring-3 focus-visible:ring-inset"
                      [attr.aria-current]="open() === section.id ? 'page' : null"
                      [attr.data-section]="section.id"
                      [routerLink]="['/c', current.id(), 'settings', section.id]"
                    >
                      <ng-icon
                        class="text-muted-foreground shrink-0 text-lg"
                        aria-hidden="true"
                        [name]="section.icon"
                      />
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span
                          class="text-[0.9375rem] leading-[1.1875rem] font-semibold md:text-sm md:leading-[1.1875rem]"
                          >{{ section.name }}</span
                        >
                        <span
                          class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]"
                          data-testid="section-standing"
                        >
                          @if (section.standing?.state; as state) {
                            <app-state [tone]="state.tone">{{ state.text }}</app-state>,
                          }
                          {{ section.standing?.text }}&#8203;</span
                        >
                      </span>
                      @if (!data.at.beside()) {
                        <ng-icon
                          name="lucideChevronRight"
                          class="text-muted-foreground shrink-0 text-lg"
                          aria-hidden="true"
                        />
                      }
                    </a>
                  </li>
                }
              </ul>
            }
          </nav>
        </app-sheet>
      </app-place-page>
      <router-outlet />
    </app-list-and-page>
  `,
})
export class SettingsHome {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly licence = inject(LicenceState);
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly open = this.data.section;

  protected readonly groups = computed(() => {
    const hidden = new Set<SectionId>([
      ...(this.data.canListSecrets() ? [] : ['secrets' as const]),
      ...(this.data.canManageModels()
        ? []
        : (['assistant', 'memory', 'notifications', 'ai-apps'] as const)),
    ]);
    return SECTION_GROUPS.map((group) => ({
      name: group.name,
      sections: group.sections
        .filter((section) => !hidden.has(section.id))
        .map((section) => ({ ...section, standing: this.standings()[section.id] })),
    })).filter((group) => group.sections.length > 0);
  });

  /** How each section stands; undefined while it is read. */
  private readonly standings = computed<Record<SectionId, Standing | undefined>>(() => {
    const data = this.data;
    const licence = this.licence.value();
    return {
      general: { text: this.current.name() ?? '' },
      licence: licence ? licenceStanding(licence) : undefined,
      'sign-in': stands(data.signIn, (signIn) =>
        signInStanding(signIn, data.scim.hasValue() ? data.scim.value() : undefined),
      ),
      members: stands(data.systems, (systems) =>
        membersStanding(
          systems.personalMcpServers,
          data.company.hasValue() && !!data.company.value()?.triggerSubscriptions,
        ),
      ),
      'access-reviews': stands(data.reviews, (reviews) =>
        reviewsStanding(
          reviews.intervalDays,
          data.dueReviews.hasValue() ? (data.dueReviews.value()?.total ?? 0) : 0,
        ),
      ),
      assistant: stands(data.assistant, assistantStanding),
      memory: stands(data.memory, memoryStanding),
      notifications: stands(data.notifications, notificationsStanding),
      limits: { text: 'How much may arrive' },
      'ai-apps': stands(data.aiApps, aiAppsStanding),
      mail: {
        text: this.licence.has('OUTLOOK_ADDIN')
          ? 'Outlook and Gmail'
          : needsEdition('OUTLOOK_ADDIN'),
      },
      secrets: data.secrets.failed()
        ? UNREAD
        : data.secrets.firstLoad()
          ? undefined
          : secretsStanding(data.secrets.items().length, data.secrets.hasMore()),
      retention: stands(data.retention, retentionStanding),
    };
  });

  constructor() {
    // Beside the list a section is always open: the first one, where the address names none.
    effect(() => {
      if (!this.data.at.beside() || this.data.at.openId() || !this.current.id()) return;
      untracked(() =>
        this.router.navigate(['general'], { relativeTo: this.route, replaceUrl: true }),
      );
    });
  }
}

/** How a section stands, from what was read for it: undefined while it is read for the first time. */
function stands<T>(
  from: Resource<T | undefined>,
  of: (value: T) => Standing,
): Standing | undefined {
  if (from.error()) return UNREAD;
  const value = from.hasValue() ? from.value() : undefined;
  return value === undefined ? undefined : of(value);
}
