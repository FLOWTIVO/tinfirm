import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ExternalSystem } from '../../../api/generated/models';
import { ROWS } from '../../../shared/place/rows';
import { provideSystemIcons, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { plural } from '../../../shared/words';
import { systemMeta, type SystemState } from './system-state';

/**
 * A system in a list: what it is and where, its name, and how it stands (`systemState`). A wide list
 * also says how many agents use it, or the triggers on a chat, a webhook or a feed.
 */
@Component({
  selector: 'app-system-row',
  imports: [RouterLink, ...ROWS],
  providers: [provideSystemIcons()],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block [--row-note:20rem]' },
  template: `
    @let s = system();
    @let st = state();
    <a
      app-row
      [attr.data-testid]="'system-row-' + s.handle"
      [queryParams]="keepQuery() ? { tab: null } : null"
      [queryParamsHandling]="keepQuery() ? 'merge' : null"
      [heading]="s.name"
      [selected]="selected()"
      [off]="st.id === 'paused'"
      [routerLink]="['/c', companyId(), 'systems', s.id]"
    >
      <app-tile rowLead [icon]="icons[s.kind]" [off]="st.id === 'paused'" />
      <span rowOver data-testid="system-meta">{{ meta() }}</span>
      <ng-container rowNote>
        <app-state [tone]="st.tone" [attr.data-testid]="'system-' + st.id">{{ st.word }}</app-state>
        <span data-testid="system-note" [title]="st.text">{{ st.text }}</span>
      </ng-container>
      <span rowMeta data-testid="system-used">{{ used() }}</span>
    </a>
  `,
})
export class SystemRow {
  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly state = input.required<SystemState>();
  /** How many triggers start on it; null while unknown. */
  readonly triggers = input<number | null>(null);
  readonly selected = input(false);
  /** The list's filters stay in the address. */
  readonly keepQuery = input(false, { transform: booleanAttribute });

  protected readonly icons = SYSTEM_KIND_ICONS;
  protected readonly meta = computed(() => systemMeta(this.system()));
  protected readonly used = computed(() => {
    const { kind, agents } = this.system();
    if (kind === 'WEBHOOK' || kind === 'FEED' || kind === 'SLACK' || kind === 'TEAMS') {
      const n = this.triggers();
      return n === null ? '' : n === 0 ? 'No trigger' : plural(n, 'trigger');
    }
    if (agents === null || agents === undefined) return '';
    return agents === 0 ? 'No agent' : plural(agents, 'agent');
  });
}
