import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideTrash2 } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { ACCESS_LABELS, TOOL_EFFECT_LABELS } from '../../../shared/labels';
import { ChoicePill } from '../../../shared/place/choice-pill';
import { Option } from '../../../shared/place/fields';
import { ROWS } from '../../../shared/place/rows';
import type { SegmentedOption } from '../../../shared/segmented';
import { capitalised, plural } from '../../../shared/words';
import { TOOL_CHOICE_BEFORE, toolChoiceOf } from './agent-changes';
import {
  asksSinceItWrites,
  CODE_HOST_KINDS,
  type DraftSystem,
  type DraftTool,
} from './agent-draft';
import { AgentEditing } from './agent-editing';
import { EditorToolChoice } from './editor-tool-choice';

const ACCESS_CHOICES: readonly SegmentedOption[] = [
  { value: 'READ', label: capitalised(ACCESS_LABELS.READ) },
  { value: 'WRITE', label: capitalised(ACCESS_LABELS.WRITE) },
];

/** As many of the tools it also offers as show before "N more". */
const MORE_SHOWN = 3;

/** A tool as its row says it. */
interface ToolRow {
  readonly tool: DraftTool;
  /** What the change did to it. */
  readonly changed: string;
}

/**
 * One system of the agent in its editor: what the agent may do with each of its tools, the tools it
 * also offers, and for a code host the repositories it works in. Under its name in a list
 * (`inline`), or on a phone a screen of its own, where the tools stand by what they do.
 */
@Component({
  selector: 'app-editor-system',
  imports: [NgTemplateOutlet, NgIcon, HlmButton, ChoicePill, EditorToolChoice, Option, ...ROWS],
  providers: [provideIcons({ lucidePlus, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col', '[class.pb-4]': '!inline()' },
  template: `
    @let s = system();
    <ng-template #rows let-list>
      @for (row of list; track row.tool.name) {
        @let t = row.tool;
        <li
          class="flex min-h-14 items-center gap-3 px-4 py-2"
          [class.bg-destructive/5]="isError(t.name)"
          [attr.data-tool]="t.name"
          [attr.data-error-tool]="isError(t.name) || null"
        >
          <span class="flex min-w-0 flex-1 flex-col">
            <span
              class="text-[0.9375rem] leading-5 wrap-anywhere lg:text-sm"
              [class.font-semibold]="inline()"
              [class.text-muted-foreground]="!t.offered"
              >{{ t.title || t.name }}</span
            >
            <span
              class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty empty:hidden"
              data-effect
            >
              @if (!t.offered) {
                No longer offered: its system does not serve it
              } @else if (asksSinceItWrites(t)) {
                <span data-testid="asks-since-it-writes"
                  >It was allowed while it only read. It writes now, so it asks until you allow it
                  again.</span
                >
              } @else {
                @if (inline()) {
                  {{ effectOf(t) }}
                }
                @if (row.changed) {
                  @if (inline()) {
                    ·
                  }
                  <span class="text-primary">{{
                    inline() ? row.changed : capitalised(row.changed)
                  }}</span>
                }
              }
            </span>
          </span>
          @if (t.offered) {
            <app-editor-tool-choice
              [tool]="t"
              [system]="s.name"
              [changed]="!!row.changed"
              (chosen)="editing.chooseTool(s.systemId, t.name, $event)"
              (removed)="editing.removeTool(s.systemId, t.name)"
            />
          } @else {
            <button
              hlmBtn
              variant="outline"
              size="sm"
              type="button"
              [attr.aria-label]="'Remove ' + (t.title || t.name)"
              (click)="editing.removeTool(s.systemId, t.name)"
            >
              Remove
            </button>
          }
        </li>
      }
    </ng-template>

    @if (inline()) {
      <ul class="divide-y" [attr.aria-label]="'Tools of ' + s.name">
        <ng-container
          [ngTemplateOutlet]="rows"
          [ngTemplateOutletContext]="{ $implicit: tools() }"
        />
      </ul>
    } @else {
      @for (group of groups(); track group.heading) {
        <app-row-group [heading]="group.heading" [count]="group.rows.length">
          <ng-container
            [ngTemplateOutlet]="rows"
            [ngTemplateOutletContext]="{ $implicit: group.rows }"
          />
        </app-row-group>
      }
    }
    @if (tools().length === 0) {
      <p class="text-muted-foreground px-4 py-3 text-[0.8125rem]">
        It uses no tool of {{ s.name }}{{ codeHost() ? ', only its repositories' : '' }}.
      </p>
    }

    @if (more().length > 0) {
      <div class="border-t" data-testid="more-tools">
        @if (inline() && !showMore()) {
          <button
            type="button"
            class="text-primary hover:bg-accent/50 focus-visible:ring-ring/50 flex min-h-11 w-full items-center gap-2 px-4 text-start text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset"
            data-testid="show-more-tools"
            (click)="showMore.set(true)"
          >
            <ng-icon name="lucidePlus" aria-hidden="true" />
            {{ plural(more().length, 'more tool') }} it offers
          </button>
        } @else {
          <app-row-group heading="It also offers" [count]="more().length">
            @for (t of moreShown(); track t.name) {
              <li>
                <button
                  app-setting
                  type="button"
                  [name]="t.title || t.name"
                  [value]="
                    effectOf(t) +
                    (t.mode === 'ALLOW' ? ', allowed when added' : ', asks first when added')
                  "
                  [opens]="false"
                  [attr.data-add-tool]="t.name"
                  (click)="editing.addTool(s.systemId, t)"
                >
                  <ng-icon
                    settingEnd
                    name="lucidePlus"
                    class="text-primary shrink-0 text-xl"
                    aria-label="Add"
                  />
                </button>
              </li>
            }
            @if (more().length > moreShown().length) {
              <li>
                <button
                  type="button"
                  class="text-primary hover:bg-accent/50 focus-visible:ring-ring/50 min-h-12 w-full px-4 text-start text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset"
                  data-testid="show-more-tools"
                  (click)="showMore.set(true)"
                >
                  {{ more().length - moreShown().length }} more
                </button>
              </li>
            }
          </app-row-group>
        }
      </div>
    }

    @if (codeHost()) {
      @let repos = editing.repositoriesOf(s.systemId);
      <div
        [class]="inline() ? 'border-t' : 'order-first border-b'"
        [attr.data-repositories-of]="s.systemId"
      >
        <app-row-group heading="Repositories it works in" [count]="picked()">
          @for (r of repos.items; track r.id) {
            @let access = editing.accessTo(r.id);
            <li class="flex min-h-12 items-center gap-3 px-4" [attr.data-repository]="r.id">
              <app-option
                many
                class="min-w-0 flex-1 font-mono"
                [heading]="r.name"
                [checked]="!!access"
                (picked)="editing.toggleRepository(r, $event)"
              />
              @if (access) {
                <app-choice-pill
                  [inputId]="'access-' + r.id"
                  [label]="'Access to ' + r.name"
                  [options]="accessChoices"
                  [value]="access"
                  (valueChange)="editing.setAccess(r.id, $event)"
                />
              }
            </li>
            @if (
              editing.errorAt()?.repositoryId === r.id && editing.errors().repositories;
              as message
            ) {
              <li
                class="text-destructive bg-destructive/5 px-4 py-2 text-[0.8125rem] outline-none"
                role="alert"
                tabindex="-1"
                data-error-at
                data-error="repositories"
              >
                {{ message }}
              </li>
            }
          } @empty {
            <li class="text-muted-foreground px-4 py-3 text-[0.8125rem] text-pretty">
              @if (repos.state === 'loading') {
                Loading its repositories…
              } @else if (repos.state === 'error') {
                Couldn’t load its repositories.
              } @else {
                It lists no repositories yet. An admin adds them on the system’s page.
              }
            </li>
          }
        </app-row-group>
        @if (repos.items.length > 0) {
          <p class="text-muted-foreground px-4 pt-1 pb-3.5 text-xs text-pretty">
            Read-only is cloned and never pushed. Read and write may push a branch and open a change
            request.
          </p>
        }
      </div>
    }

    @if (editing.errorAt()?.systemId === s.systemId && editing.errors().systems; as message) {
      <p
        class="text-destructive border-t px-4 py-2.5 text-[0.8125rem] outline-none"
        role="alert"
        tabindex="-1"
        data-error-at
        data-error="systems"
      >
        {{ message }}
      </p>
    }

    @if (!inline()) {
      <div class="border-t px-2 pt-2">
        <button
          hlmBtn
          variant="ghost"
          type="button"
          class="text-destructive h-11 px-2"
          data-testid="remove-system"
          (click)="removed.emit()"
        >
          <ng-icon name="lucideTrash2" aria-hidden="true" />
          Remove {{ s.name }} from the agent
        </button>
      </div>
    }
  `,
})
export class EditorSystem {
  protected readonly editing = inject(AgentEditing);

  readonly system = input.required<DraftSystem>();
  /** Unfolded under its row, rather than a screen of its own. */
  readonly inline = input(false, { transform: booleanAttribute });
  readonly removed = output<void>();

  protected readonly accessChoices = ACCESS_CHOICES;
  protected readonly asksSinceItWrites = asksSinceItWrites;
  protected readonly capitalised = capitalised;
  protected readonly plural = plural;
  protected readonly showMore = signal(false);

  protected readonly codeHost = computed(() => CODE_HOST_KINDS.has(this.system().kind));
  /** What may change something first, as it matters more. */
  protected readonly tools = computed<readonly ToolRow[]>(() => {
    const before = this.editing.before();
    const was = before?.systems.find((s) => s.systemId === this.system().systemId);
    const rows = this.system().tools.map((tool): ToolRow => {
      const old = was?.tools.find((t) => t.name === tool.name);
      const changed = !was
        ? ''
        : !old
          ? 'new'
          : toolChoiceOf(old) === toolChoiceOf(tool)
            ? ''
            : TOOL_CHOICE_BEFORE[toolChoiceOf(old)];
      return { tool, changed };
    });
    return [...rows.filter((r) => !reads(r.tool)), ...rows.filter((r) => reads(r.tool))];
  });
  protected readonly groups = computed(() =>
    [
      { heading: 'Writes', rows: this.tools().filter((r) => !reads(r.tool)) },
      { heading: 'Reads', rows: this.tools().filter((r) => reads(r.tool)) },
    ].filter((group) => group.rows.length > 0),
  );
  protected readonly more = computed(() => this.editing.moreTools(this.system()));
  protected readonly moreShown = computed(() =>
    this.inline() || this.showMore() || this.more().length <= MORE_SHOWN + 1
      ? this.more()
      : this.more().slice(0, MORE_SHOWN),
  );
  protected readonly picked = computed(
    () =>
      this.editing.draft().repositories.filter((r) => r.systemId === this.system().systemId)
        .length || undefined,
  );

  protected effectOf(tool: DraftTool): string {
    return tool.effect ? TOOL_EFFECT_LABELS[tool.effect] : '';
  }

  /** The tool a refused save named. */
  protected isError(tool: string): boolean {
    const at = this.editing.errorAt();
    return !!at && at.systemId === this.system().systemId && at.tool === tool;
  }
}

function reads(tool: DraftTool): boolean {
  return tool.effect === 'READ';
}
