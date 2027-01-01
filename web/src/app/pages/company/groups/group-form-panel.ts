import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { form, FormField, maxLength, required, submit, validate } from '@angular/forms/signals';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { createGroup, getGroup, replaceGroup } from '../../../api/generated/functions';
import type { Group } from '../../../api/generated/models';
import { mapSubmissionError } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { plural } from '../../../shared/words';
import { MembersData } from '../members/members-data';
import { PeoplePicker } from './people-picker';

/** What changing a group refuses, in words. */
export const GROUPS_FORBIDDEN = { 'status:403': 'Only owners and admins can change groups.' };

/**
 * A new group, with the people it starts with, or the name and the description of one there is.
 * The server replaces a group whole, so a change sends the members it has at that moment.
 */
@Component({
  selector: 'app-group-form-panel',
  imports: [ErrorAlert, Field, FormField, HlmButton, HlmInput, HlmSpinner, PANEL, PeoplePicker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="group-form-panel"
      [heading]="group() ? 'Name and description' : 'New group'"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form id="group-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <app-error-alert [message]="error()" testId="form-error" />
        <app-field for="group-name" label="Name" [error]="shownError(groupForm.name)">
          <input hlmInput id="group-name" autocomplete="off" [formField]="groupForm.name" />
        </app-field>
        <app-field
          for="group-description"
          label="Description"
          [error]="shownError(groupForm.description)"
        >
          <input
            hlmInput
            id="group-description"
            autocomplete="off"
            placeholder="What they do, in a few words"
            [formField]="groupForm.description"
          />
        </app-field>
        @if (!group()) {
          <div class="flex flex-col gap-1.5">
            <h3 class="text-[0.8125rem] leading-[1.125rem] font-semibold">People</h3>
            <app-people-picker [active]="open()" [(picked)]="picked" />
          </div>
        }
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="submit"
          form="group-form"
          class="max-md:flex-1"
          data-testid="save-group"
          [disabled]="groupForm().submitting()"
        >
          @if (groupForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ label() }}
        </button>
      </div>
    </app-panel>
  `,
})
export class GroupFormPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly data = inject(MembersData);

  readonly open = input.required<boolean>();
  /** The group to change; null for a new one. */
  readonly group = input.required<Group | null>();
  readonly closed = output<void>();
  readonly saved = output<Group>();

  protected readonly shownError = shownError;
  private readonly opening = computed(() => ({ open: this.open(), group: this.group() }));
  protected readonly model = linkedSignal({
    source: this.opening,
    computation: ({ group }) => ({
      name: group?.name ?? '',
      description: group?.description ?? '',
    }),
  });
  protected readonly groupForm = form(this.model, (path) => {
    required(path.name, { message: 'Enter a name.' });
    validate(path.name, ({ value }) =>
      value() && !value().trim() ? { kind: 'blank', message: 'Enter a name.' } : undefined,
    );
    maxLength(path.name, 100, { message: 'At most 100 characters.' });
    maxLength(path.description, 500, { message: 'At most 500 characters.' });
  });
  protected readonly picked = linkedSignal<unknown, readonly string[]>({
    source: this.opening,
    computation: () => [],
  });
  protected readonly label = computed(() => {
    if (this.group()) return 'Save';
    const count = this.picked().length;
    return count ? `Create with ${plural(count, 'person', 'people')}` : 'Create the group';
  });
  protected readonly error = signal<string | null>(null);

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId) return;
    this.error.set(null);
    void submit(this.groupForm, async () => {
      const existing = this.group();
      const body = {
        name: this.model().name.trim(),
        description: this.model().description.trim() || null,
      };
      try {
        const saved = existing
          ? await this.replace(companyId, existing.id, body)
          : await this.api.invoke(createGroup, {
              companyId,
              body: { ...body, memberIds: [...this.picked()] },
            });
        this.data.putGroup(saved);
        this.saved.emit(saved);
        if (existing) this.closed.emit();
        this.notify.success(
          existing ? `${saved.name} saved` : `${saved.name} created`,
          existing ? undefined : 'Share an agent with it, or lend it a credential.',
        );
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.groupForm, error, {
          codeFields: { DUPLICATE_GROUP_NAME: 'name' },
          overrides: GROUPS_FORBIDDEN,
        });
        this.error.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }

  private async replace(
    companyId: string,
    groupId: string,
    body: { name: string; description: string | null },
  ): Promise<Group> {
    const now = await this.api.invoke(getGroup, { companyId, groupId });
    return this.api.invoke(replaceGroup, {
      companyId,
      groupId,
      body: { ...body, memberIds: now.members.map((m) => m.userId) },
    });
  }
}
