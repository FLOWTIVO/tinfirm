import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { form, FormField, maxLength, pattern, required, submit } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideAppWindow, lucideCable, lucideDownload, lucideKeyRound } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../../api/generated/api';
import { getChatManifest, setChatSecrets } from '../../../../api/generated/functions';
import type {
  ChatManifest,
  ChatSecretsRequest,
  ExternalSystem,
} from '../../../../api/generated/models';
import { mapSubmissionError } from '../../../../api/problem';
import { Notify } from '../../../../core/notify';
import { ErrorAlert } from '../../../../shared/error-alert';
import { saveFile } from '../../../../shared/files/save-file';
import { shownError } from '../../../../shared/forms';
import { CopyLine } from '../../../../shared/place/copy-line';
import { FIELDS } from '../../../../shared/place/fields';
import { PANEL } from '../../../../shared/place/panel';
import { SetupRow } from '../setup-row';
import { CHAT_SYSTEM_MESSAGES, chatPlatform } from './chat-words';

type SecretName = 'signingSecret' | 'appToken';

/** One of a Slack system's own secrets (package 5, §3.1): what it is, and which transport needs it. */
export interface SecretRow {
  readonly name: SecretName;
  readonly label: string;
  readonly set: boolean;
  readonly needed: boolean;
  /** What it is and where Slack shows it. */
  readonly hint: string;
}

/** The secrets of a Slack system, the one its transport needs first. */
export function secretRows(system: ExternalSystem): SecretRow[] {
  const chat = system.chat;
  const socket = chat?.transport === 'SOCKET_MODE';
  const rows: SecretRow[] = [
    {
      name: 'signingSecret',
      label: 'Signing secret',
      set: !!chat?.signingSecretSet,
      needed: !socket,
      hint: 'Basic Information › App Credentials › Signing Secret. Tinfirm checks every event Slack posts with it.',
    },
    {
      name: 'appToken',
      label: 'App-level token',
      set: !!chat?.appTokenSet,
      needed: socket,
      hint: 'Basic Information › App-Level Tokens: an xapp- token with connections:write. Tinfirm opens its connection to Slack with it.',
    },
  ];
  return socket ? rows.reverse() : rows;
}

/** One URL to set on the platform, with where it goes. */
export interface PlatformUrl {
  readonly label: string;
  readonly value: string;
  readonly where: string;
}

/** The URLs the admin sets on the platform: Slack's Events API's two, Teams' messaging endpoint. */
export function platformUrls(system: ExternalSystem): PlatformUrl[] {
  const chat = system.chat;
  if (!chat) return [];
  if (system.kind === 'TEAMS') {
    return chat.messagingUrl
      ? [
          {
            label: 'Messaging endpoint',
            value: chat.messagingUrl,
            where: 'The Azure Bot’s Configuration › Messaging endpoint.',
          },
        ]
      : [];
  }
  if (chat.transport === 'SOCKET_MODE') return [];
  const urls: PlatformUrl[] = [];
  if (chat.eventsUrl) {
    urls.push({
      label: 'Events request URL',
      value: chat.eventsUrl,
      where:
        'Event Subscriptions › Request URL. Store the signing secret first: Slack checks it at once.',
    });
  }
  if (chat.interactionsUrl) {
    urls.push({
      label: 'Interactivity request URL',
      value: chat.interactionsUrl,
      where: 'Interactivity & Shortcuts › Request URL, for the buttons of questions and approvals.',
    });
  }
  return urls;
}

/** The manifest as a file to save: Slack's JSON, or Teams' zip from its base64. */
export function manifestFile(manifest: ChatManifest): Blob {
  if (manifest.appPackage) {
    const bytes = Uint8Array.from(atob(manifest.appPackage), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: 'application/zip' });
  }
  return new Blob([JSON.stringify(manifest.manifest ?? {}, null, 2)], {
    type: 'application/json',
  });
}

/**
 * How a chat system is installed (package 5, §5.1), lines of its Setup: the app made from Tinfirm's
 * manifest (Slack) or its app package (Teams), with the URLs to set on the platform; how Slack's
 * events arrive; and Slack's own secrets, written and never shown again. The bot is a line of its own
 * (`app-chat-bot`).
 */
@Component({
  selector: 'app-chat-setup',
  imports: [
    CopyLine,
    ErrorAlert,
    FormField,
    HlmButton,
    HlmInput,
    HlmSpinner,
    NgIcon,
    SetupRow,
    ...FIELDS,
    ...PANEL,
  ],
  providers: [provideIcons({ lucideAppWindow, lucideCable, lucideDownload, lucideKeyRound })], // gitleaks:allow (icon names)
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block divide-y', 'data-testid': 'chat-setup' },
  template: `
    @let s = system();
    <app-setup-row
      icon="lucideAppWindow"
      data-testid="chat-app"
      [name]="'The app in ' + platform()"
      [value]="
        s.kind === 'TEAMS'
          ? 'Its app package, and the Azure Bot’s endpoint'
          : 'Its manifest' + (urls().length ? ' and the addresses it calls' : '')
      "
      [opens]="canManage()"
      (picked)="appOpen.set(true)"
    />
    @if (s.kind === 'SLACK') {
      <app-setup-row
        icon="lucideCable"
        name="Events arrive by"
        data-testid="chat-transport"
        [value]="
          s.chat?.transport === 'SOCKET_MODE'
            ? 'Socket Mode: Tinfirm opens the connection'
            : 'Events API: Slack calls Tinfirm'
        "
        [opens]="canManage()"
        (picked)="changeTransport.emit()"
      />
      @for (row of secrets(); track row.name) {
        <app-setup-row
          icon="lucideKeyRound"
          [name]="row.label"
          [attr.data-testid]="'secret-' + row.name"
          [attr.data-set]="row.set"
          [tone]="row.needed && !row.set && canManage() ? 'human' : 'muted'"
          [value]="
            row.needed
              ? row.set
                ? 'Stored'
                : 'Not stored yet: nothing arrives without it'
              : (row.set ? 'Stored, not' : 'Not') + ' needed with ' + transportLabel()
          "
          [opens]="canManage()"
          (picked)="openSecret(row)"
        />
      }
    }

    <app-panel
      testId="chat-app-dialog"
      [heading]="'The app in ' + platform()"
      [open]="appOpen()"
      (closed)="appOpen.set(false)"
    >
      <div class="flex flex-col gap-4">
        <div class="flex flex-col items-start gap-2">
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="max-md:h-11 max-md:w-full"
            data-testid="download-manifest"
            [disabled]="downloading()"
            (click)="download()"
          >
            @if (downloading()) {
              <hlm-spinner aria-hidden="true" />
            } @else {
              <ng-icon name="lucideDownload" aria-hidden="true" />
            }
            {{ s.kind === 'TEAMS' ? 'Download the app package' : 'Download the manifest' }}
          </button>
          <p class="text-muted-foreground text-[0.8125rem] text-pretty">
            {{
              s.kind === 'TEAMS'
                ? 'Upload it to Teams, and point the Azure Bot at Tinfirm. Teams always reaches in: Tinfirm must be reachable from the internet.'
                : 'Make an app from it at api.slack.com, then install it in your workspace.'
            }}
            @if (s.chat?.transport === 'SOCKET_MODE') {
              Turn Socket Mode on in its settings: no address to set, nothing reaches in.
            }
          </p>
        </div>
        @for (url of urls(); track url.label; let i = $index) {
          <app-field [name]="url.label" [labelId]="'chat-url-' + i" [hint]="url.where">
            <app-copy-line
              [value]="url.value"
              [label]="'the ' + url.label"
              [labelledBy]="'chat-url-' + i"
              [testId]="'chat-url-' + i"
            />
          </app-field>
        }
      </div>
    </app-panel>

    <app-panel
      testId="secret-dialog"
      width="narrow"
      [heading]="secretFor()?.label ?? ''"
      [open]="secretOpen()"
      (closed)="closeSecret()"
    >
      <form id="secret-form" class="flex flex-col gap-4" novalidate (submit)="onSecret($event)">
        <app-error-alert testId="secret-error" [message]="secretError()" />
        <app-field
          for="chat-secret"
          [name]="secretFor()?.label ?? ''"
          [hint]="secretFor()?.hint + ' Tinfirm keeps it in its vault and never shows it again.'"
          [error]="shownError(secretForm.value)"
        >
          <input
            hlmInput
            id="chat-secret"
            type="password"
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            [placeholder]="
              secretFor()?.set
                ? 'Stored. Paste a new one to replace it'
                : secretFor()?.name === 'appToken'
                  ? 'xapp-…'
                  : ''
            "
            [formField]="secretForm.value"
          />
        </app-field>
      </form>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="closeSecret()"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="secret-form"
        class="max-md:flex-1"
        data-testid="secret-save"
        [disabled]="secretForm().submitting()"
      >
        @if (secretForm().submitting()) {
          <hlm-spinner aria-hidden="true" />
        }
        Save
      </button>
    </app-panel>
  `,
})
export class ChatSetup {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** The system after a secret was stored. */
  readonly saved = output<ExternalSystem>();
  /** How its events arrive is changed in the system's own form. */
  readonly changeTransport = output<void>();

  protected readonly shownError = shownError;
  protected readonly appOpen = signal(false);
  protected readonly platform = computed(() => chatPlatform(this.system().kind));
  protected readonly urls = computed(() => platformUrls(this.system()));
  protected readonly secrets = computed(() => secretRows(this.system()));
  protected readonly transportLabel = computed(() =>
    this.system().chat?.transport === 'SOCKET_MODE' ? 'Socket Mode' : 'Events API',
  );

  // --- The manifest -------------------------------------------------------------------------

  protected readonly downloading = signal(false);

  protected async download(): Promise<void> {
    if (this.downloading()) return;
    this.downloading.set(true);
    try {
      const manifest = await this.api.invoke(getChatManifest, {
        companyId: this.companyId(),
        systemId: this.system().id,
      });
      saveFile(manifestFile(manifest), manifest.fileName);
    } catch (error) {
      this.notify.error('Couldn’t download it', error, CHAT_SYSTEM_MESSAGES);
    } finally {
      this.downloading.set(false);
    }
  }

  // --- A secret -----------------------------------------------------------------------------

  protected readonly secretOpen = signal(false);
  /** The secret in the dialog; kept after closing so that its text does not blank out. */
  protected readonly secretFor = signal<SecretRow | null>(null);
  protected readonly secretModel = signal({ value: '' });
  protected readonly secretError = signal<string | null>(null);
  protected readonly secretForm = form(this.secretModel, (path) => {
    required(path.value, { message: 'Paste it.' });
    maxLength(path.value, 500, { message: 'At most 500 characters.' });
    pattern(path.value, /^xapp-\S+$/, {
      message: 'An app-level token starts with xapp-.',
      when: () => this.secretFor()?.name === 'appToken',
    });
  });

  protected openSecret(row: SecretRow): void {
    this.secretFor.set(row);
    this.secretModel.set({ value: '' });
    this.secretForm().reset();
    this.secretError.set(null);
    this.secretOpen.set(true);
  }

  protected closeSecret(): void {
    this.secretOpen.set(false);
    this.secretModel.set({ value: '' });
  }

  protected onSecret(event: Event): void {
    event.preventDefault();
    const row = this.secretFor();
    if (!row) return;
    this.secretError.set(null);
    void submit(this.secretForm, async () => {
      const body: ChatSecretsRequest = { [row.name]: this.secretModel().value.trim() };
      try {
        const saved = await this.api.invoke(setChatSecrets, {
          companyId: this.companyId(),
          systemId: this.system().id,
          body,
        });
        this.closeSecret();
        this.saved.emit(saved);
        this.notify.success(`The ${row.label.toLowerCase()} is stored`);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.secretForm, error, {
          overrides: CHAT_SYSTEM_MESSAGES,
        });
        this.secretError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
