import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleArrowUp, lucidePlus, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { ChoicePill } from '../../../shared/place/choice-pill';
import { ROWS } from '../../../shared/place/rows';
import { SearchField } from '../../../shared/place/search-field';
import type { SegmentedOption } from '../../../shared/segmented';
import { matchesSearch } from '../../../shared/words';
import { AGENT_SKILLS_MAX } from '../skills/skill-labels';
import type { DraftSkill } from './agent-draft';
import { AgentEditing } from './agent-editing';

/** As many of the library as show before one searches. */
const SHOWN = 12;

/**
 * The editor's section of the agent's skills (ADR-0064): each at the version it pins, which its
 * row's choice moves, and under them the library to add from.
 */
@Component({
  selector: 'app-editor-skills',
  imports: [RouterLink, NgIcon, HlmButton, ChoicePill, ...ROWS, SearchField],
  providers: [provideIcons({ lucideCircleArrowUp, lucidePlus, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3.5 pb-4 lg:pb-0' },
  template: `
    @let d = editing.draft();
    <app-sheet class="max-lg:rounded-none! max-lg:border-x-0! max-lg:border-b">
      <app-row-group
        data-testid="agent-skills"
        [heading]="(editing.saved()?.name ?? 'The agent') + ' has'"
        [count]="d.skills.length"
      >
        @for (k of d.skills; track k.skillId) {
          @let was = saved(k.skillId);
          <li class="flex min-h-14 items-center gap-2 py-2 ps-4 pe-2" [attr.data-skill]="k.skillId">
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="text-[0.9375rem] leading-5 font-semibold wrap-anywhere">{{
                k.name
              }}</span>
              <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
                @if (!was) {
                  <span class="text-primary font-semibold" data-testid="skill-new">New ·</span>
                } @else if (was.version !== k.version) {
                  <span class="text-primary font-semibold" data-testid="skill-moved"
                    >It was v{{ was.version }} ·</span
                  >
                }
                @if (k.deleted) {
                  <span data-testid="skill-deleted">
                    Deleted from the library: it keeps version {{ k.version }}. Once removed, it
                    cannot come back.
                  </span>
                } @else if (k.version < k.latestVersion) {
                  <button
                    type="button"
                    class="text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                    data-testid="update-skill"
                    (click)="editing.pinSkill(k.skillId, k.latestVersion)"
                  >
                    Update to v{{ k.latestVersion }}
                  </button>
                  ·
                }
                @if (!k.deleted) {
                  {{ k.description }}
                }
              </span>
            </span>
            @if (!k.deleted) {
              <app-choice-pill
                [inputId]="'skill-version-' + k.skillId"
                [label]="'Version of ' + k.name"
                [options]="versionsOf(k)"
                [value]="'' + k.version"
                (valueChange)="editing.pinSkill(k.skillId, +$event)"
              />
            }
            <button
              hlmBtn
              variant="ghost"
              size="icon"
              type="button"
              class="text-muted-foreground shrink-0"
              data-testid="remove-skill"
              [attr.aria-label]="'Remove ' + k.name"
              (click)="editing.removeSkill(k.skillId)"
            >
              <ng-icon name="lucideX" aria-hidden="true" />
            </button>
          </li>
        } @empty {
          <li class="text-muted-foreground px-4 py-3 text-[0.8125rem]">
            No skills yet: it works from its instructions alone.
          </li>
        }
      </app-row-group>
    </app-sheet>
    @if (editing.errors().skills; as message) {
      <p class="text-destructive text-sm max-lg:px-4" role="alert" data-error="skills">
        {{ message }}
      </p>
    }

    <section class="flex flex-col gap-2.5" data-testid="skill-library">
      <h3 class="text-muted-foreground text-[0.8125rem] font-semibold max-lg:px-4">
        Add from the library
        @if (addable().length > 0) {
          <span class="ms-1 font-mono text-xs font-medium">{{ addable().length }}</span>
        }
      </h3>
      @if (full()) {
        <p class="text-muted-foreground text-[0.8125rem] max-lg:px-4">
          An agent holds at most {{ max }} skills.
        </p>
      } @else if (editing.libraryRes.isLoading()) {
        <p class="text-muted-foreground text-[0.8125rem] max-lg:px-4">Loading the library…</p>
      } @else if (editing.libraryRes.error()) {
        <p class="text-destructive text-[0.8125rem] max-lg:px-4" role="alert">
          Couldn't load the library.
        </p>
      } @else if (editing.library().length === 0) {
        <p
          class="text-muted-foreground text-[0.8125rem] max-lg:px-4"
          data-testid="no-addable-skills"
        >
          The library has no skill you see yet.
          <a
            class="text-primary font-semibold underline-offset-2 hover:underline"
            [routerLink]="['/c', companyId(), 'skills', 'new']"
            >Make one</a
          >
        </p>
      } @else if (addable().length === 0 && !q().trim()) {
        <p
          class="text-muted-foreground text-[0.8125rem] max-lg:px-4"
          data-testid="no-addable-skills"
        >
          It has every skill you see.
        </p>
      } @else {
        <app-search-field class="max-lg:px-4" label="Find a skill" inputId="skill-find" [(q)]="q" />
        <app-sheet class="max-lg:rounded-none! max-lg:border-x-0! max-lg:border-y">
          <app-row-group label="Skills you can add">
            @for (k of shown(); track k.id) {
              <li>
                <button
                  app-setting
                  type="button"
                  [name]="k.name"
                  [value]="k.description"
                  [opens]="false"
                  [attr.data-add-skill]="k.id"
                  (click)="editing.addSkill(k)"
                >
                  <ng-icon
                    settingEnd
                    name="lucidePlus"
                    class="text-primary shrink-0 text-xl"
                    aria-label="Add"
                  />
                </button>
              </li>
            } @empty {
              <li
                class="text-muted-foreground px-4 py-3 text-[0.8125rem]"
                data-testid="no-addable-skills"
              >
                No skill you can add matches.
              </li>
            }
            @if (addable().length > shown().length) {
              <li>
                <button
                  type="button"
                  class="text-primary hover:bg-accent/50 focus-visible:ring-ring/50 min-h-12 w-full px-4 text-start text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset"
                  (click)="all.set(true)"
                >
                  {{ addable().length - shown().length }} more
                </button>
              </li>
            }
          </app-row-group>
        </app-sheet>
      }
    </section>
  `,
})
export class EditorSkills {
  protected readonly editing = inject(AgentEditing);

  readonly companyId = input.required<string>();

  protected readonly max = AGENT_SKILLS_MAX;
  protected readonly q = signal('');
  protected readonly all = signal(false);
  protected readonly full = computed(() => this.editing.draft().skills.length >= AGENT_SKILLS_MAX);

  /** The library's skills the agent does not have, matching what was typed. */
  protected readonly addable = computed(() => {
    const on = new Set(this.editing.draft().skills.map((k) => k.skillId));
    return this.editing
      .library()
      .filter((k) => !on.has(k.id) && matchesSearch(this.q(), [k.name, k.description]));
  });
  protected readonly shown = computed(() =>
    this.all() || this.q().trim() ? this.addable() : this.addable().slice(0, SHOWN),
  );

  constructor() {
    this.editing.libraryWanted.set(true);
  }

  /** As the saved agent pins it; none for a skill the change adds. */
  protected saved(skillId: string): DraftSkill | undefined {
    const before = this.editing.before();
    // Each skill of a new agent is new: no need to say so.
    if (!before) return this.editing.draft().skills.find((k) => k.skillId === skillId);
    return before.skills.find((k) => k.skillId === skillId);
  }

  /** Every version: none is ever removed. */
  protected versionsOf(skill: DraftSkill): SegmentedOption[] {
    return Array.from({ length: skill.latestVersion }, (_, i) => {
      const version = skill.latestVersion - i;
      return { value: `${version}`, label: `v${version}` };
    });
  }
}
