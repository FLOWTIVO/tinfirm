import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideSquareTerminal } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { firstValueFrom, map } from 'rxjs';
import { Api } from '../../api/generated/api';
import { getOAuthConsent } from '../../api/generated/functions';
import type { OAuthConsentRequest, OAuthScope, OAuthScopeName } from '../../api/generated/models';
import { problemMessage } from '../../api/problem';
import { ownerNames } from '../../shared/owner-notice';
import { Notice } from '../../shared/place/notice';
import { Tile } from '../../shared/place/tile';
import { BrowserNavigation } from '../../core/browser-navigation';
import { skipAuthRedirect } from '../../core/http-context';
import { EntryPage } from '../entry-page';

/** The scopes in order: each includes the ones before it (ADR-0045). */
export const SCOPE_ORDER: readonly OAuthScopeName[] = [
  'tinfirm:read',
  'tinfirm:write',
  'tinfirm:decide',
];

const LEVEL_LABELS: Record<OAuthScopeName, string> = {
  'tinfirm:read': 'Read',
  'tinfirm:write': 'Read and write',
  'tinfirm:decide': 'Read, write and decide',
};

/**
 * The level the page selects at first: the highest requested scope, below `decide`. A client that
 * asks for deciding gets write preselected, and a request that names no level gets read. Deciding is
 * never preselected: the person picks it on purpose (CONVENTIONS §14.11, separation of duties).
 */
export function defaultLevel(requested: readonly OAuthScopeName[]): OAuthScopeName {
  const highest = Math.max(0, ...requested.map((scope) => SCOPE_ORDER.indexOf(scope)));
  return SCOPE_ORDER[Math.min(highest, SCOPE_ORDER.indexOf('tinfirm:write'))];
}

/** The scopes up to and including the chosen level, lowest first, as the consent posts them. */
export function scopesUpTo(level: OAuthScopeName): OAuthScopeName[] {
  return SCOPE_ORDER.slice(0, SCOPE_ORDER.indexOf(level) + 1);
}

/** The answer of `POST /oauth2/authorize` to the page's request: where the browser goes next. */
interface AuthorizationAnswer {
  redirectUri: string;
}

/**
 * The consent page of Tinfirm's OAuth authorization server (ADR-0045), `/authorize?client_id=&
 * scope=&state=`, where the server sends the browser after the login. It names the client and the
 * domain of its metadata document, the company, the Owner's notice (who can read the conversations
 * the client starts; security review, row 18), and what each level lets the client do. All three
 * levels are offered whatever the client asked for, with the requested one preselected (never
 * deciding); the person allows a level or denies. The answer is posted to `/oauth2/authorize` with the CSRF header; the
 * server answers with the client's redirect URI, and the page navigates there (a form would be
 * stopped by the CSP's `form-action 'self'` when it redirects to the client's loopback address).
 */
@Component({
  selector: 'app-authorize',
  imports: [EntryPage, HlmButton, HlmSkeleton, HlmSpinner, Notice, Tile],
  providers: [provideIcons({ lucideSquareTerminal })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-entry-page testId="consent-title" label="Authorize an app" [heading]="title()">
      @if (consent.isLoading()) {
        <div class="flex flex-col gap-4" aria-busy="true">
          <span class="sr-only" role="status">Loading the request…</span>
          <div class="flex items-center gap-3">
            <hlm-skeleton class="size-11 rounded-[10px]" />
            <div class="flex flex-1 flex-col gap-2">
              <hlm-skeleton class="h-4 w-1/2" />
              <hlm-skeleton class="h-3 w-2/3" />
            </div>
          </div>
          <hlm-skeleton class="h-16 w-full" />
          <hlm-skeleton class="h-16 w-full" />
          <hlm-skeleton class="h-[46px] w-full rounded-full" />
        </div>
      } @else if (consent.error()) {
        <p
          class="text-[0.9375rem] leading-[1.375rem] text-pretty"
          role="alert"
          data-testid="consent-error"
        >
          It expired, was already answered, or belongs to another account. Start again from your
          app.
        </p>
      } @else if (consent.hasValue()) {
        @let request = consent.value();
        <div class="flex min-w-0 items-center gap-3" data-testid="consent-client">
          <app-tile icon="lucideSquareTerminal" class="size-11!" />
          <div class="flex min-w-0 flex-col [overflow-wrap:anywhere]">
            <strong class="text-base leading-[1.375rem] font-semibold">{{
              request.client.name
            }}</strong>
            <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">
              @if (request.client.domain; as domain) {
                From
                <span class="text-foreground font-semibold" data-testid="consent-domain">{{
                  domain
                }}</span>,
              } @else {
                Built into Tinfirm,
              }
              for
              <span class="text-foreground font-semibold" data-testid="consent-company">{{
                request.companyName
              }}</span>
            </span>
          </div>
        </div>
        <p class="text-sm leading-5 text-pretty">
          It acts as you and can never do more than you can in Tinfirm. Allow only an app you
          started yourself.
        </p>

        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-[0.8125rem] font-semibold">What may it do?</legend>
          @for (scope of request.offered; track scope.scope) {
            <label
              class="border-input has-[:checked]:border-primary has-[:focus-visible]:ring-ring/50 flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-[11px] has-[:focus-visible]:ring-3"
              [attr.data-testid]="'level-' + scope.scope"
            >
              <input
                type="radio"
                name="level"
                class="accent-primary mt-px size-[18px] shrink-0 outline-none"
                [value]="scope.scope"
                [checked]="level() === scope.scope"
                (change)="level.set(scope.scope)"
              />
              <span class="flex min-w-0 flex-col gap-0.5">
                <span class="text-[0.9375rem] leading-5 font-semibold">{{
                  levelLabel(scope)
                }}</span>
                <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{
                  scope.description
                }}</span>
              </span>
            </label>
          }
        </fieldset>

        @if (level() === 'tinfirm:decide') {
          <app-notice tone="warn" data-testid="decide-note">
            It may then answer questions and approve requests as you. Keep your app asking you
            before each of these calls; never allow them without asking.
          </app-notice>
        }

        <p
          class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
          data-testid="owner-notice"
        >
          Conversations you start through {{ request.client.name }} are personal: agents act with
          your own accounts and budget. The Owners of
          {{ request.ownerNotice.companyName }}
          @if (request.ownerNotice.owners.length) {
            ({{ ownerNames(request.ownerNotice.owners) }})
          }
          can read them in full; each read is recorded and shown to you.
        </p>

        @if (submitError(); as message) {
          <app-notice tone="fail" role="alert" data-testid="submit-error">{{ message }}</app-notice>
        }

        <div class="flex gap-2.5">
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="flex-1"
            [disabled]="busy() !== null"
            (click)="answer(false)"
          >
            @if (busy() === 'deny') {
              <hlm-spinner aria-hidden="true" />
            }
            Deny
          </button>
          <button
            hlmBtn
            type="button"
            class="flex-1"
            [disabled]="busy() !== null || level() === null"
            (click)="answer(true)"
          >
            @if (busy() === 'allow') {
              <hlm-spinner aria-hidden="true" />
            }
            Allow
          </button>
        </div>
      }
      <p
        entryUnder
        class="text-muted-foreground pt-3.5 text-center text-[0.8125rem] leading-[1.1875rem]"
      >
        You can take it back under You, Profile.
      </p>
    </app-entry-page>
  `,
})
export class Authorize {
  private readonly api = inject(Api);
  private readonly http = inject(HttpClient);
  private readonly navigation = inject(BrowserNavigation);

  /** The query of the authorization server's redirect to this page (`client_id`, `scope`, `state`). */
  private readonly query = toSignal(
    inject(ActivatedRoute).queryParamMap.pipe(
      map((params) => ({
        clientId: params.get('client_id') ?? undefined,
        scope: params.get('scope') ?? undefined,
        state: params.get('state') ?? undefined,
      })),
    ),
    { initialValue: { clientId: undefined, scope: undefined, state: undefined } },
  );
  private readonly clientId = computed(() => this.query().clientId);
  private readonly state = computed(() => this.query().state);

  protected readonly consent = resource({
    params: () => this.query(),
    loader: ({ params }): Promise<OAuthConsentRequest> => {
      const { clientId, state, scope } = params;
      if (!clientId || !state) return Promise.reject(new Error('The request is incomplete'));
      return this.api.invoke(getOAuthConsent, { clientId, state, scope });
    },
  });

  /** The level chosen: at first the one the client asked for (never deciding), none while loading. */
  protected readonly level = linkedSignal<OAuthScopeName | null>(() =>
    this.consent.hasValue() ? defaultLevel(this.consent.value().requested) : null,
  );

  protected readonly title = computed(() =>
    this.consent.hasValue()
      ? `Allow ${this.consent.value().client.name} to use Tinfirm as you?`
      : this.consent.error()
        ? 'This request is no longer valid'
        : 'Connect an app to Tinfirm',
  );

  protected readonly busy = signal<'allow' | 'deny' | null>(null);
  protected readonly submitError = signal<string | null>(null);

  protected readonly ownerNames = ownerNames;

  protected levelLabel(scope: OAuthScope): string {
    return LEVEL_LABELS[scope.scope];
  }

  protected async answer(allow: boolean): Promise<void> {
    const clientId = this.clientId();
    const state = this.state();
    const level = this.level();
    if (!clientId || !state || this.busy() || (allow && !level)) return;
    this.busy.set(allow ? 'allow' : 'deny');
    this.submitError.set(null);
    let body = new HttpParams().set('client_id', clientId).set('state', state);
    if (allow && level) {
      for (const scope of scopesUpTo(level)) body = body.append('scope', scope);
    }
    try {
      const answer = await firstValueFrom(
        this.http.post<AuthorizationAnswer>('/oauth2/authorize', body.toString(), {
          headers: new HttpHeaders({
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          }),
          context: skipAuthRedirect(),
        }),
      );
      this.navigation.assign(answer.redirectUri);
    } catch (error) {
      this.busy.set(null);
      this.submitError.set(
        problemMessage(error, {
          'status:403': 'The page expired. Reload it and answer again.',
          'status:400': 'This request is no longer valid. Start again from your app.',
        }),
      );
    }
  }
}
