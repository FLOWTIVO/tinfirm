import { inject, signal } from '@angular/core';
import { Api } from '../../api/generated/api';
import { updateRunnerHost } from '../../api/generated/functions';
import type { RunnerHost, RunnerHostUpdateRequest } from '../../api/generated/models';
import { problemMessage } from '../../api/problem';
import { CurrentCompany } from '../../core/current-company';
import { without } from '../../core/maps';
import type { PagedResource } from '../../core/paged-resource';

/**
 * How many runs each host of a list takes at a time, as the reader sets it: a value picked shows at
 * once, one save a host is on its way at a time, and only the newest pick follows it. A refused
 * save goes back to the server's value and says why. Made in an injection context.
 */
export class HostCapacity {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  /** Values picked and not answered yet, by host. */
  private readonly drafts = signal<ReadonlyMap<string, number | null>>(new Map());
  private readonly refusals = signal<ReadonlyMap<string, string>>(new Map());
  private readonly inFlight = new Set<string>();
  /** The newest value picked while a save of the same host is on its way. */
  private readonly queued = new Map<string, number | null>();

  /** `messages`: the page's own words for a refusal, by code. */
  constructor(
    private readonly hosts: Pick<PagedResource<RunnerHost>, 'update'>,
    private readonly messages: Record<string, string>,
  ) {}

  desired(host: RunnerHost): number | null {
    const draft = this.drafts().get(host.id);
    return draft === undefined ? (host.desiredMaxConcurrentRuns ?? null) : draft;
  }

  error(host: RunnerHost): string | null {
    return this.refusals().get(host.id) ?? null;
  }

  /** Sets it; null leaves the number to the host. */
  set(host: RunnerHost, value: number | null): void {
    const companyId = this.current.id();
    if (!companyId) return;
    this.drafts.update((m) => new Map(m).set(host.id, value));
    this.refusals.update((m) => without(m, host.id));
    if (this.inFlight.has(host.id)) this.queued.set(host.id, value);
    else void this.save(companyId, host.id, value);
  }

  private async save(companyId: string, hostId: string, value: number | null): Promise<void> {
    const body: RunnerHostUpdateRequest =
      value === null
        ? { clearDesiredMaxConcurrentRuns: true }
        : { desiredMaxConcurrentRuns: value };
    this.inFlight.add(hostId);
    try {
      const updated = await this.api.invoke(updateRunnerHost, {
        companyId,
        runnerHostId: hostId,
        body,
      });
      this.hosts.update((items) => items.map((h) => (h.id === updated.id ? updated : h)));
      if (!this.queued.has(hostId)) this.drafts.update((m) => without(m, hostId));
    } catch (error) {
      // A newer pick is on its way; only its outcome matters.
      if (!this.queued.has(hostId)) {
        this.drafts.update((m) => without(m, hostId));
        this.refusals.update((m) => new Map(m).set(hostId, problemMessage(error, this.messages)));
      }
    } finally {
      this.inFlight.delete(hostId);
      const next = this.queued.get(hostId);
      if (next !== undefined) {
        this.queued.delete(hostId);
        void this.save(companyId, hostId, next);
      }
    }
  }
}
