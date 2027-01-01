import { computed, inject, Injectable, resource, signal } from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  getModelSettings,
  listGatewayModels,
  putModelSettings,
  testModelSettings,
} from '../../../api/generated/functions';
import type { ModelSettings } from '../../../api/generated/models';
import { isStatus, problemMessage, validationMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { plural } from '../../../shared/words';
import { gatewayStatus, type SettingsForm, settingsRequest } from './model-access-view';

export const MODELS_FORBIDDEN = { 'status:403': 'Only owners and admins set up the models.' };

/** The gateway's models, or why there are none to pick from yet. */
interface Served {
  readonly models: readonly string[];
  /** The models the gateway has no price for, and those an admin allowed all the same (ADR-0135). */
  readonly withoutPrice: readonly string[];
  readonly allowed: readonly string[];
  readonly unavailable: string | null;
}

const NONE: Omit<Served, 'unavailable'> = { models: [], withoutPrice: [], allowed: [] };

/**
 * The company's model settings, for the pages that show a part of them: the gateway, everyone's
 * budget and the alerts are one record, which one request saves. Provided by Budgets and by Models,
 * whose open gateway shares the list's.
 */
@Injectable()
export class ModelSettingsStore {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  private readonly notify = inject(Notify);

  readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getModelSettings, { companyId }),
  });
  readonly loaded = computed<ModelSettings | null>(() =>
    this.settings.hasValue() ? (this.settings.value() ?? null) : null,
  );
  readonly status = computed(() => {
    const settings = this.loaded();
    return settings ? gatewayStatus(settings) : null;
  });
  /** The company's gateway team makes the keys (ADR-0094): it holds the budgets and lists no models. */
  readonly provided = computed(() => {
    const settings = this.loaded();
    return !!settings?.configured && settings.gateway === 'PROVIDED';
  });

  /**
   * The models are asked again when a test or a save changes whether the gateway passed its test;
   * a computed of its own, so that a save that changes nothing else asks nothing.
   */
  readonly servedKey = computed(() => {
    const companyId = this.current.id();
    const settings = this.loaded();
    return companyId && settings
      ? `${companyId}|${settings.relayEnabled}|${settings.testedAt ?? ''}`
      : undefined;
  });
  readonly served = resource({
    params: () => this.servedKey(),
    loader: async ({ params }): Promise<Served> => {
      const companyId = params.split('|')[0];
      try {
        const list = await this.api.invoke(listGatewayModels, { companyId });
        return {
          models: list.models,
          withoutPrice: list.withoutPrice,
          allowed: list.withoutPriceAllowed,
          unavailable: null,
        };
      } catch (error) {
        return {
          ...NONE,
          unavailable: isStatus(error, 409)
            ? 'The gateway lists its models once it passes its test.'
            : problemMessage(error),
        };
      }
    },
  });
  private readonly list = computed<Served>(() =>
    this.served.hasValue()
      ? (this.served.value() ?? { ...NONE, unavailable: null })
      : { ...NONE, unavailable: null },
  );
  readonly models = computed(() => this.list().models);
  readonly withoutPrice = computed(() => this.list().withoutPrice);
  /** Why no model can be picked, or what a gateway that lists none means. */
  readonly modelsNote = computed(() =>
    this.provided()
      ? 'Each key serves the models its gateway team allows.'
      : this.list().unavailable,
  );

  readonly saving = signal(false);
  readonly saveError = signal<string | null>(null);

  /** Saves the settings with the form's values; null when it was refused, which `saveError` says. */
  async save(form: SettingsForm, done: string): Promise<ModelSettings | null> {
    const companyId = this.current.id();
    const settings = this.loaded();
    if (!companyId || !settings || this.saving()) return null;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const saved = await this.api.invoke(putModelSettings, {
        companyId,
        body: settingsRequest(form, settings),
      });
      this.settings.set(saved);
      this.testResult.set(null);
      if (done) this.notify.success(done);
      return saved;
    } catch (error) {
      this.saveError.set(validationMessage(error, MODELS_FORBIDDEN));
      return null;
    } finally {
      this.saving.set(false);
    }
  }

  readonly testing = signal(false);
  /** The last test of this visit, in words. */
  readonly testResult = signal<{ readonly ok: boolean; readonly text: string } | null>(null);

  /** Asks the gateway for its models, as the relay will. */
  async test(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.testing()) return;
    this.testing.set(true);
    this.testResult.set(null);
    try {
      const result = await this.api.invoke(testModelSettings, { companyId });
      this.testResult.set({
        ok: result.ok,
        text: !result.ok
          ? 'The gateway answered, but not as expected.'
          : this.provided()
            ? 'It answered. Turns may start for whoever has a key entered.'
            : `It answered and serves ${plural(result.models.length, 'model')}.`,
      });
    } catch (error) {
      this.testResult.set({ ok: false, text: problemMessage(error, MODELS_FORBIDDEN) });
    } finally {
      this.testing.set(false);
      this.settings.reload();
    }
  }
}
