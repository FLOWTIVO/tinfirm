import { computed, inject, Injectable, resource } from '@angular/core';
import { Api } from '../api/generated/api';
import { getKillSwitches } from '../api/generated/functions';
import type { KillSwitches } from '../api/generated/models';
import { CurrentCompany } from './current-company';

/**
 * The company's kill switches as `GET /kill-switches` answers them (the package 6 contract, §5.4):
 * every page's line while its agents are stopped, the caller's own suspension, and the switches'
 * page, which reads it again after each switch it pulls.
 */
@Injectable({ providedIn: 'root' })
export class KillSwitchState {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly switches = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getKillSwitches, { companyId }),
  });

  /** What is switched off, as last read. */
  readonly loaded = computed<KillSwitches | null>(() =>
    this.switches.hasValue() ? (this.switches.value() ?? null) : null,
  );

  /** The company's stop, while its runs are stopped. */
  readonly runsStop = computed(() => this.loaded()?.runsStop ?? null);
  /** The caller's own suspension in the company. */
  readonly mySuspension = computed(() => this.loaded()?.mySuspension ?? null);

  reload(): void {
    this.switches.reload();
  }
}
