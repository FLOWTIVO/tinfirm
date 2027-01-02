import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { form, FormField, maxLength, pattern, required, submit } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideFolderGit2, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  addSystemRepository,
  listSystemRepositories,
  removeSystemRepository,
} from '../../../api/generated/functions';
import type {
  ExternalSystem,
  SystemRepository,
  SystemRepositoryCreateRequest,
} from '../../../api/generated/models';
import { mapSubmissionError } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { pagedResource, sameParams } from '../../../core/paged-resource';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { shownError } from '../../../shared/forms';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { systemKind } from './system-kinds';

const PAGE_SIZE = 200;
const FORBIDDEN = { 'status:403': 'Only owners and admins can change the company’s repositories.' };

/** An https address without credentials, a query or a fragment. */
const REPOSITORY_URL = /^https:\/\/[^\s/@?#]+\/[^\s?#]+$/;

/**
 * A code host's repositories (the web plan §5, Systems): agents get them in their workspace by
 * name, read-only or with writes as their definition and the account say. Owners and admins add one
 * by its URL on the system's host (`openAdd`, the page's button) and remove it; everyone who sees
 * the system reads the list. It says how many it holds (`count`, "200+" while more pages wait).
 */
@Component({
  selector: 'app-system-repositories',
  imports: [
    ConfirmDialog,
    ErrorAlert,
    ErrorState,
    FormField,
    HlmButton,
    HlmInput,
    HlmSpinner,
    ListSkeleton,
    LoadMore,
    NgIcon,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
  ],
  providers: [provideIcons({ lucideFolderGit2, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'system-repositories' },
  template: `
    <p class="text-muted-foreground px-4 py-3 text-[0.8125rem] text-pretty @2xl:px-4.5">
      Agents may clone these. Each person clones with the account they act with, so a read-only one
      never pushes.
    </p>
    @if (repositories.failed()) {
      <app-error-state
        class="block px-4 pb-4"
        heading="Couldn't load the repositories"
        [error]="repositories.error()"
        (retry)="repositories.retry()"
      />
    } @else if (repositories.firstLoad()) {
      <app-list-skeleton class="block px-4 pb-4" [rows]="4" />
    } @else if (repositories.empty()) {
      <p class="text-muted-foreground border-t px-4 py-6 text-sm" data-testid="repositories-empty">
        No repository yet.
      </p>
    } @else {
      <div class="border-t">
        <app-row-group label="Repositories">
          @for (repository of repositories.items(); track repository.id) {
            <li
              class="flex items-center pe-1.5"
              [attr.data-testid]="'repository-' + repository.name"
            >
              <div
                app-setting
                icon="lucideFolderGit2"
                [opens]="false"
                [name]="repository.name"
                [value]="
                  (repository.defaultBranch ? repository.defaultBranch + ' · ' : '') +
                  repository.url
                "
              ></div>
              @if (canManage()) {
                <button
                  hlmBtn
                  variant="ghost"
                  size="icon"
                  type="button"
                  class="text-muted-foreground shrink-0 text-lg"
                  [attr.aria-label]="'Remove ' + repository.name"
                  [title]="'Remove ' + repository.name"
                  (click)="removing.ask(repository)"
                >
                  <ng-icon name="lucideX" aria-hidden="true" />
                </button>
              }
            </li>
          }
        </app-row-group>
      </div>
      @if (repositories.hasMore()) {
        <div class="flex justify-center border-t p-3"><app-load-more [list]="repositories" /></div>
      }
    }

    <app-panel
      testId="repository-dialog"
      heading="Add a repository"
      [open]="addOpen()"
      (closed)="addOpen.set(false)"
    >
      <form
        id="repository-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="onAddSubmit($event)"
      >
        <app-error-alert [message]="addError()" />
        <app-field
          name="Address"
          for="repository-url"
          [hint]="hint()"
          [error]="shownError(addForm.url)"
        >
          <input
            hlmInput
            id="repository-url"
            type="url"
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            [placeholder]="placeholder()"
            [formField]="addForm.url"
          />
        </app-field>
        <app-field
          name="Default branch"
          for="repository-branch"
          [hint]="'Empty: as on ' + system().name + '.'"
          [error]="shownError(addForm.defaultBranch)"
        >
          <input
            hlmInput
            id="repository-branch"
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            placeholder="main"
            [formField]="addForm.defaultBranch"
          />
        </app-field>
      </form>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="addOpen.set(false)"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="repository-form"
        class="max-md:flex-1"
        data-testid="repository-save"
        [disabled]="addForm().submitting()"
      >
        @if (addForm().submitting()) {
          <hlm-spinner aria-hidden="true" />
        }
        Add
      </button>
    </app-panel>

    <app-confirm-dialog
      confirmLabel="Remove repository"
      [open]="removing.open()"
      [heading]="'Remove ' + removing.subject()?.name + '?'"
      [busy]="removing.busy()"
      [error]="removing.error()"
      (confirm)="confirmRemove()"
      (closed)="removing.close()"
    >
      Agents no longer get it in new workspaces. The repository itself stays where it is.
    </app-confirm-dialog>
  `,
})
export class SystemRepositories {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** How many it holds, once read. */
  readonly count = output<string>();

  protected readonly shownError = shownError;
  protected readonly hint = computed(
    () => systemKind(this.system().kind).repositories?.hint ?? 'Its https address.',
  );
  protected readonly placeholder = computed(
    () => systemKind(this.system().kind).repositories?.placeholder ?? '',
  );

  private readonly key = computed(
    () => ({ companyId: this.companyId(), systemId: this.system().id }),
    { equal: sameParams },
  );
  protected readonly repositories = pagedResource<
    SystemRepository,
    { companyId: string; systemId: string }
  >({
    params: () => this.key(),
    load: (params, cursor) =>
      this.api.invoke(listSystemRepositories, { ...params, limit: PAGE_SIZE, cursor }),
  });

  constructor() {
    effect(() => {
      if (this.repositories.firstLoad() || this.repositories.failed()) return;
      const n = this.repositories.items().length;
      const count = this.repositories.hasMore() ? `${n}+` : String(n);
      untracked(() => this.count.emit(count));
    });
  }

  // --- Add ----------------------------------------------------------------------------------

  protected readonly addOpen = signal(false);
  protected readonly addModel = signal({ url: '', defaultBranch: '' });
  protected readonly addError = signal<string | null>(null);
  protected readonly addForm = form(this.addModel, (path) => {
    required(path.url, { message: 'Enter the repository’s address.' });
    maxLength(path.url, 500, { message: 'At most 500 characters.' });
    pattern(path.url, REPOSITORY_URL, {
      message: 'An https address, without a password, a query or a fragment.',
    });
    maxLength(path.defaultBranch, 255, { message: 'At most 255 characters.' });
  });

  openAdd(): void {
    this.addModel.set({ url: '', defaultBranch: '' });
    this.addForm().reset();
    this.addError.set(null);
    this.addOpen.set(true);
  }

  protected onAddSubmit(event: Event): void {
    event.preventDefault();
    this.addError.set(null);
    void submit(this.addForm, async () => {
      const body: SystemRepositoryCreateRequest = { url: this.addModel().url.trim() };
      const branch = this.addModel().defaultBranch.trim();
      if (branch) body.defaultBranch = branch;
      try {
        const added = await this.api.invoke(addSystemRepository, { ...this.key(), body });
        this.addOpen.set(false);
        this.repositories.refresh();
        this.notify.success(`${added.name} added`);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.addForm, error, {
          codeFields: { DUPLICATE_REPOSITORY: 'url' },
          overrides: FORBIDDEN,
        });
        this.addError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }

  // --- Remove -------------------------------------------------------------------------------

  protected readonly removing = new Confirmation<SystemRepository>();

  protected async confirmRemove(): Promise<void> {
    const repository = await this.removing.run(
      (repository) =>
        this.api.invoke(removeSystemRepository, {
          ...this.key(),
          repositoryId: repository.id,
        }),
      FORBIDDEN,
    );
    if (!repository) return;
    this.repositories.update((items) => items.filter((r) => r.id !== repository.id));
    this.notify.success(`${repository.name} removed`);
  }
}
