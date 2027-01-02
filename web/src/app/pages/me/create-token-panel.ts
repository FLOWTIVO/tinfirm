import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { form, FormField, maxLength, required, submit, validate } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../api/generated/api';
import { createOwnToken } from '../../api/generated/functions';
import type { PersonalAccessToken, TokenOwnerNotice, TokenScope } from '../../api/generated/models';
import { hasProblemCode, mapSubmissionError } from '../../api/problem';
import { Session } from '../../core/session';
import { ErrorAlert } from '../../shared/error-alert';
import { shownError } from '../../shared/forms';
import { ownerNames } from '../../shared/owner-notice';
import { Tick } from '../../shared/place/choice';
import { CopyField, Field } from '../../shared/place/field';
import { Notice } from '../../shared/place/notice';
import { PANEL } from '../../shared/place/panel';
import { Segmented, type SegmentedOption } from '../../shared/segmented';
import { Time } from '../../shared/time';

/** The three scopes, lowest first, and what each allows in one line. */
export const TOKEN_SCOPES: readonly (SegmentedOption & { readonly allows: string })[] = [
  {
    value: 'READ',
    label: 'Read',
    allows: 'Read your conversations, decisions and inbox, and the agents you may use.',
  },
  {
    value: 'WRITE',
    label: 'Write',
    allows:
      'Also start, continue and end conversations, and draft agents and triggers that you apply here. It never decides.',
  },
  {
    value: 'DECIDE',
    label: 'Decide',
    allows: 'Also answer, approve or deny what waits for you. Only for a person at the keyboard.',
  },
];

/**
 * Expiry choices in days: a token expires 90 days after its creation at most, unless it is renewed
 * (the security review of 2026-10-27, D9).
 */
export const EXPIRY_CHOICES: readonly SegmentedOption[] = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
];

/** The server's default and longest expiry. */
export const MAX_EXPIRY_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The `expiresAt` for that many days ahead, or null for `0` (no expiry: SCIM's tokens). */
export function expiresAtFor(days: number, now: Date = new Date()): string | null {
  return days > 0 ? new Date(now.getTime() + days * DAY_MS).toISOString() : null;
}

/**
 * A personal access token's `expiresAt` for a choice: null for the longest, which the server sets
 * from its own clock (a time computed here could land a little past its 90 days), else that many
 * days ahead.
 */
export function tokenExpiresAt(days: number, now: Date = new Date()): string | null {
  return days >= MAX_EXPIRY_DAYS ? null : expiresAtFor(days, now);
}

/** When a token made now with that choice expires, for the panel to say. */
export function expiryDate(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() + days * DAY_MS).toISOString();
}

const EMPTY = {
  name: '',
  scope: 'READ' as TokenScope,
  expiryDays: MAX_EXPIRY_DAYS,
  currentPassword: '',
};

/**
 * Makes an access token and shows it exactly once. The token lives only in this panel's memory and
 * is dropped when the panel closes. It asks a local user for the current password
 * (`currentPassword`), offers the companies the token reaches (`companyIds`: all of the user's by
 * default, those joined later included; the one company of a user who has one, and no later one)
 * and says when it ends (90 days by default, at most 90, renewed from the list). A user of
 * an identity provider whose sign-in is older than the server allows (`403
 * RECENT_SIGN_IN_REQUIRED`) is asked to sign in again, and comes back to their profile.
 */
@Component({
  selector: 'app-create-token-panel',
  imports: [
    CopyField,
    ErrorAlert,
    Field,
    FormField,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    Notice,
    PANEL,
    Segmented,
    Tick,
    Time,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="new-token-panel"
      [heading]="result()?.token?.name ?? 'New token'"
      [open]="open()"
      (closed)="close()"
    >
      @if (result(); as c) {
        <div class="flex flex-col gap-4">
          <app-notice tone="warn" data-testid="token-once"
            >Copy it now. It is not shown again.</app-notice
          >
          <app-copy-field
            wrap
            label="Token"
            hint="A client sends it as “Authorization: Bearer” to a company’s MCP endpoint. It acts as you: keep it out of any file you commit."
            testId="new-token"
            [value]="c.secret"
          />
          <div
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
            data-testid="owner-notice"
          >
            <p>{{ personal }}</p>
            @if (c.ownerNotice.companies.length) {
              <ul class="pt-1.5" data-testid="owner-notice-companies">
                @for (company of c.ownerNotice.companies; track company.companyId) {
                  <li>
                    <span class="text-foreground font-semibold">{{ company.companyName }}</span>{{
                      company.owners.length ? ': ' + ownerNames(company.owners) : ''
                    }}
                  </li>
                }
              </ul>
            }
          </div>
        </div>
      } @else {
        <form
          id="create-token-form"
          class="flex flex-col gap-4"
          novalidate
          (submit)="onSubmit($event)"
        >
          <app-error-alert [message]="formError()" />
          <app-field for="token-name" label="Name" [error]="shownError(tokenForm.name)">
            <input
              hlmInput
              id="token-name"
              autocomplete="off"
              placeholder="Laptop scripts"
              [formField]="tokenForm.name"
            />
          </app-field>
          <app-field group for="token-scope" label="It may" [hint]="allows()">
            <app-segmented
              inputId="token-scope"
              labelledBy="token-scope-label"
              data-testid="scope-picker"
              [options]="scopes"
              [value]="model().scope"
              (valueChange)="setScope($event)"
            />
          </app-field>
          @if (memberships().length > 1) {
            <div class="flex flex-col gap-1" data-testid="company-picker">
              <app-field
                for="token-companies"
                label="In"
                [hint]="
                  allCompanies()
                    ? 'And in any company you join later.'
                    : 'Leaving one of them revokes the token.'
                "
                [error]="companiesError() ? 'Choose at least one company.' : null"
              >
                <hlm-native-select
                  selectId="token-companies"
                  [value]="allCompanies() ? 'all' : 'some'"
                  (valueChange)="allCompanies.set($event !== 'some')"
                >
                  <option value="all">Every company of mine</option>
                  <option value="some">Only some</option>
                </hlm-native-select>
              </app-field>
              @if (!allCompanies()) {
                @for (m of memberships(); track m.companyId) {
                  <label app-tick [name]="m.companyName">
                    <input
                      type="checkbox"
                      [attr.data-company]="m.companyId"
                      [checked]="chosen().includes(m.companyId)"
                      (change)="toggleCompany(m.companyId, $any($event.target).checked)"
                    />
                  </label>
                }
              }
            </div>
          }
          <app-field group for="token-expiry" label="Ends after">
            <app-segmented
              inputId="token-expiry"
              labelledBy="token-expiry-label"
              [options]="expiryChoices"
              [value]="'' + model().expiryDays"
              (valueChange)="setExpiry($event)"
            />
            <ng-container fieldHint>
              <span data-testid="token-expiry-date"
                >On <app-time mode="day" [value]="expiresOn()" />, unless you renew it before.</span
              >
            </ng-container>
          </app-field>
          @if (isLocal()) {
            <app-field
              for="token-current-password"
              label="Your password"
              [error]="shownError(tokenForm.currentPassword)"
            >
              <input
                hlmInput
                id="token-current-password"
                type="password"
                autocomplete="current-password"
                [formField]="tokenForm.currentPassword"
              />
            </app-field>
          } @else if (signInAgain()) {
            <app-notice tone="human" heading="Sign in again first" data-testid="sign-in-again">
              A token acts as you, so making one needs a sign-in of the last 10 minutes. You come
              back to your profile.
              <button
                noticeAction
                hlmBtn
                variant="outline"
                size="sm"
                type="button"
                class="max-md:h-10"
                data-testid="sign-in-again-button"
                (click)="reSignIn()"
              >
                Sign in again
              </button>
            </app-notice>
          }
          <p
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
            data-testid="owner-notice-before"
          >
            {{ personal }}
            @if (memberships().length === 1) {
              The token works in {{ memberships()[0].companyName }} only, and leaving it revokes the
              token.
            }
          </p>
        </form>
      }
      <div panelFoot class="contents">
        @if (result()) {
          <button
            hlmBtn
            type="button"
            class="max-md:flex-1"
            data-testid="token-copied"
            (click)="close()"
          >
            I have copied it
          </button>
        } @else {
          <button hlmBtn variant="ghost" type="button" class="max-md:hidden" (click)="close()">
            Cancel
          </button>
          <button
            hlmBtn
            type="submit"
            form="create-token-form"
            class="max-md:flex-1"
            data-testid="create-token"
            [disabled]="tokenForm().submitting()"
          >
            @if (tokenForm().submitting()) {
              <hlm-spinner aria-hidden="true" />
            }
            Create
          </button>
        }
      </div>
    </app-panel>
  `,
})
export class CreateTokenPanel {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  readonly open = model(false);
  readonly tokenCreated = output<PersonalAccessToken>();

  protected readonly shownError = shownError;
  protected readonly ownerNames = ownerNames;
  protected readonly personal =
    'Conversations it starts are personal: agents act with your accounts and your budget. The company’s owners can read them, and you see each time they do.';
  protected readonly scopes = TOKEN_SCOPES;
  protected readonly expiryChoices = EXPIRY_CHOICES;

  protected readonly model = signal({ ...EMPTY });
  protected readonly tokenForm = form(this.model, (path) => {
    required(path.name, { message: 'Enter a name.' });
    maxLength(path.name, 100, { message: 'At most 100 characters.' });
    validate(path.name, ({ value }) =>
      value() && !value().trim() ? { kind: 'blank', message: 'Enter a name.' } : undefined,
    );
    maxLength(path.currentPassword, 1024);
    validate(path.currentPassword, ({ value }) =>
      this.isLocal() && !value()
        ? { kind: 'required', message: 'Enter your current password.' }
        : undefined,
    );
  });
  protected readonly formError = signal<string | null>(null);
  /** What the scope picked allows. */
  protected readonly allows = computed(
    () => TOKEN_SCOPES.find((scope) => scope.value === this.model().scope)?.allows ?? '',
  );

  /** A local user gives their password; an identity provider's user a recent sign-in. */
  protected readonly isLocal = computed(() => this.session.user()?.authSource === 'LOCAL');
  protected readonly memberships = this.session.memberships;
  /** Every company of the user (`companyIds` absent), or only those chosen. */
  protected readonly allCompanies = signal(true);
  protected readonly chosen = signal<readonly string[]>([]);
  protected readonly companiesError = signal(false);
  /** `403 RECENT_SIGN_IN_REQUIRED`: the sign-in is too old to create a token. */
  protected readonly signInAgain = signal(false);
  /** When a token made now expires, by the choice. */
  protected readonly expiresOn = computed(() => expiryDate(this.model().expiryDays));

  /** Set after a successful create; cleared when the panel closes. */
  protected readonly result = signal<{
    token: PersonalAccessToken;
    secret: string;
    ownerNotice: TokenOwnerNotice;
  } | null>(null);

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => {
          this.result.set(null);
          this.model.set({ ...EMPTY });
          this.tokenForm().reset();
          this.formError.set(null);
          this.allCompanies.set(true);
          this.chosen.set(this.memberships().map((m) => m.companyId));
          this.companiesError.set(false);
          this.signInAgain.set(false);
        });
      }
    });
  }

  protected setScope(scope: string): void {
    this.model.update((m) => ({ ...m, scope: scope as TokenScope }));
  }

  protected setExpiry(days: string): void {
    this.model.update((m) => ({ ...m, expiryDays: Number(days) }));
  }

  protected toggleCompany(companyId: string, on: boolean): void {
    this.chosen.update((ids) =>
      on
        ? [...ids.filter((id) => id !== companyId), companyId]
        : ids.filter((id) => id !== companyId),
    );
    this.companiesError.set(false);
  }

  /**
   * Signs out and opens the sign-in page with `returnUrl=/me`: a local sign-in navigates back, and
   * a sign-in with an identity provider names `/me` to the server, which returns there (Q44).
   */
  protected async reSignIn(): Promise<void> {
    await this.session.logout();
    this.open.set(false);
    await this.router.navigateByUrl('/login?returnUrl=%2Fme');
  }

  protected close(): void {
    this.open.set(false);
    // Forget the token: it is never shown again.
    this.result.set(null);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    this.formError.set(null);
    const own = this.memberships().map((m) => m.companyId);
    // A token reaches a company joined later only where its owner picked every company.
    const companyIds =
      own.length === 1
        ? own
        : this.allCompanies()
          ? null
          : own.filter((id) => this.chosen().includes(id));
    if (companyIds && !companyIds.length) {
      this.companiesError.set(true);
      return;
    }
    void submit(this.tokenForm, async () => {
      const { name, scope, expiryDays, currentPassword } = this.model();
      try {
        const result = await this.api.invoke(createOwnToken, {
          body: {
            name: name.trim(),
            scope,
            expiresAt: tokenExpiresAt(expiryDays),
            ...(companyIds ? { companyIds } : {}),
            ...(this.isLocal() ? { currentPassword } : {}),
          },
        });
        this.result.set({
          token: result.personalAccessToken,
          secret: result.token,
          ownerNotice: result.ownerNotice,
        });
        this.tokenCreated.emit(result.personalAccessToken);
        return undefined;
      } catch (error) {
        if (hasProblemCode(error, 'RECENT_SIGN_IN_REQUIRED')) {
          this.signInAgain.set(true);
          return undefined;
        }
        const failure = mapSubmissionError(this.tokenForm, error, {
          codeFields: { WRONG_PASSWORD: 'currentPassword' },
        });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
