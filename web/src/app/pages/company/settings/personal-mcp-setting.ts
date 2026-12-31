import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { Api } from '../../../api/generated/api';
import { getSystemSettings, replaceSystemSettings } from '../../../api/generated/functions';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { can } from '../../../core/permissions';
import { ConfirmedSwitch } from './confirmed-switch';

/**
 * Whether members may register and use their own MCP servers (`getSystemSettings`,
 * `replaceSystemSettings`), in the settings' General section. The switch saves at once; turning it
 * off asks first, and the question says what off does: members' servers stay, but bind for nobody,
 * and registering one is refused.
 */
@Component({
  selector: 'app-personal-mcp-setting',
  imports: [ConfirmedSwitch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-confirmed-switch
      name="personal-mcp"
      titleId="members-title"
      heading="Members"
      description="What members may bring to their own conversations. Switches save at once."
      label="Their own MCP servers"
      inputId="personal-mcp-servers"
      switchLabel="Members’ own MCP servers"
      [settings]="settings"
      [value]="allowed()"
      [canChange]="canChange()"
      [asksFor]="false"
      question="Turn off members’ own MCP servers?"
      [save]="save"
    >
      <span help
        >A member registers a server under Accounts and uses its tools with the agents they talk to.
        Only they see it, and only their conversations use it.</span
      >
      The servers members registered stay, but no conversation uses them, and nobody can register a
      new one until you turn this on again.
    </app-confirmed-switch>
  `,
})
export class PersonalMcpSetting {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  protected readonly canChange = computed(() => can.manageSystems(this.current.access()));
  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getSystemSettings, { companyId }),
  });
  protected readonly allowed = computed(() =>
    this.settings.hasValue() ? !!this.settings.value()?.personalMcpServers : true,
  );

  protected readonly save = async (value: boolean): Promise<void> => {
    const companyId = this.current.id();
    if (!companyId) return;
    const saved = await this.api.invoke(replaceSystemSettings, {
      companyId,
      body: { personalMcpServers: value },
    });
    this.settings.set(saved);
    this.notify.success(
      saved.personalMcpServers
        ? 'Members’ own MCP servers are on'
        : 'Members’ own MCP servers are off',
    );
  };
}
