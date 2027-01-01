import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideBot,
  lucideKeyRound,
  lucideListChecks,
  lucideMessagesSquare,
  lucideServer,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { previewDeparture, removeMember } from '../../../api/generated/functions';
import type { Member } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { Session } from '../../../core/session';
import { ErrorAlert } from '../../../shared/error-alert';
import { PANEL } from '../../../shared/place/panel';
import { type Point, Points } from '../../../shared/place/points';
import { removalPoints } from './departure-view';
import { MembersData } from './members-data';
import { firstName } from './members-view';

/**
 * Asks before a member is removed, with what it does as the server counts it (the package 6
 * contract, §5.5); what someone must take over opens next.
 */
@Component({
  selector: 'app-remove-member-panel',
  imports: [ErrorAlert, HlmButton, HlmSpinner, PANEL, Points],
  providers: [
    provideIcons({
      lucideBot,
      lucideKeyRound,
      lucideListChecks,
      lucideMessagesSquare,
      lucideServer,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="remove-member-panel"
      [heading]="self() ? 'Leave ' + company() + '?' : 'Remove ' + member().displayName + '?'"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <div class="flex flex-col gap-4">
        @if (self()) {
          <p class="text-[0.9375rem]">You lose access to {{ company() }} at once.</p>
        } @else {
          <div aria-live="polite" data-testid="departure-preview">
            @if (preview.isLoading()) {
              <p class="text-muted-foreground flex items-center gap-2 text-sm">
                <hlm-spinner aria-hidden="true" /> Looking at what this changes…
              </p>
            } @else if (preview.error()) {
              <p class="text-muted-foreground text-sm text-pretty">{{ previewError() }}</p>
            } @else {
              <app-points [points]="points()" />
            }
          </div>
          <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty">
            {{ first() }} loses access at once. Added again later, they start afresh: nothing of
            before comes back.
          </p>
        }
        <app-error-alert [message]="error()" />
      </div>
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
          type="button"
          class="max-md:flex-1"
          data-testid="confirm-remove"
          [disabled]="busy()"
          (click)="remove()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ self() ? 'Leave' : 'Remove ' + first() }}
        </button>
      </div>
    </app-panel>
  `,
})
export class RemoveMemberPanel {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly session = inject(Session);
  private readonly data = inject(MembersData);

  readonly open = input.required<boolean>();
  readonly member = input.required<Member>();
  /** The caller leaves themselves. */
  readonly self = input(false);
  readonly closed = output<void>();

  protected readonly company = computed(() => this.current.name() ?? 'the company');
  protected readonly first = computed(() => firstName(this.member().displayName));

  protected readonly preview = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId && this.open() && !this.self()
        ? { companyId, userId: this.member().userId }
        : undefined;
    },
    loader: ({ params }) => this.api.invoke(previewDeparture, params),
  });
  protected readonly points = computed<Point[]>(() => {
    const preview = this.preview.hasValue() ? this.preview.value() : undefined;
    const points = preview ? removalPoints(preview) : [];
    return points.length
      ? [...points, { icon: 'lucideListChecks', text: 'A list of what needs someone opens next' }]
      : [{ icon: 'lucideListChecks', text: 'Nothing of theirs needs someone else' }];
  });
  protected readonly previewError = computed(
    () =>
      `Couldn't tell what else this changes: ${problemMessage(this.preview.error()).replace(/\.$/, '')}.`,
  );

  protected readonly busy = signal(false);
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });

  protected async remove(): Promise<void> {
    const member = this.member();
    const companyId = this.current.id();
    if (!companyId || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.invoke(removeMember, { companyId, userId: member.userId });
    } catch (error) {
      this.error.set(
        problemMessage(error, {
          LAST_OWNER: `${member.displayName} is the last owner. Make someone else an owner before removing them.`,
          'status:403': 'Your role cannot remove this member.',
        }),
      );
      return;
    } finally {
      this.busy.set(false);
    }
    // The member's own principal when the preview has not answered: the checklist still opens.
    const preview = this.preview.hasValue() ? this.preview.value() : undefined;
    const principalId = preview?.principalId ?? member.principalId;
    this.closed.emit();
    this.notify.success(
      this.self() ? `You left ${this.company()}` : `${member.displayName} removed`,
    );
    if (this.self()) {
      await this.session.refresh();
      await this.router.navigate(['/']);
    } else {
      await this.router.navigate(
        principalId ? ['/c', companyId, 'left', principalId] : ['/c', companyId, 'members'],
      );
      this.data.members.update((items) => items.filter((m) => m.userId !== member.userId));
    }
  }
}
