import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideKeyRound } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../api/generated/api';
import { renewOwnToken, revokeOwnToken } from '../../api/generated/functions';
import type { PersonalAccessToken } from '../../api/generated/models';
import { problemMessage } from '../../api/problem';
import { Notify } from '../../core/notify';
import { Session } from '../../core/session';
import { Confirmation, ConfirmDialog } from '../../shared/confirm-dialog';
import { ErrorAlert } from '../../shared/error-alert';
import { ErrorState } from '../../shared/error-state';
import { ListSkeleton } from '../../shared/list-skeleton';
import { PANEL } from '../../shared/place/panel';
import { Fact, ROWS } from '../../shared/place/rows';
import { Time } from '../../shared/time';
import {
  ActsAsYou,
  isExpired,
  SCOPE_VERBS,
  SCOPE_WORDS,
  tokenCompanies,
  tokenEnd,
} from './acts-as-you';
import { CreateTokenPanel } from './create-token-panel';

/**
 * The reader's access tokens: each opens with what it may do, where, until when and when it was
 * used last; it is renewed for another 90 days from now (the security review of 2026-10-27, D9) or
 * revoked there. An expired one is not renewed (`409 TOKEN_EXPIRED`): it says to make a new one. The
 * page it stands on has the button for a new one (`create`), which is shown once.
 */
@Component({
  selector: 'app-personal-tokens',
  imports: [
    ConfirmDialog,
    CreateTokenPanel,
    ErrorAlert,
    ErrorState,
    Fact,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    PANEL,
    ROWS,
    Time,
  ],
  providers: [provideIcons({ lucideKeyRound })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (tokens.error()) {
      <app-error-state
        class="block max-md:p-4"
        heading="Couldn’t load your tokens"
        [error]="tokens.error()"
        (retry)="tokens.reload()"
      />
    } @else if (tokens.hasValue()) {
      <app-sheet>
        <ul class="divide-y" aria-label="Your tokens">
          @for (token of items(); track token.id) {
            @let end = endOf(token);
            <li>
              <button
                app-setting
                type="button"
                aria-haspopup="dialog"
                [name]="token.name"
                [opens]="false"
                [attr.data-testid]="'token-' + token.id"
                (click)="show(token)"
              >
                <app-tile settingLead icon="lucideKeyRound" />
                <span settingValue data-testid="token-meta">
                  @if (end.tone) {
                    <app-state [tone]="end.tone">{{ end.text }}</app-state>
                  } @else {
                    {{ end.text }}
                  }
                  · {{ verbs[token.scope] }} ·
                  @if (token.lastUsedAt; as at) {
                    used <app-time [value]="at" />
                  } @else {
                    never used
                  }
                </span>
              </button>
            </li>
          } @empty {
            <li class="text-muted-foreground px-4 py-3 text-sm text-pretty" data-testid="no-tokens">
              None yet. Create one for a script, or for an AI client on a company’s MCP endpoint.
            </li>
          }
        </ul>
      </app-sheet>
    } @else {
      <app-list-skeleton [rows]="2" />
    }

    <app-create-token-panel [(open)]="creating" (tokenCreated)="onCreated($event)" />

    <app-panel
      testId="token-panel"
      [heading]="shown()?.name ?? ''"
      [open]="showing()"
      (closed)="showing.set(false)"
    >
      @if (shown(); as token) {
        <dl>
          <div app-fact name="May">{{ words[token.scope] }}</div>
          <div app-fact name="In">
            <span data-testid="token-companies">{{ companiesOf(token) }}</span>
          </div>
          <div app-fact name="Ends">
            @if (token.expiresAt; as at) {
              <app-time mode="day" [value]="at" />, <app-time [value]="at" />
            } @else {
              Never
            }
          </div>
          <div app-fact name="Last used">
            @if (token.lastUsedAt; as at) {
              <app-time [value]="at" />
            } @else {
              Never
            }
          </div>
          <div app-fact name="Created"><app-time mode="day" [value]="token.createdAt" /></div>
        </dl>
        <p
          class="text-muted-foreground pt-3 text-[0.8125rem] leading-[1.1875rem] text-pretty"
          data-testid="token-note"
        >
          @if (expired()) {
            An expired token is not renewed: create a new one, and revoke this one.
          } @else if (token.expiresAt) {
            Renewing gives it 90 days from now. The token stays the same.
          }
        </p>
        <app-error-alert class="mt-3 block" testId="renew-error" [message]="renewError()" />
      }
      <div panelFoot class="contents">
        <button
          hlmBtn
          variant="ghost"
          type="button"
          class="text-destructive md:me-auto"
          data-testid="revoke-token"
          (click)="revoking.ask(shown()!)"
        >
          Revoke
        </button>
        @if (renews()) {
          <button
            hlmBtn
            type="button"
            class="max-md:flex-1"
            data-testid="renew-token"
            [disabled]="renewing()"
            (click)="renew()"
          >
            @if (renewing()) {
              <hlm-spinner aria-hidden="true" />
            }
            Renew
          </button>
        }
      </div>
    </app-panel>

    <app-confirm-dialog
      heading="Revoke {{ revoking.subject()?.name }}?"
      confirmLabel="Revoke"
      confirmTestId="confirm-revoke-token"
      [open]="revoking.open()"
      [busy]="revoking.busy()"
      [error]="revoking.error()"
      (confirm)="confirmRevoke()"
      (closed)="revoking.close()"
    >
      Scripts and clients that use it stop working at once. You can’t undo this.
    </app-confirm-dialog>
  `,
})
export class PersonalTokens {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);

  protected readonly tokens = inject(ActsAsYou).tokens;
  protected readonly items = computed<readonly PersonalAccessToken[]>(() =>
    this.tokens.hasValue() ? this.tokens.value() : [],
  );
  protected readonly verbs = SCOPE_VERBS;
  protected readonly words = SCOPE_WORDS;

  protected endOf(token: PersonalAccessToken) {
    return tokenEnd(token);
  }

  protected companiesOf(token: PersonalAccessToken): string {
    return tokenCompanies(token, this.session.memberships());
  }

  // --- A new one ------------------------------------------------------------------------------

  protected readonly creating = signal(false);

  create(): void {
    this.creating.set(true);
  }

  protected onCreated(token: PersonalAccessToken): void {
    this.tokens.update((list) => [token, ...(list ?? []).filter((t) => t.id !== token.id)]);
  }

  // --- One of them ----------------------------------------------------------------------------

  protected readonly showing = signal(false);
  /** Kept once the panel closes, for its words while it fades. */
  protected readonly shown = signal<PersonalAccessToken | null>(null);
  protected readonly expired = computed(() => {
    const token = this.shown();
    return !!token && isExpired(token);
  });
  protected readonly renews = computed(() => !!this.shown()?.expiresAt && !this.expired());
  protected readonly renewing = signal(false);
  protected readonly renewError = linkedSignal<boolean, string | null>({
    source: this.showing,
    computation: () => null,
  });

  protected show(token: PersonalAccessToken): void {
    this.shown.set(token);
    this.showing.set(true);
  }

  /** Another 90 days from now (`renewOwnToken`); an expired one is refused (`TOKEN_EXPIRED`). */
  protected async renew(): Promise<void> {
    const token = this.shown();
    if (!token || this.renewing()) return;
    this.renewing.set(true);
    this.renewError.set(null);
    try {
      const renewed = await this.api.invoke(renewOwnToken, { tokenId: token.id });
      this.tokens.update((list) => (list ?? []).map((t) => (t.id === renewed.id ? renewed : t)));
      this.showing.set(false);
      this.notify.success(`${token.name} renewed`, 'It works for another 90 days.');
    } catch (error) {
      this.renewError.set(
        problemMessage(error, {
          'status:404': 'This token no longer exists. Reload the page.',
        }),
      );
    } finally {
      this.renewing.set(false);
    }
  }

  protected readonly revoking = new Confirmation<PersonalAccessToken>();

  protected async confirmRevoke(): Promise<void> {
    const token = await this.revoking.run(
      (token) => this.api.invoke(revokeOwnToken, { tokenId: token.id }),
      { 'status:404': 'This token no longer exists. Reload the page.' },
    );
    if (!token) return;
    this.tokens.update((list) => (list ?? []).filter((t) => t.id !== token.id));
    this.showing.set(false);
    this.notify.success(`${token.name} revoked`, 'It no longer works.');
  }
}
