import { computed, inject, Injectable, resource } from '@angular/core';
import { Api } from '../../../api/generated/api';
import {
  getAccessReviewSettings,
  getAiAppPolicy,
  getAssistant,
  getCompanySettings,
  getCompanySignIn,
  getMemorySettings,
  getNotificationSettings,
  getRetention,
  getScimStatus,
  getSystemSettings,
  listDueAccessReviews,
  listScimTokens,
  listSecrets,
} from '../../../api/generated/functions';
import type { SecretMeta } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { LIST_AND_ITEM } from '../../../core/media-query';
import { pagedResource } from '../../../core/paged-resource';
import { can } from '../../../core/permissions';
import type { SectionId } from './settings-view';

const SECRETS_PAGE_SIZE = 100;

/**
 * What the settings' sections and their list both read, loaded once per visit to the settings: the
 * list says how each section stands from it, and a section that changes something sets it here, so
 * the list follows. A phone that opens one section by its address reads for that one alone.
 * Provided by `SettingsHome`, the parent of every section.
 */
@Injectable()
export class SettingsData {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  /** The list and the open section beside each other, or one over the other. */
  readonly at = listAndPage('', { room: LIST_AND_ITEM });
  /** The open section; a page of a section counts as it: `sign-in/scim`. */
  readonly section = computed(() => this.at.openId()?.split('/')[0] as SectionId | undefined);
  /** The address of the list, which every section leads back to. */
  readonly home = computed(() => ['/c', this.current.id(), 'settings']);

  readonly canListSecrets = computed(() => can.viewSecrets(this.current.access()));
  readonly canManageSystems = computed(() => can.manageSystems(this.current.access()));
  readonly canManageModels = computed(() => can.manageModelAccess(this.current.access()));

  /** The company to read for, while the list or one of these sections is in view. */
  private read(...sections: SectionId[]): string | undefined {
    const open = this.section();
    return this.at.seen() || (!!open && sections.includes(open)) ? this.current.id() : undefined;
  }

  /** The providers that make members of the company (ADR-0086). */
  readonly signIn = resource({
    params: () => this.read('sign-in'),
    loader: ({ params: companyId }) => this.api.invoke(getCompanySignIn, { companyId }),
  });
  /** Whether an identity provider adds and removes members (ADR-0087). */
  readonly scim = resource({
    params: () => this.read('sign-in'),
    loader: ({ params: companyId }) => this.api.invoke(getScimStatus, { companyId }),
  });

  /** The tokens an identity provider signs in with for SCIM; the list does not say them. */
  readonly scimTokens = resource({
    params: () => (this.section() === 'sign-in' ? this.current.id() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(listScimTokens, { companyId }),
  });

  /** Members' own MCP servers. */
  readonly systems = resource({
    params: () => this.read('members'),
    loader: ({ params: companyId }) => this.api.invoke(getSystemSettings, { companyId }),
  });
  /** What a trigger may pay with (ADR-0085), and how much a webhook may deliver. */
  readonly company = resource({
    params: () => this.read('members', 'limits'),
    loader: ({ params: companyId }) => this.api.invoke(getCompanySettings, { companyId }),
  });

  /** How often an agent's access is reviewed (ADR-0128), and the reviews that are overdue. */
  readonly reviews = resource({
    params: () => this.read('access-reviews'),
    loader: ({ params: companyId }) => this.api.invoke(getAccessReviewSettings, { companyId }),
  });
  readonly dueReviews = resource({
    params: () => this.read('access-reviews'),
    loader: ({ params: companyId }) => this.api.invoke(listDueAccessReviews, { companyId }),
  });

  /** The Setup assistant's settings (ADR-0127). */
  readonly assistant = resource({
    params: () => (this.canManageModels() ? this.read('assistant') : undefined),
    loader: ({ params: companyId }) => this.api.invoke(getAssistant, { companyId }),
  });
  /** The model that tidies agents' memories (ADR-0065). */
  readonly memory = resource({
    params: () => (this.canManageModels() ? this.read('memory') : undefined),
    loader: ({ params: companyId }) => this.api.invoke(getMemorySettings, { companyId }),
  });
  /** The channels of agents' notifications (ADR-0133). */
  readonly notifications = resource({
    params: () => (this.canManageModels() ? this.read('notifications') : undefined),
    loader: ({ params: companyId }) => this.api.invoke(getNotificationSettings, { companyId }),
  });

  /** Which AI apps are shown conversations above Standard (ADR-0131). */
  readonly aiApps = resource({
    params: () => (this.canManageModels() ? this.read('ai-apps') : undefined),
    loader: ({ params: companyId }) => this.api.invoke(getAiAppPolicy, { companyId }),
  });

  readonly secrets = pagedResource<SecretMeta, string>({
    params: () => (this.canListSecrets() ? this.read('secrets') : undefined),
    load: (companyId, cursor) =>
      this.api.invoke(listSecrets, { companyId, limit: SECRETS_PAGE_SIZE, cursor }),
  });
  /** How long content is kept, and what the next sweep removes. */
  readonly retention = resource({
    params: () => this.read('retention'),
    loader: ({ params: companyId }) => this.api.invoke(getRetention, { companyId }),
  });
}
