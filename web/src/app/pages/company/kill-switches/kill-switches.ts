import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBot,
  lucideOctagonPause,
  lucidePlug,
  lucideUserX,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  listSystems,
  pauseSystem,
  resumeMember,
  resumeSystem,
  stopRuns,
} from '../../../api/generated/functions';
import type { KillSwitch } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { KillSwitchState } from '../../../core/kill-switch-state';
import { Notify } from '../../../core/notify';
import { managesCompany } from '../../../core/permissions';
import { Session } from '../../../core/session';
import { ConfirmDialog, Confirmation } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { suspensionCause } from '../../../shared/governance-labels';
import { ended, pulledSentence } from '../../../shared/kill-switch-words';
import { LiftStop } from '../../../shared/lift-stop';
import { Field } from '../../../shared/place/field';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { ReasonDialog } from '../../../shared/reason-dialog';
import { plural } from '../../../shared/words';
import {
  memberResumable,
  pausableSystems,
  resumeTriggersLabel,
  switchGroups,
} from './kill-switches-view';

const FORBIDDEN = { 'status:403': 'Only owners and admins pull and undo these switches.' };

/**
 * The kill switches on one page (the plan §5, W7; the package 6 contract, §5.4): stopping every
 * agent of the company first, then what is switched off now, with who did it, when and why. A
 * paused system and a suspended member are resumed here, the rest on its own page; nothing is undone
 * by time. A member sees the company's stop only; their own suspension stands over every page.
 */
@Component({
  selector: 'app-kill-switches',
  imports: [
    ConfirmDialog,
    ErrorState,
    Field,
    HlmButton,
    HlmNativeSelectImports,
    HlmSkeleton,
    HlmSpinner,
    LiftStop,
    NgIcon,
    PlacePage,
    ReasonDialog,
    ROWS,
    RouterLink,
  ],
  providers: [provideIcons({ lucideBot, lucideOctagonPause, lucidePlug, lucideUserX, lucideZap })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  templateUrl: './kill-switches.html',
})
export class KillSwitchesPage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly session = inject(Session);
  /** The same answer as the line over every page: what this page does shows there at once. */
  private readonly kills = inject(KillSwitchState);

  protected readonly companyId = this.current.id;
  protected readonly manages = computed(() => managesCompany(this.current.access()));
  protected readonly resumeLabel = resumeTriggersLabel;

  protected readonly switches = this.kills.switches;
  protected readonly loaded = this.kills.loaded;
  protected readonly groups = computed(() => switchGroups(this.loaded()?.switches ?? []));

  constructor() {
    // What the line over every page read may be a minute old.
    if (this.switches.hasValue()) this.kills.reload();
  }

  protected readonly stoppedText = computed(() => {
    const stop = this.loaded()?.runsStop;
    return stop ? ended(this.pulled('Stopped', { ...stop, since: stop.stoppedAt })) : '';
  });

  /** "Paused by Adam Admin yesterday: “…”"; what the reader did is by "you". */
  protected pulled(
    verb: string,
    kill: Pick<KillSwitch, 'since' | 'byUserId' | 'byName' | 'reason'>,
  ): string {
    const mine = !!kill.byUserId && kill.byUserId === this.session.user()?.id;
    return pulledSentence(verb, kill.since, mine ? 'you' : kill.byName, kill.reason);
  }

  // --- Every agent -------------------------------------------------------------------------------

  protected readonly stopOpen = signal(false);
  protected readonly stopBusy = signal(false);
  protected readonly stopError = signal<string | null>(null);

  protected openStop(): void {
    this.stopError.set(null);
    this.stopOpen.set(true);
  }

  protected async stop(reason: string): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.stopBusy()) return;
    this.stopBusy.set(true);
    this.stopError.set(null);
    try {
      const result = await this.api.invoke(stopRuns, { companyId, body: { reason } });
      this.stopOpen.set(false);
      this.notify.success(
        'Every agent is stopped',
        result.runsCancelled
          ? `${plural(result.runsCancelled, 'run')} cancelled.`
          : 'Nothing was running.',
      );
      this.kills.reload();
    } catch (error) {
      this.stopError.set(problemMessage(error, FORBIDDEN));
    } finally {
      this.stopBusy.set(false);
    }
  }

  // --- Systems ---------------------------------------------------------------------------------

  private readonly systems = resource({
    params: () => (this.manages() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSystems, { companyId, limit: 100, cursor })),
  });
  protected readonly pausable = computed(() =>
    pausableSystems(this.systems.hasValue() ? (this.systems.value() ?? []) : []),
  );

  protected readonly pauseOpen = signal(false);
  protected readonly pauseBusy = signal(false);
  protected readonly pauseError = signal<string | null>(null);
  protected readonly pauseSystemId = signal('');
  protected readonly pauseStopRunning = signal(false);

  protected openPause(): void {
    this.pauseError.set(null);
    this.pauseSystemId.set(this.pausable()[0]?.id ?? '');
    this.pauseStopRunning.set(false);
    this.pauseOpen.set(true);
  }

  protected async pause(reason: string): Promise<void> {
    const companyId = this.current.id();
    const systemId = this.pauseSystemId();
    if (!companyId || !systemId || this.pauseBusy()) return;
    this.pauseBusy.set(true);
    this.pauseError.set(null);
    try {
      const result = await this.api.invoke(pauseSystem, {
        companyId,
        systemId,
        body: { reason, stopRunning: this.pauseStopRunning() },
      });
      const name = this.pausable().find((s) => s.id === systemId)?.name ?? 'The system';
      this.pauseOpen.set(false);
      const parts = [];
      if (result.runsCancelled) parts.push(`${plural(result.runsCancelled, 'run')} cancelled`);
      if (result.triggersPaused) parts.push(`${plural(result.triggersPaused, 'trigger')} paused`);
      this.notify.success(`${name} is paused`, parts.length ? `${parts.join(', ')}.` : undefined);
      this.kills.reload();
      this.systems.reload();
    } catch (error) {
      this.pauseError.set(problemMessage(error, FORBIDDEN));
    } finally {
      this.pauseBusy.set(false);
    }
  }

  // --- Suspended members, resumed in place --------------------------------------------------------

  protected readonly resumable = memberResumable;
  protected readonly resumingMember = signal<string | null>(null);

  protected async resumeMember(kill: KillSwitch): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || !kill.userId || this.resumingMember()) return;
    this.resumingMember.set(kill.userId);
    try {
      await this.api.invoke(resumeMember, { companyId, userId: kill.userId });
      this.notify.success(
        `${kill.name} is resumed`,
        'What waits for them goes on. Their triggers stay paused until someone resumes each.',
      );
      this.kills.reload();
    } catch (error) {
      this.notify.error(`Couldn't resume ${kill.name}`, error, {
        ...FORBIDDEN,
        PRINCIPAL_SUSPENDED:
          suspensionCause(kill.cause) ??
          `${kill.name}’s suspension is not an admin’s: reactivating them resumes them.`,
      });
    } finally {
      this.resumingMember.set(null);
    }
  }

  /** A paused system to resume, which asks about the triggers that its pause paused. */
  protected readonly resuming = new Confirmation<KillSwitch>();
  protected readonly resumeTriggers = signal(true);

  protected openResume(kill: KillSwitch): void {
    this.resumeTriggers.set(true);
    this.resuming.ask(kill);
  }

  protected async resume(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    const resumed = await this.resuming.run(async (kill) => {
      const hasTriggers = (kill.pausedTriggers?.length ?? 0) > 0;
      const result = await this.api.invoke(resumeSystem, {
        companyId,
        systemId: kill.targetId,
        body: { resumeTriggers: hasTriggers ? this.resumeTriggers() : true },
      });
      const parts = [];
      if (result.triggersResumed) {
        parts.push(`${plural(result.triggersResumed, 'trigger')} resumed`);
      }
      if (result.triggersStillPaused) {
        parts.push(
          `${plural(result.triggersStillPaused, 'trigger')} ${result.triggersStillPaused === 1 ? 'stays' : 'stay'} paused`,
        );
      }
      this.notify.success(
        `${kill.name} is resumed`,
        parts.length ? `${parts.join(', ')}.` : undefined,
      );
    }, FORBIDDEN);
    if (!resumed) return;
    this.kills.reload();
    this.systems.reload();
  }
}
