import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Api } from '../../../api/generated/api';
import { pauseSystem, resumeSystem } from '../../../api/generated/functions';
import type { ExternalSystem, KillSwitch } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { KillSwitchState } from '../../../core/kill-switch-state';
import { Notify } from '../../../core/notify';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { Option } from '../../../shared/place/fields';
import { ReasonDialog } from '../../../shared/reason-dialog';
import { plural } from '../../../shared/words';
import { SYSTEM_PAGE_MESSAGES } from './system-words';

/**
 * A system's kill switch: what pausing it stops, why, and whether the turns running now stop too;
 * and what resuming it starts again, its triggers with it unless the person says no. The page opens
 * them (`openPause`, `openResume`) and reads the system again (`changed`).
 */
@Component({
  selector: 'app-system-pause',
  imports: [ConfirmDialog, Option, ReasonDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let name = system().name;
    <app-reason-dialog
      testId="pause-dialog"
      label="Why"
      note="Everyone who meets the pause reads this."
      confirmLabel="Pause"
      description="Its accounts act for nothing, no agent gets its tools and its triggers wait, until someone resumes it."
      [heading]="'Pause ' + name + '?'"
      [destructive]="false"
      [open]="pausing()"
      [busy]="busy()"
      [error]="error()"
      (confirm)="pause($event)"
      (closed)="pausing.set(false)"
    >
      <app-option
        many
        heading="Also stop the turns running now that use it"
        testId="pause-stop-running"
        [checked]="stopRunning()"
        (picked)="stopRunning.set($event)"
      />
    </app-reason-dialog>

    @let paused = pausedTriggers();
    <app-confirm-dialog
      confirmLabel="Resume"
      testId="resume-dialog"
      confirmTestId="confirm-resume"
      [heading]="'Resume ' + name + '?'"
      [destructive]="false"
      [open]="resuming()"
      [busy]="busy()"
      [error]="error()"
      (confirm)="resume()"
      (closed)="resuming.set(false)"
    >
      Its accounts and tools work again, and turns that waited go on.
      @if (paused.length > 0) {
        <div confirmDetails class="flex flex-col gap-2 text-sm">
          <app-option
            many
            note="From now on. Nothing of the pause fires"
            testId="resume-triggers"
            [heading]="
              paused.length === 1
                ? 'Resume its trigger too'
                : 'Resume its ' + paused.length + ' triggers too'
            "
            [checked]="withTriggers()"
            (picked)="withTriggers.set($event)"
          />
          <ul class="text-muted-foreground flex list-disc flex-col gap-0.5 ps-11">
            @for (trigger of paused; track trigger.id) {
              <li>{{ trigger.name }}{{ trigger.authorName ? ', ' + trigger.authorName : '' }}</li>
            }
          </ul>
        </div>
      }
    </app-confirm-dialog>
  `,
})
export class SystemPause {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly killSwitches = inject(KillSwitchState);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** Who paused it, when and why, while it is paused. */
  readonly pausedBy = input<KillSwitch | null>(null);
  readonly changed = output<void>();

  protected readonly pausing = signal(false);
  protected readonly resuming = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly stopRunning = signal(false);
  protected readonly withTriggers = signal(true);
  protected readonly pausedTriggers = computed(() => this.pausedBy()?.pausedTriggers ?? []);

  openPause(): void {
    this.error.set(null);
    this.stopRunning.set(false);
    this.pausing.set(true);
  }

  openResume(): void {
    this.error.set(null);
    this.withTriggers.set(true);
    this.resuming.set(true);
  }

  protected async pause(reason: string): Promise<void> {
    const { id: systemId, name } = this.system();
    await this.run(async () => {
      const result = await this.api.invoke(pauseSystem, {
        companyId: this.companyId(),
        systemId,
        body: { reason, stopRunning: this.stopRunning() },
      });
      this.pausing.set(false);
      this.say(`${name} is paused`, [
        result.runsCancelled ? `${plural(result.runsCancelled, 'turn')} cancelled` : '',
        result.triggersPaused ? `${plural(result.triggersPaused, 'trigger')} paused` : '',
      ]);
    });
  }

  protected async resume(): Promise<void> {
    const { id: systemId, name } = this.system();
    const resumeTriggers = this.pausedTriggers().length ? this.withTriggers() : true;
    await this.run(async () => {
      const result = await this.api.invoke(resumeSystem, {
        companyId: this.companyId(),
        systemId,
        body: { resumeTriggers },
      });
      this.resuming.set(false);
      const still = result.triggersStillPaused;
      this.say(`${name} is resumed`, [
        result.triggersResumed ? `${plural(result.triggersResumed, 'trigger')} resumed` : '',
        still ? `${plural(still, 'trigger')} ${still === 1 ? 'stays' : 'stay'} paused` : '',
      ]);
    });
  }

  private say(what: string, parts: readonly string[]): void {
    const more = parts.filter(Boolean).join(', ');
    this.notify.success(what, more ? `${more}.` : undefined);
  }

  /** One step at a time; refused, its dialog says why. */
  private async run(step: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await step();
      this.changed.emit();
      this.killSwitches.reload();
    } catch (error) {
      this.error.set(problemMessage(error, SYSTEM_PAGE_MESSAGES));
    } finally {
      this.busy.set(false);
    }
  }
}
