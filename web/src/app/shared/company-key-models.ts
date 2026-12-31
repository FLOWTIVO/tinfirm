import { computed, inject, resource, type Signal } from '@angular/core';
import { Api } from '../api/generated/api';
import { getCompanyKeyModelAccess, listGatewayModels } from '../api/generated/functions';
import type { GatewayModelList, ModelAccessView } from '../api/generated/models';
import { isStatus, problemMessage } from '../api/problem';
import { modelChoices, withoutPriceOf, writingModelsOf } from './agent-settings-model';

/** The models the company key allows, for a setting whose model that key pays for (ADR-0065). */
export interface CompanyKeyModels {
  /** The company key: the models it allows, and its state; undefined until it is read. */
  readonly key: Signal<ModelAccessView | undefined>;
  /** Whether the key or the gateway's models are still read for the first time. */
  readonly loading: Signal<boolean>;
  /** Why there is no model to choose; null when there are some, or before they are read. */
  readonly note: Signal<string | null>;
  /** The models to choose among, the current one first when it is not offered now; no decision model (ADR-0142). */
  readonly choices: Signal<{ value: string; label: string }[]>;
  /** The decision models the key allows, which answer questions and write no text. */
  readonly decisions: Signal<{ value: string; label: string }[]>;
}

/**
 * Reads the company key and the gateway's models for a company, in an injection context.
 *
 * @param companyId the company; undefined reads nothing
 * @param current the model chosen now; '' for none
 * @param noGateway what to say while the gateway has not passed its test
 */
export function companyKeyModels(
  companyId: () => string | undefined,
  current: () => string,
  noGateway: string,
): CompanyKeyModels {
  const api = inject(Api);
  const key = resource({
    params: () => companyId(),
    loader: ({ params }) => api.invoke(getCompanyKeyModelAccess, { companyId: params }),
  });
  const served = resource({
    params: () => companyId(),
    loader: async ({ params }): Promise<{ list: GatewayModelList | null; note: string | null }> => {
      try {
        return { list: await api.invoke(listGatewayModels, { companyId: params }), note: null };
      } catch (error) {
        return { list: null, note: isStatus(error, 409) ? noGateway : problemMessage(error) };
      }
    },
  });
  const keyValue = computed(() => (key.hasValue() ? key.value() : undefined));
  const servedValue = computed(() => (served.hasValue() ? served.value() : undefined));
  return {
    key: keyValue,
    loading: computed(
      () => (key.isLoading() && !key.hasValue()) || (served.isLoading() && !served.hasValue()),
    ),
    note: computed(() => servedValue()?.note ?? null),
    choices: computed(() => {
      const list = servedValue()?.list ?? null;
      return modelChoices(
        writingModelsOf(list),
        keyValue()?.models ?? [],
        current(),
        {},
        'STANDARD',
        withoutPriceOf(list),
      );
    }),
    decisions: computed(() => {
      const list = servedValue()?.list ?? null;
      return modelChoices(
        list?.decisionModels ?? [],
        keyValue()?.models ?? [],
        '',
        {},
        'STANDARD',
        withoutPriceOf(list),
      );
    }),
  };
}

/** What the server says when it refuses the model of such a setting; its own words for a 400. */
export const COMPANY_KEY_MODEL_REFUSED =
  'The company key does not allow this model. Widen its models first.';
