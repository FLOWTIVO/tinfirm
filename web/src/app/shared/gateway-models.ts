import { computed, inject, resource, type Signal } from '@angular/core';
import { Api } from '../api/generated/api';
import {
  getCompanyKeyModelAccess,
  listGatewayModels,
  listSystems,
  listSystemTools,
} from '../api/generated/functions';
import { isStatus, problemMessage, toProblem } from '../api/problem';
import { loadAll } from '../core/company-data';
import { CurrentCompany } from '../core/current-company';
import { modelChoices, type OwnServerOption } from './agent-settings-model';
import { modelHostingOf } from './security-levels';

/** What the company's model settings and an agent's settings choose among, as each page reads it. */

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
    models: computed(() => list()?.models ?? []),
    /** Where each model runs (ADR-0131), for the model picker's marks. */
    hosting: computed(() => modelHostingOf(list())),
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

/**
 * The models a company setting chooses among: those the gateway serves and the company key allows.
 * `unset` is the note while no gateway is set up. Made in an injection context.
 */
export function companyModels(unset: string) {
  const api = inject(Api);
  const current = inject(CurrentCompany);
  const key = resource({
    params: () => current.id(),
    loader: ({ params: companyId }) => api.invoke(getCompanyKeyModelAccess, { companyId }),
  });
  const served = resource({
    params: () => current.id(),
    loader: async ({ params: companyId }): Promise<{ models: string[]; note: string | null }> => {
      try {
        return { models: (await api.invoke(listGatewayModels, { companyId })).models, note: null };
      } catch (error) {
        return { models: [], note: isStatus(error, 409) ? unset : problemMessage(error) };
      }
    },
  });
  /** The company key: the models it allows, and its state. */
  const keyValue = computed(() => (key.hasValue() ? key.value() : undefined));
  const servedValue = computed(() => (served.hasValue() ? served.value() : undefined));
  return {
    key: keyValue,
    loading: computed(
      () => (key.isLoading() && !key.hasValue()) || (served.isLoading() && !served.hasValue()),
    ),
    /** Why the gateway serves none. */
    note: computed(() => servedValue()?.note ?? null),
    choices: (model: Signal<string>) =>
      computed(() => modelChoices(servedValue()?.models ?? [], keyValue()?.models ?? [], model())),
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
