import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  createGrant,
  lendSystemCredential,
  listGroups,
  listServiceIdentities,
} from '../../../api/generated/functions';
import type {
  AccountAccess,
  ExternalSystem,
  SystemCredential,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { ErrorAlert } from '../../../shared/error-alert';
import { FIELDS } from '../../../shared/place/fields';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { ACCESS_CHOICES, CREDENTIAL_MESSAGES, triggersFollowing } from './credential-labels';

const LIMIT = 200;

/** To whom a credential is lent: a group (a grant) or a service account (a lending). */
export type LendTo = 'group' | 'service-account';

/** What was lent, for the page's notice. */
export interface Lent {
  readonly to: LendTo;
  /** The group's or the service account's name. */
  readonly name: string;
  readonly access: AccountAccess;
}

/**
 * The credential a service account borrows on the system now, other than this one: lending it
 * this one replaces that one (a service account borrows at most one per system, ADR-0072).
 */
export function borrowedElsewhere(
  credentials: readonly SystemCredential[],
  credentialId: string,
  serviceIdentityId: string,
): SystemCredential | null {
  return (
    credentials.find(
      (c) =>
        c.id !== credentialId &&
        c.serviceAccounts.some((lending) => lending.serviceIdentityId === serviceIdentityId),
    ) ?? null
  );
}

/**
 * Lend a system's credential (ADR-0072). To a group (`createGrant`): its members may then act with
 * it in their own conversations, when they hold no account of their own on the system, read-only
 * (no write tool) or with writes. To a service account (`lendSystemCredential`): the triggers that
 * act as it act with this credential; it borrows one per system, so lending it this one replaces
 * what it borrowed here, and its triggers that acted with that one switch to this one, their authors
 * told. The groups and service accounts it is lent to already are not offered.
 */
@Component({
  selector: 'app-credential-lend-dialog',
  imports: [
    ErrorAlert,
    HlmButton,
    HlmNativeSelectImports,
    HlmSpinner,
    Notice,
    Segmented,
    ...FIELDS,
    ...PANEL,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="lend-dialog"
      [heading]="'Lend ' + (credential()?.name ?? 'it')"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <form id="lend-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <app-error-alert testId="lend-error" [message]="error()" />
        <app-field name="To" labelId="lend-to-label">
          <app-segmented
            inputId="lend-to"
            labelledBy="lend-to-label"
            [options]="toOptions"
            [value]="to()"
            (valueChange)="setTo($event)"
          />
        </app-field>

        @if (to() === 'group') {
          <app-field
            name="Group"
            for="lend-group"
            [hint]="
              'Its people act with it on ' +
              system().name +
              ' in their own conversations, where they have no account of their own.'
            "
            [error]="submitted() && !pickedId() ? 'Pick the group to lend it to.' : ''"
          >
            <hlm-native-select
              selectId="lend-group"
              [value]="pickedId()"
              [disabled]="groups.isLoading()"
              (valueChange)="pickedId.set($event ?? '')"
            >
              <option value="">
                {{
                  groups.isLoading()
                    ? 'Loading…'
                    : groupOptions().length
                      ? 'Pick a group'
                      : 'Every group has it already'
                }}
              </option>
              @for (group of groupOptions(); track group.id) {
                <option [value]="group.id">{{ group.name }}</option>
              }
            </hlm-native-select>
          </app-field>
        } @else {
          <app-field
            name="Service account"
            for="lend-service-account"
            hint="It acts with it in its triggers, which its budget pays. It borrows one account on each system."
            [error]="submitted() && !pickedId() ? 'Pick the service account to lend it to.' : ''"
          >
            <hlm-native-select
              selectId="lend-service-account"
              [value]="pickedId()"
              [disabled]="serviceAccounts.isLoading()"
              (valueChange)="pickedId.set($event ?? '')"
            >
              <option value="">
                {{
                  serviceAccounts.isLoading()
                    ? 'Loading…'
                    : serviceAccountOptions().length
                      ? 'Pick a service account'
                      : 'No service account to lend it to'
                }}
              </option>
              @for (account of serviceAccountOptions(); track account.id) {
                <option [value]="account.id">
                  {{ account.name }}{{ account.status === 'SUSPENDED' ? ' (suspended)' : '' }}
                </option>
              }
            </hlm-native-select>
          </app-field>
        }

        <app-field name="It may" labelId="lend-access-label" [hint]="accessHint()">
          <app-segmented
            inputId="lend-access"
            labelledBy="lend-access-label"
            [options]="accessOptions"
            [value]="access()"
            (valueChange)="setAccess($event)"
          />
        </app-field>

        @if (replaces(); as other) {
          <app-notice data-testid="lend-replaces">
            {{ pickedName() }} borrows “{{ other.name }}” on {{ system().name }} now. This one
            replaces it{{ other.following ? ': ' + other.following : '; no trigger acts with it' }}.
          </app-notice>
        }
      </form>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="open.set(false)"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="lend-form"
        class="max-md:flex-1"
        data-testid="lend-save"
        [disabled]="busy()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        }
        Lend it
      </button>
    </app-panel>
  `,
})
export class CredentialLendDialog {
  private readonly api = inject(Api);

  readonly open = model(false);
  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** The credential to lend. */
  readonly credential = input<SystemCredential | null>(null);
  /** The system's credentials, to say which one a service account borrows here now. */
  readonly credentials = input<readonly SystemCredential[]>([]);
  readonly lent = output<Lent>();

  protected readonly accessOptions: readonly SegmentedOption[] = ACCESS_CHOICES.map((choice) => ({
    value: choice.value,
    label: choice.label,
  }));
  protected readonly toOptions: readonly SegmentedOption[] = [
    { value: 'service-account', label: 'A service account' },
    { value: 'group', label: 'A group' },
  ];
  protected readonly to = signal<LendTo>('service-account');
  protected readonly pickedId = signal('');
  protected readonly access = signal<AccountAccess>('READ');
  protected readonly accessHint = computed(
    () => ACCESS_CHOICES.find((choice) => choice.value === this.access())?.hint ?? '',
  );
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Read each time it opens, so that a new group or service account is there. */
  private readonly loadKey = computed(() =>
    this.open() ? { companyId: this.companyId(), to: this.to(), at: Date.now() } : undefined,
  );

  protected readonly groups = resource({
    params: () => {
      const key = this.loadKey();
      return key?.to === 'group' ? key : undefined;
    },
    loader: ({ params }) =>
      loadAll((cursor) =>
        this.api.invoke(listGroups, { companyId: params.companyId, limit: LIMIT, cursor }),
      ),
  });
  protected readonly groupOptions = computed(() => {
    const lent = new Set((this.credential()?.grants ?? []).map((g) => g.groupId));
    return (this.groups.hasValue() ? this.groups.value() : []).filter((g) => !lent.has(g.id));
  });

  protected readonly serviceAccounts = resource({
    params: () => {
      const key = this.loadKey();
      return key?.to === 'service-account' ? key : undefined;
    },
    loader: ({ params }) =>
      loadAll((cursor) =>
        this.api.invoke(listServiceIdentities, {
          companyId: params.companyId,
          limit: LIMIT,
          cursor,
        }),
      ),
  });
  protected readonly serviceAccountOptions = computed(() => {
    const lent = new Set(
      (this.credential()?.serviceAccounts ?? []).map((l) => l.serviceIdentityId),
    );
    return (this.serviceAccounts.hasValue() ? this.serviceAccounts.value() : []).filter(
      (s) => !lent.has(s.id) && s.status !== 'LEFT',
    );
  });
  protected readonly pickedName = computed(
    () => this.serviceAccountOptions().find((s) => s.id === this.pickedId())?.name ?? '',
  );
  /**
   * What the picked service account borrows on the system now, which this lending replaces, and
   * its triggers that act with that one and switch to this one (none: nothing switches).
   */
  protected readonly replaces = computed(() => {
    const credential = this.credential();
    const picked = this.pickedId();
    if (!credential || !picked || this.to() !== 'service-account') return null;
    const other = borrowedElsewhere(this.credentials(), credential.id, picked);
    if (!other) return null;
    const lending = other.serviceAccounts.find((l) => l.serviceIdentityId === picked);
    return {
      name: other.name,
      following: lending ? triggersFollowing(lending, credential.name) : null,
    };
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.setTo('service-account');
        this.submitted.set(false);
        this.busy.set(false);
        this.error.set(null);
      });
    });
  }

  /** A group reads only until someone says more; a service account always wrote (ADR-0072, point 1). */
  protected setTo(value: string): void {
    const to: LendTo = value === 'group' ? 'group' : 'service-account';
    this.to.set(to);
    this.pickedId.set('');
    this.access.set(to === 'group' ? 'READ' : 'WRITE');
    this.submitted.set(false);
    this.error.set(null);
  }

  protected setAccess(value: string): void {
    if (value === 'READ' || value === 'WRITE') this.access.set(value);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.submitted.set(true);
    const credential = this.credential();
    const picked = this.pickedId();
    if (!credential || !picked || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const access = this.access();
    try {
      if (this.to() === 'group') {
        const grant = await this.api.invoke(createGrant, {
          companyId: this.companyId(),
          body: { credentialId: credential.id, groupId: picked, access },
        });
        this.open.set(false);
        this.lent.emit({ to: 'group', name: grant.groupName, access: grant.access });
      } else {
        const name = this.pickedName();
        await this.api.invoke(lendSystemCredential, {
          companyId: this.companyId(),
          systemId: this.system().id,
          credentialId: credential.id,
          serviceIdentityId: picked,
          body: { access },
        });
        this.open.set(false);
        this.lent.emit({ to: 'service-account', name, access });
      }
    } catch (error) {
      this.error.set(problemMessage(error, CREDENTIAL_MESSAGES));
    } finally {
      this.busy.set(false);
    }
  }
}
