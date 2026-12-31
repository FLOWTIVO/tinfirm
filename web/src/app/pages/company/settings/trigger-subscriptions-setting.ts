import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { Api } from '../../../api/generated/api';
import { getCompanySettings, updateCompanySettings } from '../../../api/generated/functions';
import { toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { can } from '../../../core/permissions';
import { ConfirmedSwitch } from './confirmed-switch';

/**
 * Whether a trigger may pay with its author's Claude or ChatGPT subscription (`getCompanySettings`,
 * `updateCompanySettings`' `triggerSubscriptions`; ADR-0085, decision 7), in the settings' General
 * section. Off by default: a trigger pays with its payer's budget. Turning it on asks first, and
 * the question says what the company takes on: a trigger fires with nobody signed in and its work
 * goes to its audience, which the vendors' terms for a personal plan do not cover. Off saves at
 * once; a trigger that still pays with a subscription pauses at its next firing.
 */
@Component({
  selector: 'app-trigger-subscriptions-setting',
  imports: [ConfirmedSwitch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-confirmed-switch
      name="trigger-subscriptions"
      titleId="triggers-title"
      heading="Triggers"
      description="What a trigger may pay with. The switch saves at once."
      label="Its author’s subscription"
      inputId="trigger-subscriptions-switch"
      switchLabel="Triggers paid with their author’s subscription"
      [settings]="settings"
      [value]="allowed()"
      [canChange]="canChange()"
      [asksFor]="true"
      question="Let triggers pay with their author’s subscription?"
      [save]="save"
    >
      <span help
        >Off, a trigger pays with its payer’s budget on the company’s gateway. On, an author may pay
        for their own triggers with their Claude or ChatGPT subscription on their personal runner
        host. A trigger fires with nobody signed in and works for its audience, which the vendors’
        terms for a personal plan may not cover: the company that turns this on takes that on
        itself.</span
      >
      A trigger fires with nobody signed in and its work goes to its audience. Anthropic’s and
      OpenAI’s terms for a personal plan cover a person’s own use; whether they cover this is the
      company’s call, not Tinfirm’s. The author still chooses it per trigger, and only for triggers
      they pay for themselves.
    </app-confirmed-switch>
  `,
})
export class TriggerSubscriptionsSetting {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  protected readonly canChange = computed(() => can.manageModelAccess(this.current.access()));
  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getCompanySettings, { companyId }),
  });
  protected readonly allowed = computed(() =>
    this.settings.hasValue() ? !!this.settings.value()?.triggerSubscriptions : false,
  );

  protected readonly save = async (value: boolean): Promise<void> => {
    const companyId = this.current.id();
    const company = this.settings.hasValue() ? this.settings.value() : null;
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
          triggerSubscriptions: value,
          version: fresh.version,
        },
      });
      this.settings.set(saved);
      this.notify.success(
        saved.triggerSubscriptions
          ? 'Triggers may pay with their author’s subscription'
          : 'Triggers pay with a budget',
      );
    } catch (error) {
      // Someone else saved first: show the switch as they left it.
      if (toProblem(error).code === 'SETTINGS_CHANGED') this.settings.reload();
      throw error;
    }
  };
}
