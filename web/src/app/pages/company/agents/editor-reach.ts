import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronDown,
  lucideChevronRight,
  lucidePlus,
  lucideTrash2,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { ExternalSystem } from '../../../api/generated/models';
import { mediaQuery, WIDE_SCREEN } from '../../../core/media-query';
import { SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { Field } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { SearchField } from '../../../shared/place/search-field';
import { SYSTEM_ICON_SET, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { matchesSearch } from '../../../shared/words';
import { systemText } from './agent-changes';
import type { DraftSystem } from './agent-draft';
import { AgentEditing } from './agent-editing';
import { EditorSystem } from './editor-system';

/**
 * The editor's section of what the agent may use: its systems, each with its tools (and a code
 * host's repositories) under its row, on a phone on a screen of its own; and the network hosts its
 * runs may reach besides. Adding one opens over the page.
 */
@Component({
  selector: 'app-editor-reach',
  imports: [
    NgIcon,
    HlmButton,
    HlmInput,
    HlmSpinner,
    EditorSystem,
    Field,
    ...PANEL,
    ...ROWS,
    SearchField,
  ],
  providers: [
    provideIcons({
      ...SYSTEM_ICON_SET,
      lucideChevronDown,
      lucideChevronRight,
      lucidePlus,
      lucideTrash2,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3 pb-4 lg:pb-0' },
  template: `
    @let d = editing.draft();
    @if (editing.twoApprovers(); as two) {
      <p
        class="bg-muted text-muted-foreground rounded-[14px] px-3.5 py-2.5 text-[0.8125rem] text-pretty max-lg:mx-4 max-lg:mt-3.5"
        data-testid="two-approvers-hint"
      >
        {{ two.text }}
        @if (two.warning) {
          <span
            class="text-destructive mt-1 block font-semibold"
            role="alert"
            data-testid="two-approvers-warning"
            >{{ two.warning }}</span
          >
        }
      </p>
    }
    <section data-testid="editor-systems">
      @if (!wide()) {
        <app-sheet class="max-md:border-b">
          <app-row-group heading="Systems" [count]="d.systems.length || undefined">
            @for (s of d.systems; track s.systemId) {
              <li [attr.data-system]="s.systemId">
                <button app-setting type="button" [name]="s.name" (click)="opened.emit(s.systemId)">
                  <app-tile settingLead [icon]="icons[s.kind]" />
                  <ng-container settingValue>
                    @if (changed(s)) {
                      <span class="text-primary font-semibold" data-state>Changed</span> ·
                    }
                    {{ textOf(s) }}
                  </ng-container>
                </button>
              </li>
            } @empty {
              <li class="text-muted-foreground px-4 py-3 text-[0.8125rem]" data-testid="no-systems">
                None yet: it works only in its workspace.
              </li>
            }
          </app-row-group>
        </app-sheet>
      } @else if (d.systems.length === 0) {
        <p
          class="text-muted-foreground rounded-[14px] border border-dashed px-4 py-3.5 text-sm"
          data-testid="no-systems"
        >
          No systems yet: it works only in its workspace.
        </p>
      } @else {
        <div class="flex flex-col gap-3">
          @for (s of d.systems; track s.systemId) {
            @let isOpen = open().includes(s.systemId);
            <app-sheet [attr.data-system]="s.systemId">
              <!-- The whole row opens the system, under the button that removes it. -->
              <div class="relative flex items-center gap-1 pe-2">
                <button
                  type="button"
                  class="hover:after:bg-accent/50 focus-visible:after:ring-ring/50 flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-start outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-3 focus-visible:after:ring-inset"
                  [id]="'system-toggle-' + s.systemId"
                  [attr.aria-expanded]="isOpen"
                  [attr.aria-controls]="isOpen ? 'system-body-' + s.systemId : null"
                  (click)="toggle(s.systemId)"
                >
                  <app-tile [icon]="icons[s.kind]" />
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="truncate text-sm font-semibold">{{ s.name }}</span>
                    <span
                      class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]"
                    >
                      @if (changed(s)) {
                        <span class="text-primary font-semibold" data-state>Changed</span> ·
                      }
                      {{ textOf(s) }}
                    </span>
                  </span>
                </button>
                <button
                  hlmBtn
                  variant="ghost"
                  size="icon"
                  type="button"
                  class="text-muted-foreground relative shrink-0"
                  data-testid="remove-system"
                  [attr.aria-label]="'Remove ' + s.name"
                  [title]="'Remove ' + s.name"
                  (click)="editing.removeSystem(s.systemId)"
                >
                  <ng-icon name="lucideTrash2" aria-hidden="true" />
                </button>
                <span
                  class="text-muted-foreground flex size-9 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <ng-icon
                    name="lucideChevronDown"
                    class="text-lg transition-transform motion-reduce:transition-none"
                    [class.rotate-180]="isOpen"
                  />
                </span>
              </div>
              @if (isOpen) {
                <app-editor-system
                  inline
                  class="border-t"
                  [id]="'system-body-' + s.systemId"
                  [system]="s"
                />
              }
            </app-sheet>
          }
        </div>
      }
      <button
        hlmBtn
        variant="outline"
        type="button"
        class="mt-3 max-lg:ms-4 max-md:h-11"
        data-testid="add-system"
        (click)="openPicker()"
      >
        <ng-icon name="lucidePlus" aria-hidden="true" />
        Add a system
      </button>
      @if (!shownAt('systems') && editing.errors().systems; as message) {
        <p class="text-destructive mt-2 text-sm max-lg:px-4" role="alert" data-error="systems">
          {{ message }}
        </p>
      }
      @if (!shownAt('repositories') && editing.errors().repositories; as message) {
        <p class="text-destructive mt-2 text-sm max-lg:px-4" role="alert" data-error="repositories">
          {{ message }}
        </p>
      }
    </section>

    <section data-testid="editor-hosts">
      <app-sheet class="max-md:border-y">
        <app-row-group heading="Network hosts" [count]="d.hosts.length || undefined">
          @for (h of d.hosts; track h.host) {
            <li class="flex min-h-14 items-center gap-2 py-2 ps-4 pe-2" [attr.data-host]="h.host">
              <span class="flex min-w-0 flex-1 flex-col">
                <code class="font-mono text-[0.8125rem] leading-5 font-semibold break-all">{{
                  h.host
                }}</code>
                <span
                  class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty"
                  >{{ h.reason || 'No reason given' }}</span
                >
              </span>
              <button
                hlmBtn
                variant="ghost"
                size="icon"
                type="button"
                class="text-muted-foreground shrink-0"
                [attr.aria-label]="'Remove ' + h.host"
                (click)="editing.removeHost(h.host)"
              >
                <ng-icon name="lucideX" aria-hidden="true" />
              </button>
            </li>
          } @empty {
            <li class="text-muted-foreground px-4 py-3 text-[0.8125rem]" data-testid="no-hosts">
              None: its systems need no entry here.
            </li>
          }
        </app-row-group>
      </app-sheet>
      <div class="mt-3 flex flex-col items-start gap-2.5 max-lg:px-4">
        <button
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:h-11"
          data-testid="add-host"
          (click)="openHost()"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
          Add a host
        </button>
        @if (editing.errors().hosts; as message) {
          <p class="text-destructive text-sm" role="alert" data-error="hosts">{{ message }}</p>
        }
        <p class="text-muted-foreground text-xs text-pretty">
          Such as a package registry. It asks when it needs any other host.
        </p>
      </div>
    </section>

    <app-panel
      bare
      heading="Add a system"
      testId="system-picker"
      [open]="picking()"
      (closed)="picking.set(false)"
    >
      @if (editing.addable().length > 0) {
        <app-search-field
          class="px-4 pb-3 md:px-5"
          label="Find a system by name or kind"
          inputId="system-find"
          [(q)]="q"
        />
      }
      <ul class="divide-y border-y" aria-label="Systems you can add">
        @for (s of found(); track s.id) {
          <li>
            <button
              app-setting
              type="button"
              [name]="s.name"
              [value]="kinds[s.kind]"
              [opens]="false"
              [disabled]="!!editing.adding()"
              [attr.data-add-system]="s.id"
              (click)="add(s)"
            >
              <app-tile settingLead [icon]="icons[s.kind]" />
              @if (editing.adding() === s.id) {
                <hlm-spinner settingEnd aria-hidden="true" />
              } @else {
                <ng-icon
                  settingEnd
                  name="lucidePlus"
                  class="text-primary shrink-0 text-xl"
                  aria-label="Add"
                />
              }
            </button>
          </li>
        } @empty {
          <li
            class="text-muted-foreground px-4 py-4 text-sm text-pretty md:px-5"
            data-testid="no-system-matches"
          >
            @if (editing.systemsRes.isLoading()) {
              Loading the company’s systems…
            } @else if (editing.systemsRes.error()) {
              <span class="text-destructive" role="alert"
                >Couldn't load the company’s systems.</span
              >
            } @else if (editing.systems().length === 0) {
              The company has no systems yet. An admin adds them.
            } @else if (q().trim()) {
              No system you can add matches “{{ q().trim() }}”.
            } @else {
              It uses every system of the company.
            }
          </li>
        }
      </ul>
      @if (editing.errors().systems; as message) {
        <p class="text-destructive px-4 pt-3 text-sm md:px-5" role="alert">{{ message }}</p>
      }
      <p class="text-muted-foreground px-4 pt-3 pb-5 text-xs text-pretty md:px-5">
        Its reads start as Allowed. Its writes, and tools nobody confirmed, ask first.
      </p>
    </app-panel>

    <app-panel
      width="narrow"
      heading="Add a host"
      testId="host-panel"
      [open]="addingHost()"
      (closed)="addingHost.set(false)"
    >
      <form
        class="flex flex-col gap-4"
        id="new-host-form"
        novalidate
        (submit)="$event.preventDefault(); addHost()"
      >
        <app-field
          name="Host"
          for="new-host"
          data-field="new-host"
          hint="Its name only, without https:// or a path."
          hintId="new-host-hint"
          [error]="hostError()"
        >
          <input
            hlmInput
            id="new-host"
            class="w-full font-mono"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            inputmode="url"
            placeholder="registry.npmjs.org"
            aria-describedby="new-host-hint"
            [value]="host()"
            [forceInvalid]="!!hostError()"
            (input)="host.set($any($event.target).value); hostError.set(null)"
          />
        </app-field>
        <app-field name="Why it needs it (optional)" for="new-host-reason">
          <input
            hlmInput
            id="new-host-reason"
            class="w-full"
            autocomplete="off"
            maxlength="500"
            [value]="reason()"
            (input)="reason.set($any($event.target).value)"
          />
        </app-field>
      </form>
      <ng-container panelFoot>
        <button hlmBtn variant="outline" type="button" (click)="addingHost.set(false)">
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="new-host-form"
          class="max-md:flex-1"
          data-testid="save-host"
        >
          Add
        </button>
      </ng-container>
    </app-panel>
  `,
})
export class EditorReach {
  protected readonly editing = inject(AgentEditing);

  /** On a narrow screen a system opens on a screen of its own, which is the page's. */
  readonly opened = output<string>();

  protected readonly wide = mediaQuery(WIDE_SCREEN);
  protected readonly icons = SYSTEM_KIND_ICONS;
  protected readonly kinds = SYSTEM_KIND_LABELS;

  /** The systems whose tools show: the first, or the one a refused save names, until one is picked. */
  protected readonly open = linkedSignal<string | undefined, readonly string[]>({
    source: () => this.editing.errorAt()?.systemId,
    computation: (wrong, before) => {
      const known =
        before?.value ??
        this.editing
          .draft()
          .systems.slice(0, 1)
          .map((s) => s.systemId);
      return wrong && !known.includes(wrong) ? [...known, wrong] : known;
    },
  });

  // --- Adding ------------------------------------------------------------------------------------

  protected readonly picking = signal(false);
  protected readonly q = signal('');
  protected readonly found = computed(() =>
    this.editing
      .addable()
      .filter((s) => matchesSearch(this.q(), [s.name, s.handle, SYSTEM_KIND_LABELS[s.kind]])),
  );

  protected readonly addingHost = signal(false);
  protected readonly host = signal('');
  protected readonly reason = signal('');
  protected readonly hostError = signal<string | null>(null);

  private readonly changedSystems = computed(() => {
    const ids = new Set<string>();
    const d = this.editing.draft();
    for (const change of this.editing.changes()) {
      const [kind, id] = change.key.split(':');
      if (kind === 'system' || kind === 'tool') ids.add(id);
      const repository =
        kind === 'repository' &&
        (d.repositories.find((r) => r.repositoryId === id) ??
          this.editing.before()?.repositories.find((r) => r.repositoryId === id));
      if (repository) ids.add(repository.systemId);
    }
    return ids;
  });

  protected changed(system: DraftSystem): boolean {
    return this.changedSystems().has(system.systemId);
  }

  protected textOf(system: DraftSystem): string {
    return systemText(this.editing.draft(), system);
  }

  protected toggle(systemId: string): void {
    this.open.update((open) =>
      open.includes(systemId) ? open.filter((id) => id !== systemId) : [...open, systemId],
    );
  }

  /** Whether a refused save's message stands at what it named, rather than here. */
  protected shownAt(field: 'systems' | 'repositories'): boolean {
    const at = this.editing.errorAt();
    if (at?.field !== field) return false;
    const d = this.editing.draft();
    const systemId = at.repositoryId
      ? d.repositories.find((r) => r.repositoryId === at.repositoryId)?.systemId
      : d.systems.find((s) => s.systemId === at.systemId)?.systemId;
    return !!systemId && this.wide() && this.open().includes(systemId);
  }

  protected openPicker(): void {
    this.q.set('');
    this.editing.clearError('systems');
    this.picking.set(true);
  }

  protected async add(system: ExternalSystem): Promise<void> {
    if (!(await this.editing.addSystem(system.id))) return;
    this.picking.set(false);
    this.open.update((open) => [...open, system.id]);
    if (!this.wide()) this.opened.emit(system.id);
  }

  protected openHost(): void {
    this.host.set('');
    this.reason.set('');
    this.hostError.set(null);
    this.addingHost.set(true);
  }

  protected addHost(): void {
    const problem = this.editing.addHost(this.host(), this.reason());
    this.hostError.set(problem);
    if (!problem) this.addingHost.set(false);
  }
}
