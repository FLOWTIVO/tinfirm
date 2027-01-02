import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  resource,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../../api/generated/api';
import { listServiceIdentityCredentials } from '../../../api/generated/functions';
import type { BorrowedCredential, ServiceIdentity } from '../../../api/generated/models';
import { sameParams } from '../../../core/paged-resource';
import { ErrorState } from '../../../shared/error-state';
import { ROWS } from '../../../shared/place/rows';
import { provideSystemIcons, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { formatDay } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { ACCESS_LABELS, CREDENTIAL_TONE, credentialState } from '../systems/credential-labels';
import { CredentialOpenTriggers } from '../systems/credential-open-triggers';

/**
 * What a service account acts with (ADR-0072, decision 5): at most one account on each system, by
 * the system's name, its state, whose it is and what it may do; a chat's bot among them; and those
 * of its triggers that anyone may start (D2). Read-only: each row leads to the account on its
 * system's page, where accounts are lent, changed and withdrawn.
 */
@Component({
  selector: 'app-identity-credentials',
  imports: [RouterLink, CredentialOpenTriggers, ErrorState, ...ROWS],
  providers: [provideSystemIcons()],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block min-w-0', 'data-testid': 'identity-credentials' },
  template: `
    <app-row-group heading="Acts with">
      <span groupAction class="text-xs font-normal">Lent on each system’s page</span>
      @if (borrowed.error() && !borrowed.hasValue()) {
        <li class="p-4">
          <app-error-state
            heading="Couldn't load what it acts with"
            [error]="borrowed.error()"
            (retry)="borrowed.reload()"
          />
        </li>
      } @else if (!borrowed.hasValue()) {
        <li class="text-muted-foreground px-4 py-3.5 text-sm @2xl:px-4.5" role="status">
          Loading what it acts with…
        </li>
      } @else {
        @for (item of items(); track item.credential.id) {
          @let state = stateOf(item);
          <li data-testid="borrowed-credential" [attr.data-system]="item.system.handle">
            <a
              app-row
              stacked
              [heading]="item.system.name"
              [off]="!item.credential.enabled"
              [fragment]="item.bot ? undefined : 'credential-' + item.credential.id"
              [queryParams]="item.bot ? { tab: 'setup' } : {}"
              [routerLink]="['/c', companyId(), 'systems', item.system.id]"
            >
              <app-tile
                rowLead
                [icon]="icons[item.system.kind]"
                [off]="!item.credential.enabled"
                [tone]="tones[state.tone] === 'human' ? 'human' : undefined"
              />
              <ng-container rowNote>
                <app-state data-testid="borrowed-state" [tone]="tones[state.tone]">{{
                  state.label
                }}</app-state>
                <span data-testid="borrowed-with" [title]="signedInAs(item)">{{
                  withWhat(item)
                }}</span>
              </ng-container>
              <span rowMeta data-testid="borrowed-since">{{ since(item) }}</span>
            </a>
          </li>
        } @empty {
          <li
            class="text-muted-foreground px-4 py-4 text-sm text-pretty @2xl:px-4.5"
            data-testid="borrowed-empty"
          >
            Nothing yet. Lend it an account on
            <a
              class="text-primary font-semibold underline-offset-2 hover:underline"
              [routerLink]="['/c', companyId(), 'systems']"
              >the page of each system</a
            >
            it acts in, under Accounts.
          </li>
        }
      }
    </app-row-group>
    @if (open().length > 0) {
      <app-credential-open-triggers
        class="border-t px-4 py-3 @2xl:px-4.5"
        [companyId]="companyId()"
        [showIdentity]="false"
        [triggers]="open()"
      />
    }
  `,
})
export class IdentityCredentials {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly identity = input.required<ServiceIdentity>();
  /** What it borrows, each time it is read. */
  readonly read = output<readonly BorrowedCredential[]>();

  protected readonly icons = SYSTEM_KIND_ICONS;
  protected readonly tones = CREDENTIAL_TONE;

  private readonly key = computed(
    () => ({ companyId: this.companyId(), serviceIdentityId: this.identity().id }),
    { equal: sameParams },
  );
  protected readonly borrowed = resource({
    params: () => this.key(),
    loader: ({ params }) => this.api.invoke(listServiceIdentityCredentials, params),
  });
  protected readonly items = computed<readonly BorrowedCredential[]>(() =>
    this.borrowed.hasValue() ? this.borrowed.value().items : [],
  );
  /** Those of its triggers that anyone may start, each once. */
  protected readonly open = computed(() => {
    const all = this.items().flatMap((item) => item.openTriggers ?? []);
    return [...new Map(all.map((t) => [t.id, t])).values()];
  });

  constructor() {
    effect(() => {
      if (!this.borrowed.hasValue()) return;
      const items = this.items();
      untracked(() => this.read.emit(items));
    });
  }

  protected stateOf(item: BorrowedCredential): ReturnType<typeof credentialState> {
    return credentialState(item.credential);
  }

  /** "CI bot, read and write": the account and what it is lent for. */
  protected withWhat(item: BorrowedCredential): string {
    if (item.bot) return 'Its bot, which receives and posts in the chat';
    return `${item.credential.name}, ${ACCESS_LABELS[item.access].toLowerCase()}`;
  }

  /** Who the account is on the system, in the line's tooltip. */
  protected signedInAs(item: BorrowedCredential): string {
    const { login } = item.credential;
    return login ? `${this.withWhat(item)}; signed in as ${login}` : this.withWhat(item);
  }

  /** "Since 12 Nov, 2 triggers": when it was lent, and what of it acts with it. */
  protected since(item: BorrowedCredential): string {
    const triggers = !item.bot && item.triggers ? `, ${plural(item.triggers, 'trigger')}` : '';
    return `Since ${formatDay(item.createdAt)}${triggers}`;
  }
}
