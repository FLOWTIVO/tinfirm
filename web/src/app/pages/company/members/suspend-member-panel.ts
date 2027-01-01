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
import { provideIcons } from '@ng-icons/core';
import { lucideCirclePause, lucideCircleStop, lucideEyeOff } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { suspendMember } from '../../../api/generated/functions';
import type { Member } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { type Point, Points } from '../../../shared/place/points';
import { MembersData } from './members-data';

/** Why a member's suspension, or its end, was refused. */
export function suspensionMessages(member: Member): Record<string, string> {
  const name = member.displayName;
  return {
    CANNOT_SUSPEND_SELF: 'You cannot suspend yourself. Another admin can.',
    LAST_OWNER: `${name} is the last active owner. Make someone else an owner first.`,
    PRINCIPAL_SUSPENDED: `${name}’s suspension is not an admin’s: an instance admin deactivated their Tinfirm account, or the company’s identity provider deactivated them, and only reactivating them resumes them.`,
    'status:403': 'Your role cannot suspend this member.',
  };
}

/** Asks before a member is suspended, saying what stops, and why (the package 6 contract, §5.4). */
@Component({
  selector: 'app-suspend-member-panel',
  imports: [ErrorAlert, Field, HlmButton, HlmInput, HlmSpinner, PANEL, Points],
  providers: [provideIcons({ lucideCirclePause, lucideCircleStop, lucideEyeOff })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="suspend-member-panel"
      [heading]="'Suspend ' + member().displayName + '?'"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="suspend-member-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); suspend()"
      >
        <app-points [points]="points()" />
        <app-field
          for="suspend-reason"
          label="Reason"
          hint="They see it while suspended. It is kept with the switch, never in the audit log."
        >
          <input
            hlmInput
            id="suspend-reason"
            maxlength="500"
            autocomplete="off"
            [value]="reason()"
            (input)="reason.set($any($event.target).value)"
          />
        </app-field>
        <app-error-alert [message]="error()" />
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:hidden"
          (click)="closed.emit()"
        >
          Cancel
        </button>
        <button
          hlmBtn
          variant="destructive"
          type="submit"
          form="suspend-member-form"
          class="max-md:flex-1"
          data-testid="confirm-suspend"
          [disabled]="busy() || !reason().trim()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Suspend
        </button>
      </div>
    </app-panel>
  `,
})
export class SuspendMemberPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly data = inject(MembersData);

  readonly open = input.required<boolean>();
  readonly member = input.required<Member>();
  readonly closed = output<void>();

  protected readonly points = computed<Point[]>(() => [
    { icon: 'lucideCircleStop', text: 'Their running turns are cancelled, their tokens stop' },
    {
      icon: 'lucideCirclePause',
      text: 'The triggers they wrote pause, also after you resume them',
    },
    {
      icon: 'lucideEyeOff',
      text: `They read, write and decide nothing in ${this.current.name() ?? 'the company'}`,
    },
  ]);

  /** Empty again each time the panel opens. */
  protected readonly reason = linkedSignal({ source: this.open, computation: () => '' });
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly busy = signal(false);

  protected async suspend(): Promise<void> {
    const member = this.member();
    const companyId = this.current.id();
    const reason = this.reason().trim();
    if (!companyId || !reason || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.invoke(suspendMember, { companyId, userId: member.userId, body: { reason } });
      this.data.members.update((items) =>
        items.map((m) => (m.userId === member.userId ? { ...m, suspended: true } : m)),
      );
      this.closed.emit();
      this.notify.success(
        `${member.displayName} is suspended`,
        'Their running turns are cancelled.',
      );
    } catch (error) {
      this.error.set(problemMessage(error, suspensionMessages(member)));
    } finally {
      this.busy.set(false);
    }
  }
}
