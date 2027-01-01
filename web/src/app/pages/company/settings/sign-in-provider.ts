import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideDownload,
  lucideExternalLink,
  lucideFileKey,
  lucideFileText,
  lucideUserCog,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { CopyButton } from '../../../shared/copy-button';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { CopyField } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { Fact, ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { formatDay, Time } from '../../../shared/time';
import { UnfoldRow } from '../../../shared/unfold-row';
import { SettingsData } from './settings-data';
import {
  certificateEndsSoon,
  certificatesOf,
  makesMembers,
  metadataError,
  roleMapEntries,
  rolesOf,
  SAML_GUIDES,
} from './sign-in-view';

/**
 * One identity provider (ADR-0086 decision 15), as the deployment declares it, read-only: its own
 * sign-in link; for a SAML one what its admin needs (the entity ID, the reply URL, the sign-on URL
 * of a portal's tile, the metadata to upload); and what Tinfirm read: who decides roles, both sides'
 * certificates and the state of the identity provider's metadata.
 */
@Component({
  selector: 'app-sign-in-provider',
  imports: [
    CopyButton,
    CopyField,
    ErrorState,
    Fact,
    HlmButton,
    ListSkeleton,
    NgIcon,
    Notice,
    ROWS,
    THING,
    Time,
    UnfoldRow,
  ],
  providers: [
    provideIcons({
      lucideDownload,
      lucideExternalLink,
      lucideFileKey,
      lucideFileText,
      lucideUserCog,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      backLabel="sign-in"
      leaves="back"
      [heading]="provider()?.name ?? 'Identity provider'"
      [back]="data.home().concat('sign-in')"
      [beside]="data.at.beside()"
    >
      @if (provider(); as p) {
        <span thingState class="truncate">{{ p.kind }} · {{ makes(p) }}</span>
      }
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        @if (data.signIn.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the identity provider"
            [error]="data.signIn.error()"
            (retry)="data.signIn.reload()"
          />
        } @else if (provider(); as p) {
          <div class="flex flex-col gap-3.5 max-md:p-4">
            @if (p.kind === 'SAML' && !samlServed()) {
              <app-notice
                tone="warn"
                heading="SAML needs an Enterprise licence"
                data-testid="saml-not-licensed"
              >
                Until this Tinfirm has one, signing in here ends on an error. A licence that ran out
                keeps SAML working.
              </app-notice>
            }
            @if (p.saml?.lastError) {
              <app-notice
                tone="fail"
                heading="The last read of its metadata failed"
                data-testid="saml-metadata-error"
              >
                {{ metadataError(p.saml!) }} The last good metadata stays in use.
                @if (p.saml!.lastErrorAt; as at) {
                  Failed <app-time [value]="at" />.
                }
              </app-notice>
            }
            @if (p.through === 'CLAIM') {
              <p
                class="text-muted-foreground text-sm text-pretty"
                data-testid="sign-in-through-claim"
              >
                This provider’s own company is another one. Its claim
                {{ p.roleClaim ? '“' + p.roleClaim + '”' : '' }} names this company’s people, with
                their roles.
              </p>
            }
            <app-copy-field
              label="Direct link"
              hint="The sign-in page with this provider only, for your people."
              testId="provider-link"
              [value]="p.directLink"
            />
          </div>
          @if (p.saml; as saml) {
            <app-sheet class="max-md:border-t">
              <app-row-group [heading]="'For ' + p.name">
                @for (value of forProvider(); track value.name) {
                  <li>
                    <div
                      app-setting
                      [name]="value.name"
                      [value]="value.value"
                      [opens]="false"
                      [title]="value.note"
                      [attr.data-testid]="value.testId"
                    >
                      <app-copy-button
                        settingEnd
                        [value]="value.value"
                        [ariaLabel]="'Copy the ' + value.said"
                      />
                    </div>
                  </li>
                }
                <li>
                  <div
                    app-setting
                    name="Metadata"
                    [opens]="false"
                    [value]="'Upload it at ' + p.name + ', or give it its address'"
                  >
                    <app-copy-button
                      settingEnd
                      ariaLabel="Copy the address of the metadata"
                      [value]="saml.spMetadataUrl"
                    />
                    <a
                      settingEnd
                      hlmBtn
                      variant="ghost"
                      size="icon"
                      download
                      aria-label="Download the metadata"
                      title="Download the metadata"
                      data-testid="saml-download"
                      [href]="saml.spMetadataUrl"
                    >
                      <ng-icon name="lucideDownload" aria-hidden="true" />
                    </a>
                  </div>
                </li>
              </app-row-group>
            </app-sheet>
          }
          <app-sheet class="max-md:border-t">
            <app-unfold-row
              class="border-t-0"
              icon="lucideUserCog"
              heading="Roles"
              data-testid="sign-in-roles"
              [summary]="roles().short"
            >
              <p>{{ roles().full }}</p>
              @if (roleMap().length > 0) {
                <dl>
                  @for (entry of roleMap(); track entry.role) {
                    <div app-fact [name]="entry.role">
                      <code class="font-mono text-xs">{{ entry.values.join(', ') }}</code>
                    </div>
                  }
                </dl>
              }
            </app-unfold-row>
            @if (p.saml; as saml) {
              <app-unfold-row
                icon="lucideFileKey"
                heading="Certificates"
                data-testid="saml-certificates"
                [summary]="certificatesText()"
              >
                @if (endsSoon()) {
                  <app-state unfoldState tone="warn">One ends soon</app-state>
                }
                <ul class="flex flex-col gap-2.5">
                  @for (item of certificates(); track item.certificate.sha256) {
                    <li class="flex flex-col">
                      <span class="wrap-anywhere"
                        ><span class="font-semibold">{{ item.side }}</span>
                        {{ item.certificate.subject }}</span
                      >
                      <span class="text-muted-foreground text-[0.8125rem]">
                        @if (soon(item.certificate)) {
                          <app-state tone="warn">Ends soon</app-state> ·
                        }
                        Ends <app-time mode="day" [value]="item.certificate.notAfter" /> ·
                        <code class="font-mono text-xs"
                          >{{ item.certificate.sha256.slice(0, 16) }}…</code
                        >
                      </span>
                    </li>
                  }
                </ul>
              </app-unfold-row>
              <app-unfold-row
                icon="lucideFileText"
                data-testid="saml-idp"
                [heading]="p.name + '’s metadata'"
                [summary]="metadataText()"
              >
                <p class="wrap-anywhere">{{ saml.idpEntityId ?? 'Not read yet' }}</p>
                <p class="text-muted-foreground text-[0.8125rem]">
                  From
                  {{
                    saml.metadataSource === 'file'
                      ? 'a file of the deployment'
                      : saml.metadataSource
                  }}
                  @if (saml.metadataReadAt; as at) {
                    · read <app-time [value]="at" />
                  }
                </p>
              </app-unfold-row>
            }
          </app-sheet>
          @if (p.saml) {
            <p
              class="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm max-md:border-t max-md:px-4 max-md:py-3"
              data-testid="saml-guides"
            >
              Guides:
              @for (guide of guides; track guide.href) {
                <a
                  class="text-primary inline-flex items-center gap-1 font-semibold underline-offset-4 hover:underline"
                  target="_blank"
                  rel="noopener"
                  [href]="guide.href"
                  >{{ guide.label }}
                  <ng-icon name="lucideExternalLink" size="14" aria-hidden="true"
                /></a>
              }
            </p>
          }
        } @else if (data.signIn.hasValue()) {
          <p class="text-muted-foreground text-sm max-md:p-4" data-testid="provider-missing">
            No identity provider has this address.
          </p>
        } @else {
          <app-list-skeleton [rows]="3" />
        }
      </div>
    </app-thing-page>
  `,
})
export class SignInProvider {
  protected readonly data = inject(SettingsData);

  readonly providerId = input.required<string>();

  protected readonly guides = SAML_GUIDES;
  protected readonly makes = makesMembers;
  protected readonly metadataError = metadataError;
  protected readonly soon = certificateEndsSoon;

  private readonly signIn = computed(() =>
    this.data.signIn.hasValue() ? this.data.signIn.value() : undefined,
  );
  protected readonly samlServed = computed(() => !!this.signIn()?.samlServed);
  protected readonly provider = computed(() =>
    this.signIn()?.providers.find((provider) => provider.id === this.providerId()),
  );
  protected readonly roles = computed(() => {
    const provider = this.provider();
    return provider ? rolesOf(provider) : { short: '', full: '' };
  });
  protected readonly roleMap = computed(() => roleMapEntries(this.provider()?.roleMap));

  /** What the identity provider's admin pastes there. */
  protected readonly forProvider = computed(() => {
    const saml = this.provider()?.saml;
    if (!saml) return [];
    return [
      {
        name: 'Entity ID',
        said: 'entity ID',
        value: saml.spEntityId,
        note: 'Also called the audience',
        testId: 'saml-entity-id',
      },
      {
        name: 'Reply URL',
        said: 'reply URL',
        value: saml.acsUrl,
        note: 'The assertion consumer service, HTTP-POST',
        testId: 'saml-acs-url',
      },
      {
        name: 'Sign-on URL',
        said: 'sign-on URL',
        value: saml.startUrl,
        note: 'A portal’s tile opens it: signing in always starts at Tinfirm',
        testId: 'saml-start-url',
      },
    ];
  });

  protected readonly certificates = computed(() => {
    const saml = this.provider()?.saml;
    return saml ? certificatesOf(saml) : [];
  });
  protected readonly endsSoon = computed(() =>
    this.certificates().some((item) => certificateEndsSoon(item.certificate)),
  );
  protected readonly certificatesText = computed(() => {
    const ends = this.certificates()
      .map((item) => item.certificate.notAfter)
      .sort();
    if (ends.length === 0) return 'None read yet';
    return this.endsSoon() ? '' : `All valid until ${formatDay(ends[0])}`;
  });
  protected readonly metadataText = computed(() => {
    const saml = this.provider()?.saml;
    if (!saml?.metadataReadAt) return 'Not read yet';
    return saml.validUntil ? `Valid until ${formatDay(saml.validUntil)}` : 'Read';
  });
}
