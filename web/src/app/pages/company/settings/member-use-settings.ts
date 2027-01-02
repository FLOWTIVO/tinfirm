import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideMoon, lucideScale, lucideUserCheck } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import {
  getCompanySettings,
  replaceSystemSettings,
  updateCompanySettings,
} from '../../../api/generated/functions';
import { toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PANEL } from '../../../shared/place/panel';
import { type Point, Points } from '../../../shared/place/points';
import { Sheet } from '../../../shared/place/rows';
import { SwitchRow } from '../../../shared/place/switch-row';
import { THING } from '../../../shared/place/thing-page';
import { SavedSwitch } from '../../../shared/saved-switch';
import { SettingsData } from './settings-data';

/**
 * Settings › What members may use. Their own MCP servers: turning them off asks first, since every
 * server that members added stops working. Triggers that pay with their author's Claude or ChatGPT
 * plan (ADR-0085, decision 7): off by default, and turning them on asks first, with what the company
 * takes on. Each switch saves at once.
 */
@Component({
  selector: 'app-member-use-settings',
  imports: [
    ConfirmDialog,
    ErrorAlert,
    ErrorState,
    HlmButton,
    ListSkeleton,
    PANEL,
    Points,
    Sheet,
    SwitchRow,
    THING,
  ],
  providers: [provideIcons({ lucideMoon, lucideScale, lucideUserCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="What members may use"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">Each switch saves at once</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        @if (failure(); as error) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the settings"
            [error]="error"
            (retry)="reload()"
          />
        } @else if (loading()) {
          <app-list-skeleton [rows]="2" />
        } @else {
          <app-sheet>
            <ul class="divide-y" aria-label="What members may use">
              <li>
                <app-switch-row
                  inputId="personal-mcp-servers"
                  name="Their own MCP servers"
                  label="Members’ own MCP servers"
                  note="A member adds a server that only they see and use"
                  [on]="servers.on()"
                  [disabled]="servers.saving() || !data.canManageSystems()"
                  (turned)="turnServers($event)"
                />
                @if (servers.error(); as message) {
                  <div class="px-4 pb-3">
                    <app-error-alert testId="personal-mcp-error" [message]="message" />
                  </div>
                }
              </li>
              <li>
                <app-switch-row
                  inputId="trigger-subscriptions-switch"
                  name="Triggers on a subscription"
                  label="Triggers paid with their author’s subscription"
                  note="A trigger may use its author’s Claude or ChatGPT plan, on their own runner host"
                  [on]="plans.on()"
                  [disabled]="plans.saving() || !data.canManageModels()"
                  (turned)="turnPlans($event)"
                />
                @if (plans.error(); as message) {
                  <div class="px-4 pb-3">
                    <app-error-alert testId="trigger-subscriptions-error" [message]="message" />
                  </div>
                }
              </li>
            </ul>
          </app-sheet>
        }
      </div>
    </app-thing-page>

    <app-confirm-dialog
      heading="Turn off members’ own MCP servers?"
      confirmLabel="Turn off"
      confirmTestId="confirm-servers-off"
      [open]="asking() === 'servers'"
      (confirm)="confirm()"
      (closed)="cancel()"
    >
      The servers members added stay, but no conversation uses them, and nobody can add one until
      you turn this on again.
    </app-confirm-dialog>

    <app-panel
      heading="Let triggers use a personal plan?"
      testId="trigger-subscriptions-panel"
      [open]="asking() === 'plans'"
      (closed)="cancel()"
    >
      <app-points [points]="planPoints" />
      <div panelFoot class="contents">
        <button hlmBtn variant="outline" type="button" class="max-md:hidden" (click)="cancel()">
          Cancel
        </button>
        <button
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="confirm-plans-on"
          (click)="confirm()"
        >
          Turn it on
        </button>
      </div>
    </app-panel>
  `,
})
export class MemberUseSettings {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly failure = computed(
    () => this.data.systems.error() ?? this.data.company.error(),
  );
  protected readonly loading = computed(
    () => !this.data.systems.hasValue() || !this.data.company.hasValue(),
  );

  protected readonly planPoints: readonly Point[] = [
    { icon: 'lucideMoon', text: 'A trigger fires with nobody signed in, and works for others' },
    {
      icon: 'lucideScale',
      text: 'Anthropic’s and OpenAI’s terms cover a person’s own use. Whether they cover this is your company’s call, not Tinfirm’s',
    },
    {
      icon: 'lucideUserCheck',
      text: 'The author still chooses it for each trigger, and only for those they pay for themselves',
    },
  ];

  /** The switch that is asked about before it turns. */
  protected readonly asking = signal<'servers' | 'plans' | null>(null);

  protected readonly servers = new SavedSwitch(
    () => this.data.systems.hasValue() && !!this.data.systems.value()?.personalMcpServers,
    async (on) => {
      const companyId = this.current.id();
      if (!companyId) return;
      const saved = await this.api.invoke(replaceSystemSettings, {
        companyId,
        body: { personalMcpServers: on },
      });
      this.data.systems.set(saved);
      this.notify.success(
        saved.personalMcpServers
          ? 'Members’ own MCP servers are on'
          : 'Members’ own MCP servers are off',
      );
    },
  );

  protected readonly plans = new SavedSwitch(
    () => this.data.company.hasValue() && !!this.data.company.value()?.triggerSubscriptions,
    (on) => this.savePlans(on),
  );

  protected reload(): void {
    this.data.systems.reload();
    this.data.company.reload();
  }

  protected turnServers(on: boolean): void {
    if (on) void this.servers.turn(on);
    else {
      this.servers.pick(on);
      this.asking.set('servers');
    }
  }

  protected turnPlans(on: boolean): void {
    if (!on) void this.plans.turn(on);
    else {
      this.plans.pick(on);
      this.asking.set('plans');
    }
  }

  protected confirm(): void {
    const asked = this.asking();
    this.asking.set(null);
    if (asked === 'servers') void this.servers.turn(false);
    if (asked === 'plans') void this.plans.turn(true);
  }

  protected cancel(): void {
    this.asking.set(null);
    this.servers.putBack();
    this.plans.putBack();
  }

  private async savePlans(on: boolean): Promise<void> {
    const companyId = this.current.id();
    const company = this.data.company.hasValue() ? this.data.company.value() : null;
    if (!companyId || !company) return;
    try {
      // The request carries the firing limits too: read again just before, so that another
      // admin's change of them since this page loaded is not written over. The version read
      // with them makes sure of it: a change between this read and the save is refused.
      const fresh = await this.api.invoke(getCompanySettings, { companyId });
      const saved = await this.api.invoke(updateCompanySettings, {
        companyId,
        body: {
          triggerFiringsPerHour: fresh.triggerFiringsPerHour ?? company.triggerFiringsPerHour,
          triggerSubscriptions: on,
          version: fresh.version,
        },
      });
      this.data.company.set(saved);
      this.notify.success(
        saved.triggerSubscriptions
          ? 'Triggers may pay with their author’s subscription'
          : 'Triggers pay with a budget',
      );
    } catch (error) {
      // Someone else saved first: show the switch as they left it.
      if (toProblem(error).code === 'SETTINGS_CHANGED') this.data.company.reload();
      throw error;
    }
  }
}
