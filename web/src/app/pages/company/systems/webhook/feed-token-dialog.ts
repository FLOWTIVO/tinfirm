import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../../api/generated/api';
import { setFeedToken } from '../../../../api/generated/functions';
import type {
  ExternalSystem,
  FeedTokenRequest,
  FeedTokenScheme,
} from '../../../../api/generated/models';
import { problemMessage } from '../../../../api/problem';
import { ErrorAlert } from '../../../../shared/error-alert';
import { FIELDS } from '../../../../shared/place/fields';
import { PANEL } from '../../../../shared/place/panel';

/** How a feed's token may be sent (ADR-0129), as the choice names it. */
export const FEED_TOKEN_SCHEMES: Record<FeedTokenScheme, string> = {
  BEARER: 'Authorization: Bearer',
  BASIC: 'A username and password',
  HEADER: 'A header of its own',
};

/** A header's name a feed's token may go in: `Authorization` is what the other two ways send. */
const HEADER = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Stores the token or password of a feed that is not public (ADR-0129): how it is sent, and the
 * token, which Tinfirm keeps in its vault and never shows. It replaces the one the feed has, or
 * asks to remove it. The page reads the feed once it is stored.
 */
@Component({
  selector: 'app-feed-token-dialog',
  imports: [
    ErrorAlert,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    ...FIELDS,
    ...PANEL,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="feed-token-dialog"
      width="narrow"
      heading="Token of the feed"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <form
        id="feed-token-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); save()"
      >
        <p class="text-sm text-pretty">
          For a feed that is not public. Tinfirm sends it to {{ origin() }} only, and removes it if
          the feed moves to another host.
        </p>
        <app-field name="It goes as" for="feed-token-scheme">
          <hlm-native-select
            selectId="feed-token-scheme"
            [value]="scheme()"
            (valueChange)="scheme.set($any($event))"
          >
            @for (choice of schemes; track choice.value) {
              <option [value]="choice.value">{{ choice.label }}</option>
            }
          </hlm-native-select>
        </app-field>
        @if (scheme() === 'BASIC') {
          <app-field name="Username" for="feed-token-username">
            <input
              hlmInput
              id="feed-token-username"
              autocomplete="off"
              spellcheck="false"
              maxlength="200"
              [value]="username()"
              (input)="username.set($any($event.target).value)"
            />
          </app-field>
        }
        @if (scheme() === 'HEADER') {
          <app-field name="Header" for="feed-token-header">
            <input
              hlmInput
              id="feed-token-header"
              class="font-mono"
              autocomplete="off"
              spellcheck="false"
              maxlength="64"
              placeholder="PRIVATE-TOKEN"
              [value]="header()"
              (input)="header.set($any($event.target).value)"
            />
          </app-field>
        }
        <app-field
          for="feed-token-value"
          hint="Give it read access to the feed and nothing more. Tinfirm keeps it in its vault and never shows it again."
          [name]="scheme() === 'BASIC' ? 'Password' : 'Token'"
        >
          <input
            hlmInput
            id="feed-token-value"
            type="password"
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            [placeholder]="
              system().feedToken ? 'Stored. Paste a new one to replace it' : 'Paste it here'
            "
            [value]="token()"
            (input)="token.set($any($event.target).value)"
          />
        </app-field>
        <app-error-alert testId="feed-token-error" [message]="error()" />
        @if (system().feedToken) {
          <button
            hlmBtn
            variant="ghost"
            size="sm"
            type="button"
            class="text-destructive -ms-2.5 self-start max-md:h-11"
            data-testid="remove-feed-token"
            [disabled]="saving()"
            (click)="remove.emit()"
          >
            Remove the token
          </button>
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
        form="feed-token-form"
        class="max-md:flex-1"
        data-testid="feed-token-save"
        [disabled]="saving() || !fits()"
      >
        @if (saving()) {
          <hlm-spinner aria-hidden="true" />
        }
        Save and read it
      </button>
    </app-panel>
  `,
})
export class FeedTokenDialog {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly open = model(false);
  /** Stored: the page reads the system again and tests the feed. */
  readonly stored = output<void>();
  /** The stored one is to be removed: the host asks first. */
  readonly remove = output<void>();

  protected readonly schemes = Object.entries(FEED_TOKEN_SCHEMES).map(([value, label]) => ({
    value: value as FeedTokenScheme,
    label,
  }));

  /** The way the feed's token is sent now; each opening starts from it, with the token empty. */
  protected readonly scheme = linkedSignal<boolean, FeedTokenScheme>({
    source: this.open,
    computation: () => this.system().feedToken?.scheme ?? 'BEARER',
  });
  protected readonly username = linkedSignal<boolean, string>({
    source: this.open,
    computation: () => this.system().feedToken?.username ?? '',
  });
  protected readonly header = linkedSignal<boolean, string>({
    source: this.open,
    computation: () => this.system().feedToken?.header ?? '',
  });
  /** The token as typed, held only while the dialog is open. */
  protected readonly token = linkedSignal<boolean, string>({
    source: this.open,
    computation: () => '',
  });
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly saving = signal(false);

  /** The feed's host, the only one the token goes to. */
  protected readonly origin = computed(() => {
    try {
      return new URL(this.system().baseUrl ?? '').host;
    } catch {
      return 'its host';
    }
  });
  protected readonly fits = computed(() => {
    if (!this.token().trim()) return false;
    switch (this.scheme()) {
      case 'BASIC':
        return !!this.username().trim() && !this.username().includes(':');
      case 'HEADER':
        return (
          HEADER.test(this.header().trim()) &&
          this.header().trim().toLowerCase() !== 'authorization'
        );
      default:
        return true;
    }
  });

  protected async save(): Promise<void> {
    if (this.saving() || !this.fits()) return;
    this.saving.set(true);
    this.error.set(null);
    const scheme = this.scheme();
    const body: FeedTokenRequest = {
      scheme,
      // A password may begin or end with a space.
      token: scheme === 'BASIC' ? this.token() : this.token().trim(),
      ...(scheme === 'BASIC' ? { username: this.username().trim() } : {}),
      ...(scheme === 'HEADER' ? { header: this.header().trim() } : {}),
    };
    try {
      await this.api.invoke(setFeedToken, {
        companyId: this.companyId(),
        systemId: this.system().id,
        body,
      });
      this.open.set(false);
      this.stored.emit();
    } catch (error) {
      this.error.set(problemMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
