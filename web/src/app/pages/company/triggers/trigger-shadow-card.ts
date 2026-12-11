import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEyeOff } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { enterTriggerShadow, leaveTriggerShadow } from '../../../api/generated/functions';
import type { Trigger, TriggerProposalCounts } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';

/** "Its proposals matched 12 of 15 times", and how many nobody marked yet (ADR-0126, decision 9). */
export function proposalRecord(counts: TriggerProposalCounts | null | undefined): string {
  if (!counts || counts.total === 0) return 'It has recorded no proposal yet.';
  const unmarked = counts.total - counts.marked;
  const waiting =
    unmarked === 0
      ? ''
      : ` ${unmarked} ${unmarked === 1 ? 'proposal is' : 'proposals are'} not marked yet.`;
  if (counts.marked === 0) {
    return `It recorded ${counts.total} ${counts.total === 1 ? 'proposal' : 'proposals'}; none is marked yet.`;
  }
  return `Its proposals matched ${counts.matched} of ${counts.marked} ${
    counts.marked === 1 ? 'time' : 'times'
  }.${waiting}`;
}

/**
 * A trigger's shadow mode (ADR-0126): what it means, its record ("its proposals matched 12 of 15
 * times"), and the switch. Whoever may edit the trigger puts it in shadow mode
 * (`rights.entersShadow`); only its author takes it out (`rights.leavesShadow`), after a second
 * press that says what changes: from then on its new conversations act. A trigger that was never
 * in shadow mode and that the reader cannot switch shows nothing.
 */
@Component({
  selector: 'app-trigger-shadow-card',
  imports: [NgIcon, HlmButton, HlmSpinner],
  providers: [provideIcons({ lucideEyeOff })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (shown()) {
      <section
        class="bg-card flex flex-col gap-3 rounded-xl border px-3.5 py-3 text-sm"
        [class.border-dashed]="trigger().shadow"
        data-testid="trigger-shadow-card"
        aria-labelledby="trigger-shadow-title"
      >
        <div class="flex items-start gap-2.5">
          <ng-icon
            name="lucideEyeOff"
            class="text-muted-foreground mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div class="flex min-w-0 flex-col gap-0.5">
            <h2 class="font-semibold text-pretty" id="trigger-shadow-title">
              {{ trigger().shadow ? 'In shadow mode' : 'Shadow mode' }}
            </h2>
            <p class="text-muted-foreground text-pretty" data-testid="trigger-shadow-text">
              @if (trigger().shadow) {
                Its conversations start from live events and run as usual, and nothing is written
                outside Tinfirm. Each write the agent or the trigger would have made is recorded as
                a proposal in its conversation, for you to compare with what people did.
              } @else {
                In shadow mode the agent works on live events without acting: each write is recorded
                as a proposal instead of being carried out.
              }
            </p>
            @if (trigger().shadow || trigger().proposals) {
              <p class="font-medium text-pretty" data-testid="trigger-shadow-record">
                {{ record() }}
              </p>
              @if (trigger().proposals) {
                <p
                  class="text-muted-foreground text-xs text-pretty"
                  data-testid="trigger-shadow-record-note"
                >
                  Counted over the conversations whose content Tinfirm still keeps: once retention
                  or an erasure removes a conversation's content, its proposals leave the count.
                </p>
              }
            }
          </div>
        </div>
        @if (trigger().shadow) {
          @if (trigger().rights.leavesShadow) {
            @if (confirming()) {
              <div
                class="border-human flex flex-col gap-2 rounded-lg border px-3 py-2.5"
                data-testid="leave-shadow-confirm"
              >
                <p class="text-pretty">
                  From now on the conversations this trigger starts write for real, with the
                  accounts you chose for it. Conversations that started in shadow mode stay as they
                  are.
                </p>
                <div class="flex flex-wrap gap-2">
                  <button
                    hlmBtn
                    size="sm"
                    type="button"
                    data-testid="leave-shadow-confirmed"
                    [disabled]="busy()"
                    (click)="leave()"
                  >
                    @if (busy()) {
                      <hlm-spinner aria-hidden="true" />
                    }
                    Leave shadow mode
                  </button>
                  <button
                    hlmBtn
                    size="sm"
                    variant="outline"
                    type="button"
                    [disabled]="busy()"
                    (click)="confirming.set(false)"
                  >
                    Keep it in shadow mode
                  </button>
                </div>
              </div>
            } @else {
              <button
                hlmBtn
                size="sm"
                variant="outline"
                type="button"
                class="self-start"
                data-testid="leave-shadow"
                (click)="confirming.set(true)"
              >
                Leave shadow mode…
              </button>
            }
          } @else {
            <p class="text-muted-foreground text-xs" data-testid="shadow-author-only">
              Only {{ trigger().authorName ?? 'its author' }} takes it out of shadow mode: from then
              on it acts with the accounts its author chose.
            </p>
          }
        } @else if (trigger().rights.entersShadow) {
          <button
            hlmBtn
            size="sm"
            variant="outline"
            type="button"
            class="self-start"
            data-testid="enter-shadow"
            [disabled]="busy()"
            (click)="enter()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            }
            Put in shadow mode
          </button>
        }
        @if (error(); as message) {
          <p class="text-destructive" role="alert">{{ message }}</p>
        }
      </section>
    }
  `,
})
export class TriggerShadowCard {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly trigger = input.required<Trigger>();
  readonly changed = output<Trigger>();

  protected readonly busy = signal(false);
  protected readonly confirming = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly shown = computed(() => {
    const t = this.trigger();
    return !!t.shadow || !!t.proposals || !!t.rights.entersShadow;
  });
  protected readonly record = computed(() => proposalRecord(this.trigger().proposals));

  protected enter(): Promise<void> {
    return this.act(() =>
      this.api.invoke(enterTriggerShadow, {
        companyId: this.companyId(),
        triggerId: this.trigger().id,
      }),
    );
  }

  protected leave(): Promise<void> {
    return this.act(() =>
      this.api.invoke(leaveTriggerShadow, {
        companyId: this.companyId(),
        triggerId: this.trigger().id,
      }),
    );
  }

  private async act(call: () => Promise<Trigger>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.changed.emit(await call());
      this.confirming.set(false);
    } catch (error) {
      this.error.set(problemMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
