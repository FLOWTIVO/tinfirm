import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { disabled, form, FormField, maxLength, required, submit } from '@angular/forms/signals';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import { updateCompany } from '../../../api/generated/functions';
import { mapSubmissionError } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { can } from '../../../core/permissions';
import { Session } from '../../../core/session';
import { ErrorAlert } from '../../../shared/error-alert';
import { firstError } from '../../../shared/forms';
import { CopyField, Field } from '../../../shared/place/field';
import { SaveFoot } from '../../../shared/place/save-foot';
import { THING } from '../../../shared/place/thing-page';
import { Time } from '../../../shared/time';
import { SettingsData } from './settings-data';

const NAME_MAX = 100;

/** Settings › General: what the company is called, and how the API knows it. */
@Component({
  selector: 'app-general-settings',
  imports: [CopyField, ErrorAlert, Field, FormField, HlmInput, HlmSkeleton, SaveFoot, THING, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="General"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">{{ company()?.name ?? '' }}</span>
      <div class="flex max-w-2xl flex-col gap-4.5 p-4 md:p-5">
        @if (company(); as c) {
          <form id="rename-form" class="contents" novalidate (submit)="onSubmit($event)">
            <app-error-alert [message]="formError()" />
            <app-field
              for="company-name"
              label="Name"
              [error]="firstError(renameForm.name)"
              [hint]="
                canRename()
                  ? 'Everyone sees it in the menu and on the sign-in page.'
                  : 'Only owners and admins can rename the company.'
              "
            >
              <input
                hlmInput
                id="company-name"
                autocomplete="organization"
                [formField]="renameForm.name"
              />
            </app-field>
          </form>
          <app-copy-field
            label="Company ID"
            hint="For the API and for support."
            testId="company-id"
            [value]="c.id"
          />
          <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem]">
            Created on <app-time mode="day" [value]="c.createdAt" />
          </p>
        } @else {
          <div class="flex flex-col gap-3" aria-busy="true">
            <hlm-skeleton class="h-9 w-full" />
            <hlm-skeleton class="h-9 w-full" />
          </div>
        }
      </div>
      @if (renamed()) {
        <app-save-foot
          thingFoot
          form="rename-form"
          [changes]="['the name']"
          [saving]="renameForm().submitting()"
          (discard)="discard()"
        />
      }
    </app-thing-page>
  `,
})
export class GeneralSettings {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly firstError = firstError;
  protected readonly canRename = computed(() => can.renameCompany(this.current.access()));
  protected readonly company = computed(() => {
    const res = this.current.company;
    const value = res.hasValue() ? res.value() : undefined;
    return value?.id === this.current.id() ? value : undefined;
  });

  /** Follows the loaded company; edits stay local until saved. */
  protected readonly model = linkedSignal(() => ({ name: this.company()?.name ?? '' }));
  protected readonly renameForm = form(this.model, (path) => {
    required(path.name, { message: 'Enter a name.' });
    maxLength(path.name, NAME_MAX, { message: `At most ${NAME_MAX} characters.` });
    disabled(path.name, { when: () => !this.canRename() });
  });
  protected readonly formError = signal<string | null>(null);

  /** The name differs from the company's: the foot offers to save it. */
  protected readonly renamed = computed(() => {
    const company = this.company();
    return !!company && this.canRename() && this.model().name.trim() !== company.name;
  });

  protected discard(): void {
    this.model.set({ name: this.company()?.name ?? '' });
    this.renameForm().reset();
    this.formError.set(null);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId || !this.canRename() || !this.renamed()) return;
    this.formError.set(null);
    void submit(this.renameForm, async () => {
      try {
        const updated = await this.api.invoke(updateCompany, {
          companyId,
          body: { name: this.model().name.trim() },
        });
        this.current.company.set(updated);
        this.renameForm().reset();
        this.notify.success('Company renamed', `It's now called ${updated.name}.`);
        void this.session.refresh();
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.renameForm, error, {
          overrides: { 'status:403': 'Only owners and admins can rename the company.' },
        });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
