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
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowUpRight, lucideMessagesSquare } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import { createHold, findHoldConversation, liftHold } from '../../../api/generated/functions';
import type { LegalHold } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { conversationIdOf } from '../../../shared/governance-labels';
import { Field } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { formatDay } from '../../../shared/time';
import type { PersonChoice } from './person-choice';

/** What a hold's line says it holds. */
export function holdTarget(hold: LegalHold): string {
  if (hold.principalId) return hold.principalName ?? 'A person';
  return hold.conversationKey ?? 'A conversation';
}

/** What a hold keeps, by its kind (open point 22), for its line. */
export function holdCovers(hold: Pick<LegalHold, 'principalId'>): string {
  return hold.principalId
    ? 'Their own conversations, and what they said in others'
    : 'All of it, its transcripts included';
}

/** "Set by Olga Owner · since Oct 2, 2026", the setter left out when not a member now. */
export function holdSetPhrase(hold: LegalHold, names: ReadonlyMap<string, string>): string {
  const by = hold.setByUserId ? names.get(hold.setByUserId) : undefined;
  const since = `since ${formatDay(hold.setAt)}`;
  return by ? `Set by ${by} · ${since}` : `Set ${since}`;
}

/**
 * Legal holds (the package 6 contract, §5.9, open point 22): the Owner holds a person (their
 * personal conversations and what they said, added and decided in triggers' conversations) or a
 * conversation (all of it, its transcripts included) against retention and erasure, with a reason
 * that stays on the hold, and lifts it again. Each hold says who set it and since when. Nobody is
 * told, and the page says so. The page's foot opens the panel that sets one (`openSet`).
 */
@Component({
  selector: 'app-holds-panel',
  imports: [
    ConfirmDialog,
    ErrorAlert,
    Field,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    HlmTextarea,
    NgIcon,
    Notice,
    PANEL,
    ROWS,
    RouterLink,
    Segmented,
  ],
  providers: [provideIcons({ lucideArrowUpRight, lucideMessagesSquare })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex max-w-2xl flex-col md:gap-4 md:p-5" data-testid="holds">
      @if (!canSet()) {
        <div class="max-md:p-4">
          <app-notice data-testid="holds-edition">
            Setting a hold needs Enterprise. Those already set stay in force, and can be lifted.
          </app-notice>
        </div>
      }
      @if (rows().length > 0) {
        <app-sheet class="max-md:not-first:border-t">
          <ul class="divide-y" aria-label="Open holds">
            @for (row of rows(); track row.hold.id) {
              <li [attr.data-hold]="row.target">
                <div
                  app-setting
                  wrap
                  [name]="row.target"
                  [mono]="!row.person"
                  [value]="row.covers"
                  [opens]="false"
                >
                  @if (row.person) {
                    <app-tile settingLead [person]="row.target" />
                  }
                  @if (!row.person) {
                    <app-tile settingLead icon="lucideMessagesSquare" />
                  }
                  @if (row.hold.conversationId) {
                    <a
                      settingEnd
                      hlmBtn
                      variant="ghost"
                      size="icon"
                      title="Open the conversation"
                      [attr.aria-label]="'Open ' + row.target"
                      [routerLink]="['/c', companyId(), 'conversations', row.hold.conversationId]"
                    >
                      <ng-icon name="lucideArrowUpRight" aria-hidden="true" />
                    </a>
                  }
                  <button
                    settingEnd
                    hlmBtn
                    variant="outline"
                    size="sm"
                    type="button"
                    class="max-md:h-10"
                    [attr.aria-label]="'Lift the hold on ' + row.target"
                    (click)="lifting.ask(row.hold)"
                  >
                    Lift
                  </button>
                </div>
                <p
                  class="text-muted-foreground ps-16 pe-4 pb-3 text-[0.8125rem] leading-[1.1875rem] text-pretty break-words @2xl:ps-[4.625rem]"
                >
                  “{{ row.hold.reason }}”
                  <span class="block" data-testid="hold-set">{{ row.set }}</span>
                </p>
              </li>
            }
          </ul>
        </app-sheet>
      } @else {
        <p class="text-sm max-md:p-4" data-testid="no-holds">
          None is set: retention and erasure apply to everything.
        </p>
      }
      <p
        class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:py-3"
        data-testid="holds-untold"
      >
        Retention skips what a hold covers, and nobody can erase it. The person is not told. It
        brings back nothing already removed.
      </p>
    </div>

    <app-panel
      heading="Set a legal hold"
      testId="hold-panel"
      [open]="setOpen()"
      (closed)="setOpen.set(false)"
    >
      <form id="hold-form" class="flex flex-col gap-4" novalidate (submit)="set($event)">
        <app-error-alert testId="hold-error" [message]="setError()" />
        <app-field group for="hold-kind" label="What to hold">
          <app-segmented
            inputId="hold-kind"
            labelledBy="hold-kind-label"
            [options]="kinds"
            [(value)]="kind"
          />
        </app-field>
        @if (kind() === 'conversation') {
          <app-field
            for="hold-conversation"
            label="Its key"
            hint="As its page shows it, or its link. All of it is held, its transcripts included."
          >
            <input
              hlmInput
              id="hold-conversation"
              class="font-mono"
              autocomplete="off"
              spellcheck="false"
              placeholder="SHOP-123-1"
              [value]="conversationText()"
              (input)="conversationText.set($any($event.target).value)"
            />
          </app-field>
        } @else {
          <app-field
            for="hold-person"
            label="Person"
            hint="Their own conversations, and what they said, added and decided in others."
          >
            <hlm-native-select
              selectId="hold-person"
              [value]="person()"
              (valueChange)="person.set($event ?? '')"
            >
              @for (p of people(); track p.value) {
                <option [value]="p.value">{{ p.label }}</option>
              }
            </hlm-native-select>
          </app-field>
        }
        <app-field
          for="hold-reason"
          label="Reason"
          hint="Kept on the hold, not in the audit log. Nobody is told."
        >
          <textarea
            hlmTextarea
            id="hold-reason"
            rows="2"
            maxlength="500"
            [value]="reason()"
            (input)="reason.set($any($event.target).value)"
          ></textarea>
        </app-field>
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          variant="ghost"
          type="button"
          class="max-md:hidden"
          [disabled]="setBusy()"
          (click)="setOpen.set(false)"
        >
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="hold-form"
          class="max-md:flex-1"
          data-testid="confirm-hold"
          [disabled]="setBusy() || !reason().trim()"
        >
          @if (setBusy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Set the hold
        </button>
      </div>
    </app-panel>

    <app-confirm-dialog
      [open]="lifting.open()"
      heading="Lift the hold on {{ lifting.subject() ? target(lifting.subject()!) : '' }}?"
      confirmLabel="Lift the hold"
      [destructive]="false"
      [busy]="lifting.busy()"
      [error]="lifting.error()"
      testId="lift-hold-dialog"
      confirmTestId="confirm-lift-hold"
      (confirm)="lift()"
      (closed)="lifting.close()"
    >
      Retention removes what it held when its time comes, and it may be erased again. Nobody is
      told.
    </app-confirm-dialog>
  `,
})
export class HoldsPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  readonly holds = input.required<readonly LegalHold[]>();
  readonly people = input.required<readonly PersonChoice[]>();
  /** Members' names by their user id: who set each hold. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  /** Whether a new hold may be set: Enterprise (ADR-0077); open holds are lifted in any edition. */
  readonly canSet = input(true);
  /** A hold was set or lifted: the page reads the holds again. */
  readonly changed = output<void>();

  protected readonly companyId = this.current.id;
  protected readonly target = holdTarget;
  protected readonly kinds: readonly SegmentedOption[] = [
    { value: 'person', label: 'A person' },
    { value: 'conversation', label: 'One conversation' },
  ];

  protected readonly rows = computed(() =>
    this.holds().map((hold) => {
      const target = holdTarget(hold);
      return {
        hold,
        target,
        person: !!hold.principalId,
        set: holdSetPhrase(hold, this.names()),
        covers: holdCovers(hold),
      };
    }),
  );

  protected readonly setOpen = signal(false);
  protected readonly setBusy = signal(false);
  protected readonly setError = signal<string | null>(null);
  protected readonly kind = signal('person');
  protected readonly conversationText = signal('');
  protected readonly person = signal('');
  /** Empty again each time the panel opens. */
  protected readonly reason = linkedSignal({ source: this.setOpen, computation: () => '' });
  private readonly conversationId = computed(() => conversationIdOf(this.conversationText()));

  openSet(): void {
    this.setError.set(null);
    this.conversationText.set('');
    this.kind.set('person');
    this.person.set(this.people()[0]?.value ?? '');
    this.setOpen.set(true);
  }

  protected async set(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    const reason = this.reason().trim();
    if (!companyId || !reason || this.setBusy()) return;
    this.setError.set(null);
    let body: { reason: string; conversationId?: string; principalId?: string };
    this.setBusy.set(true);
    try {
      if (this.kind() === 'conversation') {
        const text = this.conversationText().trim();
        if (!text) {
          this.setError.set('Enter the conversation’s key, as its page shows it.');
          return;
        }
        // A link or an id names the conversation already; a key is looked up, which reads nothing of it.
        const conversationId =
          this.conversationId() ??
          (await this.api.invoke(findHoldConversation, { companyId, key: text })).conversationId;
        body = { reason, conversationId };
      } else {
        const principalId = this.person();
        if (!principalId) {
          this.setError.set('Pick the person to hold.');
          return;
        }
        body = { reason, principalId };
      }
      const hold = await this.api.invoke(createHold, { companyId, body });
      this.setOpen.set(false);
      this.notify.success(`${holdTarget(hold)} is on hold`);
      this.changed.emit();
    } catch (error) {
      this.setError.set(
        problemMessage(error, {
          'status:404': 'No conversation of this company has this key.',
          VALIDATION_FAILED: 'Only a conversation or a member can be held.',
          'status:403': 'Only the Owner sets legal holds.',
        }),
      );
    } finally {
      this.setBusy.set(false);
    }
  }

  protected readonly lifting = new Confirmation<LegalHold>();

  protected async lift(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    const hold = await this.lifting.run((hold) =>
      this.api.invoke(liftHold, { companyId, holdId: hold.id }),
    );
    if (!hold) return;
    this.notify.success(`The hold on ${holdTarget(hold)} is lifted`);
    this.changed.emit();
  }
}
