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
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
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

/** How a feed's token may be sent (ADR-0129), as the dialog's choice names it. */
export const FEED_TOKEN_SCHEMES: Record<FeedTokenScheme, string> = {
  BEARER: 'As a bearer token',
  BASIC: 'As a username and password',
  HEADER: 'In a header of its own',
};

/** A header's name a feed's token may go in: `Authorization` is what the other two ways send. */
const HEADER = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Stores the token or password of a feed that is not public (ADR-0129): how it is sent, and the
 * token, which Tinfirm keeps in its vault and never shows. It replaces the one the feed has. The
 * page tests the feed once it is stored.
 */
@Component({
  selector: 'app-feed-token-dialog',
  imports: [
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmDialogImports,
    HlmFieldImports,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
  ],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (closed)="open.set(false)">
      <hlm-dialog-content
        *hlmDialogPortal="let ctx"
        class="max-h-[92svh] overflow-y-auto sm:max-w-md"
        data-testid="feed-token-dialog"
      >
        <hlm-dialog-header>
          <h2 hlmDialogTitle>{{ system().feedToken ? 'Replace' : 'Add' }} the feed’s token</h2>
          <p hlmDialogDescription>
            For a feed that is not public. Tinfirm keeps it in its vault, sends it to {{ origin() }}
            only, and never shows it.
          </p>
        </hlm-dialog-header>
        <form
          id="feed-token-form"
          class="flex flex-col gap-4"
          novalidate
          (submit)="$event.preventDefault(); save()"
        >
          <div hlmField>
            <label hlmFieldLabel for="feed-token-scheme">How the feed takes it</label>
            <hlm-native-select
              selectId="feed-token-scheme"
              [value]="scheme()"
              (valueChange)="scheme.set($any($event))"
            >
              @for (choice of schemes; track choice.value) {
                <option hlmNativeSelectOption [value]="choice.value">{{ choice.label }}</option>
              }
            </hlm-native-select>
          </div>
          @if (scheme() === 'BASIC') {
            <div hlmField>
              <label hlmFieldLabel for="feed-token-username">Username</label>
              <input
                hlmInput
                id="feed-token-username"
                autocomplete="off"
                spellcheck="false"
                maxlength="200"
                [value]="username()"
                (input)="username.set($any($event.target).value)"
              />
            </div>
          }
          @if (scheme() === 'HEADER') {
            <div hlmField>
              <label hlmFieldLabel for="feed-token-header">Header</label>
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
            </div>
          }
          <div hlmField>
            <label hlmFieldLabel for="feed-token-value">{{
              scheme() === 'BASIC' ? 'Password' : 'Token'
            }}</label>
            <input
              hlmInput
              id="feed-token-value"
              type="password"
              class="font-mono"
              autocomplete="off"
              spellcheck="false"
              [value]="token()"
              (input)="token.set($any($event.target).value)"
            />
            <p hlmFieldDescription>
              Give it read access to the feed and nothing more. If the feed moves to another host,
              Tinfirm removes it.
            </p>
          </div>
          @if (error(); as message) {
            <div hlmAlert variant="destructive" data-testid="feed-token-error">
              <ng-icon name="lucideCircleAlert" aria-hidden="true" />
              <p hlmAlertDescription>{{ message }}</p>
            </div>
          }
        </form>
        <hlm-dialog-footer>
          <button hlmBtn variant="outline" type="button" hlmDialogClose>Cancel</button>
          <button
            hlmBtn
            type="submit"
            form="feed-token-form"
            data-testid="feed-token-save"
            [disabled]="saving() || !fits()"
          >
            @if (saving()) {
              <hlm-spinner aria-hidden="true" />
            }
            Store and test
          </button>
        </hlm-dialog-footer>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class FeedTokenDialog {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly open = model(false);
  /** Stored: the page reads the system again and tests the feed. */
  readonly stored = output<void>();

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
