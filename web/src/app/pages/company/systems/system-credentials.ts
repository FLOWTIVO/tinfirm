import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBot, lucideKeyRound, lucideUsers, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { listSystemCredentials } from '../../../api/generated/functions';
import type {
  ExternalSystem,
  MemberAccountCount,
  SystemCredential,
} from '../../../api/generated/models';
import { Notify } from '../../../core/notify';
import { sameParams } from '../../../core/paged-resource';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { ROWS } from '../../../shared/place/rows';
import { signInReturn } from '../../../shared/sign-in-result';
import { CredentialDialog } from './credential-dialog';
import {
  CREDENTIAL_MESSAGES,
  CREDENTIAL_TONE,
  credentialState,
  lentLine,
  memberAccountsLine,
  takesSignIn,
  takesToken,
} from './credential-labels';
import { CredentialPanel } from './credential-panel';
import { systemKind } from './system-kinds';

/**
 * A company system's accounts, on its page (ADR-0072, decision 11): the company's tokens and
 * sign-ins on the system, each named, with its state and whom it is lent to. What the reader must
 * act on stands first and opens what it asks for; any other opens with the rest (`CredentialPanel`).
 * OWNER and ADMIN add one (a token, or a sign-in with the system's app that comes back here). A
 * chat's bot is among them, marked, and managed under Setup only. At the end: how many members act
 * with an account of their own. It tells the page the accounts each time they are read
 * (`credentials`), for the tools' and the test's choice of one and for what a removal of the system
 * says.
 */
@Component({
  selector: 'app-system-credentials',
  imports: [
    CredentialDialog,
    CredentialPanel,
    ErrorState,
    HlmButton,
    ListSkeleton,
    NgIcon,
    Notice,
    RouterLink,
    ...ROWS,
  ],
  // gitleaks:allow (icon names)
  providers: [provideIcons({ lucideBot, lucideKeyRound, lucideUsers, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0', 'data-testid': 'system-credentials' },
  template: `
    @let s = system();
    @if (signIn.result(); as result) {
      <app-notice
        class="m-4 @2xl:mx-4.5"
        role="status"
        data-testid="credential-sign-in-result"
        [tone]="result.connected ? 'good' : 'fail'"
      >
        {{
          result.connected
            ? 'The account is connected. Lend it to a group or a service account.'
            : result.message
        }}
        <button
          noticeAction
          hlmBtn
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label="Dismiss"
          (click)="signIn.dismiss()"
        >
          <ng-icon name="lucideX" aria-hidden="true" />
        </button>
      </app-notice>
    }

    @if (credentialsRes.error() && !credentialsRes.hasValue()) {
      <div class="p-4">
        <app-error-state
          heading="Couldn't load the accounts"
          [error]="credentialsRes.error()"
          [messages]="messages"
          (retry)="credentialsRes.reload()"
        />
      </div>
    } @else if (!credentialsRes.hasValue()) {
      <app-list-skeleton label="Loading the accounts" />
    } @else {
      @for (group of groups(); track group.heading) {
        <app-row-group
          [heading]="group.heading"
          [tone]="group.tone"
          [attr.data-testid]="group.testId"
        >
          @for (c of group.items; track c.id) {
            @let state = stateOf(c);
            <li
              data-testid="credential"
              [attr.data-credential]="c.id"
              [attr.data-enabled]="c.enabled"
              [attr.data-status]="c.status"
            >
              <button
                app-row
                stacked
                type="button"
                [attr.id]="'credential-' + c.id"
                [heading]="c.name"
                [off]="!c.enabled"
                (click)="panel().show(c)"
              >
                <app-tile
                  rowLead
                  [icon]="c.bot ? 'lucideBot' : 'lucideKeyRound'"
                  [off]="!c.enabled"
                  [tone]="state.tone === 'human' ? 'human' : undefined"
                />
                <ng-container rowNote>
                  <app-state data-testid="credential-state" [tone]="tones[state.tone]">{{
                    state.label
                  }}</app-state>
                  <span data-testid="credential-lent">{{ lent(c) }}</span>
                </ng-container>
              </button>
            </li>
          }
        </app-row-group>
      } @empty {
        <p
          class="text-muted-foreground mx-auto max-w-[52ch] px-6 py-10 text-center text-sm text-pretty"
          data-testid="credentials-empty"
        >
          @if (!s.accountsRequired) {
            {{ s.name }} needs no account: runs call it without one. Add one only if it asks for it.
          } @else if (canAdd()) {
            The company has no account on {{ s.name }} yet. Add one, then lend it to the groups and
            service accounts that act there. Agents never see its token.
          } @else {
            The company has no account on {{ s.name }} yet.
          }
        </p>
      }
      @if (members() && memberAccounts(); as count) {
        @let line = membersLine(count);
        <app-row-group heading="Of its members" data-testid="credentials-members">
          <li>
            @if (count.ok + count.notOk > 0) {
              <a
                app-setting
                icon="lucideUsers"
                wrap
                data-testid="credentials-member-count"
                [name]="line.name"
                [routerLink]="['/c', companyId(), 'members']"
                [value]="line.value"
              ></a>
            } @else {
              <div
                app-setting
                icon="lucideUsers"
                wrap
                data-testid="credentials-member-count"
                [name]="line.name"
                [opens]="false"
                [value]="line.value"
              ></div>
            }
          </li>
        </app-row-group>
      }
    }

    <app-credential-dialog
      [(open)]="addOpen"
      [companyId]="companyId()"
      [system]="s"
      (saved)="onAdded($event)"
    />
    <app-credential-panel
      [companyId]="companyId()"
      [credentials]="items()"
      [system]="s"
      (changed)="credentialsRes.reload()"
    />
  `,
})
export class SystemCredentials {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** The accounts, each time they are read. */
  readonly credentials = output<readonly SystemCredential[]>();

  protected readonly tones = CREDENTIAL_TONE;
  protected readonly messages = CREDENTIAL_MESSAGES;
  protected readonly stateOf = credentialState;
  protected readonly lent = lentLine;
  protected readonly membersLine = (count: MemberAccountCount) => memberAccountsLine(count);
  protected readonly panel = viewChild.required(CredentialPanel);
  /**
   * What a sign-in for an account, started here, came back with: the page is loaded afresh, so the
   * accounts it reads already hold the one connected.
   */
  readonly signIn = signInReturn();

  private readonly key = computed(
    () => ({ companyId: this.companyId(), systemId: this.system().id }),
    { equal: sameParams },
  );
  protected readonly credentialsRes = resource({
    params: () => this.key(),
    loader: ({ params }) => this.api.invoke(listSystemCredentials, params),
  });
  protected readonly items = computed<readonly SystemCredential[]>(() =>
    this.credentialsRes.hasValue() ? this.credentialsRes.value().items : [],
  );
  /** How many members hold their own account here (ADR-0072, decision 11), once read. */
  protected readonly memberAccounts = computed<MemberAccountCount | null>(() =>
    this.credentialsRes.hasValue() ? this.credentialsRes.value().memberAccounts : null,
  );
  /** What waits on the reader, then the rest. */
  protected readonly groups = computed(() => {
    const waits = (c: SystemCredential) => c.enabled && c.status !== 'OK';
    return [
      {
        heading: 'Needs you',
        tone: 'human' as const,
        testId: 'credentials-need-you',
        items: this.items().filter(waits),
      },
      {
        heading: 'Of the company',
        tone: 'muted' as const,
        testId: 'credentials-company',
        items: this.items().filter((c) => !waits(c)),
      },
    ].filter((group) => group.items.length);
  });

  /** One is added by a token or a sign-in, where the system takes either. */
  protected readonly canAdd = computed(
    () => takesToken(this.system()) || takesSignIn(this.system()),
  );
  /** Members' own accounts: on a kind members connect one on, not a chat. */
  protected readonly members = computed(() => systemKind(this.system().kind).accounts);
  protected readonly addOpen = signal(false);

  constructor() {
    effect(() => {
      if (!this.credentialsRes.hasValue()) return;
      const items = this.items();
      untracked(() => this.credentials.emit(items));
    });
    // The inbox, a departure and a service account link to one account (`#credential-…`).
    const fragment = toSignal(inject(ActivatedRoute).fragment);
    let handled: string | null = null;
    effect(() => {
      const at = fragment();
      if (!at || at === handled || !this.credentialsRes.hasValue()) return;
      const credential = this.items().find((c) => `credential-${c.id}` === at);
      if (!credential) return;
      handled = at;
      untracked(() => this.panel().show(credential));
    });
    effect(() => {
      const id = this.added();
      const credential = id ? this.items().find((c) => c.id === id) : null;
      if (!credential) return;
      untracked(() => {
        this.added.set(null);
        this.panel().show(credential, { about: true });
      });
    });
  }

  /** Opens the one just added, once it is read, to lend it. */
  private readonly added = signal<string | null>(null);

  /** Reads the accounts again: the page calls it when another tab added one. */
  reload(): void {
    this.credentialsRes.reload();
  }

  /** Opens what adds an account. */
  openAdd(): void {
    this.addOpen.set(true);
  }

  protected onAdded(saved: SystemCredential): void {
    this.credentialsRes.reload();
    this.notify.success(
      `${saved.name} is added to ${this.system().name}`,
      `${saved.login ? `As ${saved.login}. ` : ''}Lend it to a group or a service account next.`,
    );
    this.added.set(saved.id);
  }
}
