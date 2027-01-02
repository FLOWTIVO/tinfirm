import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { listGroups, replaceServiceIdentityUsers } from '../../../api/generated/functions';
import type { ServiceIdentity } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { ErrorAlert } from '../../../shared/error-alert';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { plural } from '../../../shared/words';
import { IDENTITY_MESSAGES } from './identity-labels';

/**
 * Who may use a service account (ADR-0072): the groups whose members may pick it, what it borrows
 * and its budget in what they set up, such as a trigger. An Owner always may. It is not lending:
 * that an account of a system acts in a group's own conversations is set on the system's page.
 */
@Component({
  selector: 'app-identity-users-dialog',
  imports: [HlmButton, HlmSpinner, ErrorAlert, ...FIELDS, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="users-dialog"
      width="narrow"
      heading="Who may use it"
      description="Their members may pick it in what they set up, such as a trigger. An Owner always may."
      [open]="open()"
      (closed)="open.set(false)"
    >
      <div class="flex flex-col gap-3">
        <app-error-alert [message]="error()" />
        <div role="group" aria-label="Groups" class="flex flex-col" data-testid="users-picker">
          @if (groups.isLoading()) {
            <p class="text-muted-foreground text-sm" role="status">Loading the groups…</p>
          } @else if (groups.error(); as failed) {
            <p class="text-destructive text-sm" role="alert">{{ problemMessage(failed) }}</p>
          } @else {
            @for (group of groupList(); track group.id) {
              <app-option
                many
                [heading]="group.name"
                [note]="group.memberCount ? people(group.memberCount) : 'Nobody yet'"
                [checked]="picked().has(group.id)"
                [disabled]="busy()"
                (picked)="pick(group.id, $event)"
              />
            } @empty {
              <p class="text-muted-foreground text-sm">The company has no groups yet.</p>
            }
          }
        </div>
        <p class="text-muted-foreground border-t pt-3 text-[0.8125rem] text-pretty">
          To let a group act with an account in its own conversations, lend it to the group on its
          system’s page.
        </p>
      </div>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="open.set(false)"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="users-save"
        [disabled]="busy() || !groups.hasValue()"
        (click)="save()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        }
        Save
      </button>
    </app-panel>
  `,
})
export class IdentityUsersDialog {
  private readonly api = inject(Api);

  readonly open = model(false);
  readonly companyId = input.required<string>();
  readonly identity = input.required<ServiceIdentity>();
  readonly saved = output<ServiceIdentity>();

  protected readonly problemMessage = problemMessage;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());

  /** Read each time it opens. */
  protected readonly groups = resource({
    params: () => (this.open() ? { companyId: this.companyId() } : undefined),
    loader: ({ params: { companyId } }) =>
      loadAll((cursor) => this.api.invoke(listGroups, { companyId, limit: 200, cursor })),
  });
  protected readonly groupList = computed(() =>
    this.groups.hasValue() ? this.groups.value() : [],
  );

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.picked.set(new Set((this.identity().userGroups ?? []).map((group) => group.id)));
        this.error.set(null);
      });
    });
  }

  protected people(n: number): string {
    return plural(n, 'person', 'people');
  }

  protected pick(groupId: string, on: boolean): void {
    this.picked.update((set) => {
      const next = new Set(set);
      if (on) next.add(groupId);
      else next.delete(groupId);
      return next;
    });
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.invoke(replaceServiceIdentityUsers, {
        companyId: this.companyId(),
        serviceIdentityId: this.identity().id,
        body: { groupIds: [...this.picked()] },
      });
      this.open.set(false);
      this.saved.emit(updated);
    } catch (error) {
      this.error.set(problemMessage(error, IDENTITY_MESSAGES));
    } finally {
      this.busy.set(false);
    }
  }
}
