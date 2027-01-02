import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleQuestionMark, lucideDownload, lucideMail } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { getGmailDeployment, getOutlookManifest } from '../../../api/generated/functions';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { Notify } from '../../../core/notify';
import { saveFile } from '../../../shared/files/save-file';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { UnfoldRow } from '../../../shared/unfold-row';
import { SettingsData } from './settings-data';
import { needsEdition } from './settings-view';

/**
 * Settings › Mail add-ins: the Outlook add-in's manifest for this company (ADR-0074), which an
 * Exchange administrator uploads in the Microsoft 365 admin centre, or a person adds from a file;
 * and the Gmail add-on's deployment file (ADR-0083), which a Google Workspace administrator creates
 * in the Google Cloud project that the operator named. Both need Pro (ADR-0077): without the
 * feature the page says so and offers no file, which the server refuses too.
 */
@Component({
  selector: 'app-mail-settings',
  imports: [HlmButton, NgIcon, ROWS, RouterLink, THING, UnfoldRow],
  providers: [provideIcons({ lucideCircleQuestionMark, lucideDownload, lucideMail })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Mail add-ins"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">Ask an agent about an email, from the email</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        <app-sheet>
          <ul class="divide-y" aria-label="Mail add-ins">
            <li data-testid="outlook">
              <div
                app-setting
                name="Outlook"
                [opens]="false"
                [value]="outlookLicensed() ? 'Windows, Mac and the web' : needs('OUTLOOK_ADDIN')"
              >
                <app-tile settingLead icon="lucideMail" />
                @if (outlookLicensed()) {
                  <button
                    settingEnd
                    hlmBtn
                    variant="outline"
                    type="button"
                    class="max-md:h-11"
                    aria-label="Download the manifest for Outlook"
                    data-testid="outlook-manifest"
                    [disabled]="downloading()"
                    (click)="downloadManifest()"
                  >
                    <ng-icon name="lucideDownload" aria-hidden="true" />
                    Manifest
                  </button>
                }
              </div>
            </li>
            <li data-testid="gmail">
              <div app-setting name="Gmail" [opens]="false">
                <app-tile settingLead icon="lucideMail" />
                <span settingValue>
                  @if (!gmailLicensed()) {
                    {{ needs('GMAIL_ADDON') }}
                  } @else if (deployment.error()) {
                    <app-state tone="fail" data-testid="gmail-error"
                      >Couldn’t load its file</app-state
                    >
                  } @else if (deployment.hasValue()) {
                    @if (deployment.value().configured) {
                      In Gmail’s side panel
                    } @else {
                      <app-state tone="warn" data-testid="gmail-not-configured"
                        >Not set up yet</app-state
                      >
                    }
                  }
                </span>
                @if (gmailLicensed() && !deployment.error()) {
                  <button
                    settingEnd
                    hlmBtn
                    variant="outline"
                    type="button"
                    class="max-md:h-11"
                    aria-label="Download the deployment file for Gmail"
                    data-testid="gmail-deployment"
                    [disabled]="!deployment.hasValue()"
                    (click)="downloadDeployment()"
                  >
                    <ng-icon name="lucideDownload" aria-hidden="true" />
                    File
                  </button>
                }
                @if (gmailLicensed() && deployment.error()) {
                  <button
                    settingEnd
                    hlmBtn
                    variant="outline"
                    type="button"
                    class="max-md:h-11"
                    (click)="deployment.reload()"
                  >
                    Try again
                  </button>
                }
              </div>
            </li>
          </ul>
        </app-sheet>
        @if (outlookLicensed() || gmailLicensed()) {
          <app-sheet class="max-md:border-t">
            <app-unfold-row
              class="border-t-0"
              icon="lucideCircleQuestionMark"
              heading="How to give Outlook to everyone"
              summary="In the Microsoft 365 admin centre"
            >
              <p>
                Upload the manifest in the Microsoft 365 admin centre, under Integrated apps. To try
                it yourself, add it from a file under My add-ins in Outlook.
              </p>
              <p>Each person signs in once, and allows it to act as them.</p>
            </app-unfold-row>
            <app-unfold-row
              icon="lucideCircleQuestionMark"
              [heading]="gmailReady() ? 'How to give Gmail to everyone' : 'What Gmail still needs'"
              [summary]="
                gmailReady()
                  ? 'From your Google Cloud project'
                  : 'Two values, from whoever runs Tinfirm'
              "
            >
              <p>
                Create the deployment in your Google Cloud project with
                <code class="font-mono text-xs wrap-anywhere"
                  >gcloud workspace-add-ons deployments create</code
                >, and install it for yourself to try it. Then publish it to your domain from the
                Google Workspace Marketplace SDK.
              </p>
              @if (!gmailReady()) {
                <p>
                  Tinfirm refuses Gmail’s requests until whoever runs it sets these two to the
                  project’s values:
                </p>
                <code class="font-mono text-xs">TINFIRM_GMAIL_SERVICE_ACCOUNT</code>
                <code class="font-mono text-xs">TINFIRM_GMAIL_CLIENT_ID</code>
              }
              <p>Each person signs in once, and links their Google account.</p>
            </app-unfold-row>
          </app-sheet>
        } @else {
          <p
            class="text-muted-foreground text-sm text-pretty max-md:border-t max-md:p-4"
            data-testid="mail-edition"
          >
            Members ask an agent about an email without leaving their mail. An instance admin adds
            the licence key;
            <a
              class="text-primary font-semibold underline-offset-4 hover:underline"
              [routerLink]="['/c', current.id(), 'settings', 'licence']"
              >see the licence</a
            >.
          </p>
        }
      </div>
    </app-thing-page>
  `,
})
export class MailSettings {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly licence = inject(LicenceState);
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly needs = needsEdition;
  protected readonly outlookLicensed = computed(() => this.licence.has('OUTLOOK_ADDIN'));
  protected readonly gmailLicensed = computed(() => this.licence.has('GMAIL_ADDON'));

  protected readonly deployment = resource({
    params: () => (this.gmailLicensed() ? (this.current.id() ?? undefined) : undefined),
    loader: ({ params: companyId }) => this.api.invoke(getGmailDeployment, { companyId }),
  });
  protected readonly gmailReady = computed(
    () => !this.deployment.hasValue() || this.deployment.value().configured,
  );
  protected readonly downloading = signal(false);

  protected async downloadManifest(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.downloading()) return;
    this.downloading.set(true);
    try {
      const manifest = await this.api.invoke(getOutlookManifest, { companyId });
      saveFile(new Blob([manifest.manifest], { type: 'application/xml' }), manifest.fileName);
    } catch (error) {
      this.notify.error('Couldn’t download the manifest', error);
    } finally {
      this.downloading.set(false);
    }
  }

  protected downloadDeployment(): void {
    if (!this.deployment.hasValue()) return;
    const { deployment, fileName } = this.deployment.value();
    try {
      saveFile(new Blob([deployment], { type: 'application/json' }), fileName);
    } catch (error) {
      this.notify.error('Couldn’t download the deployment file', error);
    }
  }
}
