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
import { lucideCheck, lucideMinus, lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { updateMember } from '../../../api/generated/functions';
import type { Member, Role } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { Notify } from '../../../core/notify';
import { can, ROLE_DESCRIPTIONS, ROLE_LABELS, ROLES } from '../../../core/permissions';
import { Session } from '../../../core/session';
import { ErrorAlert } from '../../../shared/error-alert';
import { seatsFull } from '../../../shared/licence-labels';
import { Choice } from '../../../shared/place/choice';
import { PANEL } from '../../../shared/place/panel';
import { Points } from '../../../shared/place/points';
import { MembersData } from './members-data';
import { lowersRole, roleChangeLabel, roleChangePoints } from './members-view';

/**
 * A member's role as one of four, each with what it may do; picking another says what they get and
 * lose by it before the button makes it so. Only an owner makes an owner, and a role that an
 * identity provider decides changes here to Owner alone (ADR-0088).
 */
@Component({
  selector: 'app-member-role-panel',
  imports: [Choice, ErrorAlert, HlmButton, HlmSpinner, PANEL, Points],
  providers: [provideIcons({ lucideCheck, lucideMinus, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="role-panel"
      [heading]="'Role of ' + member().displayName"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-2" role="radiogroup" aria-label="Role">
          @for (card of cards(); track card.role) {
            <label
              app-choice
              [heading]="labels[card.role]"
              [note]="descriptions[card.role] + (card.reason ? '. ' + card.reason : '')"
              [attr.data-testid]="'role-card-' + card.role"
            >
              <input
                type="radio"
                name="member-role"
                [value]="card.role"
                [checked]="picked() === card.role"
                [disabled]="!!card.reason"
                (change)="picked.set(card.role)"
              />
            </label>
          }
        </div>
        @if (member().roleManagedBy; as manager) {
          <p class="text-muted-foreground text-sm text-pretty" data-testid="role-managed">
            {{ manager.name }} decides this role at their next
            {{ manager.source === 'SCIM' ? 'update' : 'sign-in' }}. Made an owner here, they stay
            one.
          </p>
        }
        @if (changed()) {
          <app-points aria-live="polite" data-testid="role-lines" [points]="points()" />
        }
        <app-error-alert [message]="error()" testId="role-error" />
      </div>
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="save-role"
          [variant]="lowers() ? 'destructive' : 'default'"
          [disabled]="!changed() || busy()"
          (click)="save()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ changed() ? label() : 'Pick another role' }}
        </button>
      </div>
    </app-panel>
  `,
})
export class MemberRolePanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly session = inject(Session);
  private readonly licence = inject(LicenceState);
  private readonly data = inject(MembersData);

  readonly open = input.required<boolean>();
  readonly member = input.required<Member>();
  /** The company's only owner, who keeps the role. */
  readonly onlyOwner = input(false);
  readonly closed = output<void>();

  protected readonly labels = ROLE_LABELS;
  protected readonly descriptions = ROLE_DESCRIPTIONS;

  /** The role they have, each time the panel opens. */
  protected readonly picked = linkedSignal<{ open: boolean; role: Role }, Role>({
    source: () => ({ open: this.open(), role: this.member().role }),
    computation: ({ role }) => role,
  });
  protected readonly changed = computed(() => this.picked() !== this.member().role);
  private readonly self = computed(() => this.member().userId === this.session.user()?.id);
  protected readonly points = computed(() =>
    roleChangePoints(this.member().role, this.picked(), this.self()),
  );
  protected readonly lowers = computed(() => lowersRole(this.member().role, this.picked()));
  protected readonly label = computed(() =>
    roleChangeLabel(this.picked(), this.member().displayName, this.self()),
  );

  /** Each role, with why it cannot be picked. */
  protected readonly cards = computed(() => {
    const member = this.member();
    const owners = can.manageOwners(this.current.access());
    const seats = this.licence.value()?.seats;
    const noSeat = member.role === 'VIEWER' && !!seats && seatsFull(seats);
    return ROLES.map((role) => {
      let reason = '';
      if (role === member.role) reason = '';
      else if (role === 'OWNER' && !owners) reason = 'Only an owner makes someone an owner.';
      else if (member.roleManagedBy && role !== 'OWNER') {
        reason = `${member.roleManagedBy.name} decides it.`;
      } else if (noSeat) reason = 'Every seat is taken.';
      return { role, reason };
    });
  });

  protected readonly busy = signal(false);
  /** Why it was refused, until another role is picked. */
  protected readonly error = linkedSignal<unknown, string | null>({
    source: () => [this.open(), this.picked()],
    computation: () => null,
  });

  protected async save(): Promise<void> {
    const member = this.member();
    const companyId = this.current.id();
    if (!companyId || !this.changed() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const updated = await this.api.invoke(updateMember, {
        companyId,
        userId: member.userId,
        body: { role: this.picked() },
      });
      this.data.members.update((items) =>
        items.map((m) => (m.userId === updated.userId ? updated : m)),
      );
      this.closed.emit();
      this.notify.success(`${updated.displayName} is now ${ROLE_LABELS[updated.role]}`);
      if (this.self()) {
        await this.session.refresh();
        this.current.company.reload();
      }
    } catch (error) {
      this.error.set(
        problemMessage(error, {
          LAST_OWNER: `${member.displayName} is the last owner. Make someone else an owner first.`,
          ROLE_MANAGED: `${member.displayName}’s role is managed by their identity provider. Change it there.`,
          'status:403': 'Your role cannot make this change.',
        }),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
