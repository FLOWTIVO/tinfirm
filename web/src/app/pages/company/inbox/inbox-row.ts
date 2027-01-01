import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { retryConversation } from '../../../api/generated/functions';
import type { InboxItem } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { SubmissionKey, submitWithKey } from '../../../core/submission-key';
import { ROWS } from '../../../shared/place/rows';
import { ShadowBadge } from '../../../shared/shadow-badge';
import { INBOX_ICONS, inboxLine, queuedOf } from './inbox-line';
import {
  INBOX_KIND_GROUPS,
  type InboxDoneView,
  type InboxReader,
  inboxRowView,
  retriedView,
} from './inbox-words';

/** The test id of a row by its group: what needs the reader, a turn that stopped, a notice. */
const TEST_IDS = {
  needs: 'inbox-need',
  given: 'inbox-need',
  turns: 'inbox-row',
  notices: 'inbox-notice',
} as const;

/**
 * An item of the inbox as a row (plan §5, ADR-0146): who asks or what kind it is, what it is, its
 * state and its conversation. It opens in the inbox itself (`opened`) where it is answered or read
 * there, else it leads to the page that deals with it (`inboxLine`). At its end what settles it
 * without opening it: Retry of a turn that failed, Continue of one stopped at its time limit, the
 * fix of one that waits, and Dismiss of a notice that only informs.
 */
@Component({
  selector: 'app-inbox-row',
  imports: [HlmButton, HlmSpinner, NgIcon, NgTemplateOutlet, RouterLink, ROWS, ShadowBadge],
  providers: [provideIcons({ ...INBOX_ICONS, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block',
    '[class.bg-accent]': 'selected()',
    '[attr.data-testid]': 'testId()',
    '[attr.data-kind]': 'item().kind',
    '[attr.data-tone]': 'view().tone',
    '[attr.data-decision-id]': 'item().decision?.id ?? null',
    '[attr.data-reason]': 'item().trigger?.reason ?? item().binding?.reason ?? null',
  },
  template: `
    @let l = line();
    <ng-template #lead>
      @if (l.agent; as name) {
        <app-tile [agent]="name" />
      } @else {
        <app-tile [icon]="l.icon" />
      }
    </ng-template>
    <ng-template #over>
      {{ l.over }}
      @if (l.conversation; as c) {
        · <span class="font-mono text-xs" data-testid="inbox-row-conversation">{{ c.key }}</span>
      }
    </ng-template>
    <ng-template #note>
      @if (l.state; as s) {
        <app-state [tone]="s.tone">{{ s.label }}</app-state>
      }
      @if (l.conversation?.shadow) {
        <app-shadow-badge />
      }
      @if (l.note; as text) {
        <span data-testid="inbox-row-note" [title]="text">{{ text }}</span>
      }
    </ng-template>
    <div class="flex items-center">
      @if (l.link; as link) {
        <a
          app-row
          data-testid="inbox-row-link"
          [heading]="l.title"
          [time]="item().since"
          [routerLink]="['/c', companyId()].concat(link.commands)"
          [queryParams]="link.queryParams"
          [fragment]="link.fragment"
        >
          <ng-container rowLead [ngTemplateOutlet]="lead" />
          <ng-container rowOver [ngTemplateOutlet]="over" />
          <ng-container rowNote [ngTemplateOutlet]="note" />
        </a>
      } @else {
        <button
          app-row
          type="button"
          data-testid="inbox-row-open"
          [attr.aria-haspopup]="beside() ? null : 'dialog'"
          [heading]="l.title"
          [time]="item().since"
          [selected]="selected()"
          (click)="opened.emit()"
        >
          <ng-container rowLead [ngTemplateOutlet]="lead" />
          <ng-container rowOver [ngTemplateOutlet]="over" />
          <ng-container rowNote [ngTemplateOutlet]="note" />
        </button>
      }
      @if (fix(); as f) {
        <a
          hlmBtn
          variant="outline"
          size="sm"
          class="me-4 shrink-0"
          data-testid="queue-reason-fix"
          [routerLink]="['/c', companyId()].concat(f.commands)"
          [queryParams]="f.queryParams"
          [fragment]="f.fragment"
          >{{ f.label }}</a
        >
      } @else if (again(); as label) {
        <button
          hlmBtn
          variant="outline"
          size="sm"
          type="button"
          class="me-4 shrink-0"
          data-testid="inbox-retry"
          [disabled]="busy()"
          (click)="retry()"
        >
          @if (busy()) {
            <hlm-spinner class="size-3.5" aria-hidden="true" />
          }
          {{ label }}<span class="sr-only"> {{ item().conversation?.key }}</span>
        </button>
      } @else if (dismissible()) {
        <button
          hlmBtn
          variant="ghost"
          size="icon-sm"
          type="button"
          class="text-muted-foreground me-1 shrink-0 max-md:size-11 md:me-2"
          data-testid="inbox-notice-dismiss"
          title="Dismiss"
          [attr.aria-label]="'Dismiss the notice: ' + view().title"
          (click)="dismiss.emit()"
        >
          <ng-icon name="lucideX" size="17" aria-hidden="true" />
        </button>
      }
    </div>
    @if (error() ?? dismissError(); as message) {
      <p
        class="text-destructive ps-16 pe-4 pb-3 text-[0.8125rem]"
        role="alert"
        data-testid="inbox-row-error"
      >
        {{ message }}
      </p>
    }
  `,
})
export class InboxRow {
  private readonly api = inject(Api);

  readonly item = input.required<InboxItem>();
  readonly companyId = input.required<string>();
  readonly reader = input<InboxReader>({ admin: false, owner: false });
  /** It is open beside the list. */
  readonly selected = input(false);
  /** What opens, opens beside the list rather than over it. */
  readonly beside = input(false);
  /** Why the page could not dismiss it. */
  readonly dismissError = input<string | null>(null);
  readonly opened = output<void>();
  /** Queued again, with what its row collapses to. */
  readonly done = output<InboxDoneView>();
  /** The reader dismissed it: the page hides it, with an undo. */
  readonly dismiss = output<void>();

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly submission = new SubmissionKey();

  protected readonly view = computed(() => inboxRowView(this.item(), this.reader()));
  protected readonly line = computed(() => inboxLine(this.item(), this.reader()));
  protected readonly testId = computed(
    () => TEST_IDS[INBOX_KIND_GROUPS[this.item().kind] ?? 'notices'],
  );
  protected readonly fix = computed(() => queuedOf(this.item(), this.reader())?.fix ?? null);
  /** Retry of a failed turn; Continue of one stopped at its time limit, whose work is kept. */
  protected readonly again = computed(() => {
    const action = this.view().action;
    return action === 'continue' ? 'Continue' : action === 'retry' ? 'Retry' : null;
  });
  /** Whether the reader may dismiss it: the server's word, and a key to dismiss it by. */
  protected readonly dismissible = computed(
    () => !!this.item().dismissible && !!this.item().noticeKey,
  );

  /** Runs the turn's request again, with one `Idempotency-Key` for this submission. */
  protected async retry(): Promise<void> {
    const conversation = this.item().conversation;
    if (!conversation || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const params = { companyId: this.companyId(), conversationId: conversation.id };
      await submitWithKey(this.submission, params, (key) =>
        this.api.invoke(retryConversation, { ...params, 'Idempotency-Key': key }),
      );
      this.done.emit(retriedView(this.item(), this.view().action === 'continue'));
    } catch (error) {
      this.error.set(problemMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
