import { computed, inject, resource, type Signal } from '@angular/core';
import { Api } from '../api/generated/api';
import { listGatewayModels, listSystems, listSystemTools } from '../api/generated/functions';
import { problemMessage, toProblem } from '../api/problem';
import { loadAll } from '../core/company-data';
import { CurrentCompany } from '../core/current-company';
import { type OwnServerOption, withoutPriceOf, writingModelsOf } from './agent-settings-model';
import { modelHostingOf } from './security-levels';

/** What an agent's settings choose among, as each page reads it. */

/**
 * The models the company's gateway serves, for `agent-settings-form`, and why there are none: no
 * gateway is set up (`GATEWAY_NOT_CONFIGURED`) or it does not answer. Made in an injection context.
 */
export function gatewayModels() {
  const api = inject(Api);
  const current = inject(CurrentCompany);
  const read = resource({
    params: () => current.id(),
    loader: ({ params: companyId }) => api.invoke(listGatewayModels, { companyId }),
  });
  const list = computed(() => (read.hasValue() ? read.value() : undefined));
  return {
    models: computed(() => writingModelsOf(list() ?? null)),
    /** Where each model runs (ADR-0131), for the model picker's marks. */
    hosting: computed(() => modelHostingOf(list())),
    /** The models without a price (ADR-0135), for the same picker. */
    withoutPrice: computed(() => withoutPriceOf(list() ?? null)),
    /** The code of the failed read; null while it has not failed or without one. */
    code: computed(() => (read.error() ? (toProblem(read.error()).code ?? null) : null)),
    /** Why the read failed, unless the page has words of its own for its code. */
    failure: computed(() =>
      read.error()
        ? `The gateway’s models could not be read: ${problemMessage(read.error())}`
        : null,
    ),
  };
}

/** The reader's own MCP servers, with the tools each serves. Made in an injection context. */
export function ownServers(): Signal<readonly OwnServerOption[]> {
  const api = inject(Api);
  const current = inject(CurrentCompany);
  const read = resource({
    params: () => current.id(),
    loader: async ({ params: companyId }): Promise<OwnServerOption[]> => {
      const systems = await loadAll((cursor) =>
        api.invoke(listSystems, { companyId, limit: 100, cursor }),
      );
      return Promise.all(
        systems
          .filter((s) => s.personal && s.kind === 'MCP')
          .map(async (system) => ({
            system,
            tools: await api
              .invoke(listSystemTools, { companyId, systemId: system.id })
              .then((list) => list.items)
              .catch(() => null),
          })),
      );
    },
  });
  return computed(() => (read.hasValue() ? (read.value() ?? []) : []));
}
