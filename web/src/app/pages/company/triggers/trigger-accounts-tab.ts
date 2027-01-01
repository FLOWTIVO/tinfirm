import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideArrowLeftRight, lucideUser, lucideUsers, lucideWallet } from '@ng-icons/lucide';
import type { Agent, SystemKind, Trigger } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { managesCompany } from '../../../core/permissions';
import { ROWS } from '../../../shared/place/rows';
import type { Tone } from '../../../shared/place/state-text';
import { SYSTEM_ICON, SYSTEM_ICON_SET, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { Time } from '../../../shared/time';
import type { WapTone } from '../../../shared/who-acts-who-pays-view';
import { ACCOUNT_STATUS_LABELS } from './trigger-labels';
import { payerLine, whose } from './trigger-view';

/** A system the trigger acts on, or not. */
interface ActsRow {
  readonly systemId: string;
  readonly name: string;
  readonly icon: string;
  readonly tone: Tone;
  readonly state: string;
  readonly text: string;
  readonly link: readonly unknown[] | null;
}

const PAYS_TONE: Record<WapTone, Tone> = {
  ok: 'muted',
  later: 'muted',
  you: 'human',
  blocked: 'warn',
  gone: 'muted',
};

/**
 * Whom a trigger acts as on each system, who pays, and its people (plan §2, rule 2; ADR-0146): each
 * account with how it stands, in orange only where the reader signs in again; the systems of the
 * agent that its runs do not have, and those that need no account; the payer; who sees its
 * conversations and decides; and for an admin whose author left, the way to hand it over.
 */
@Component({
  selector: 'app-trigger-accounts-tab',
  imports: [RouterLink, Time, ...ROWS],
  providers: [
    provideIcons({
      ...SYSTEM_ICON_SET,
      lucideArrowLeftRight,
      lucideUser,
      lucideUsers,
      lucideWallet,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'who-acts-who-pays' },
  template: `
    @let t = trigger();
    @let pays = payer();
    <app-row-group heading="Acts as">
      @for (row of acts(); track row.systemId) {
        <li [attr.data-acts]="row.systemId">
          @if (row.link; as link) {
            <a app-setting [name]="row.name" [routerLink]="link">
              <app-tile settingLead [icon]="row.icon" />
              <ng-container settingValue>
                <app-state [tone]="row.tone">{{ row.state }}</app-state>
                <span class="text-muted-foreground">&ngsp;{{ row.text }}</span>
              </ng-container>
            </a>
          } @else {
            <div app-setting [name]="row.name" [opens]="false">
              <app-tile settingLead [icon]="row.icon" />
              <ng-container settingValue>
                <app-state [tone]="row.tone">{{ row.state }}</app-state>
                <span class="text-muted-foreground">&ngsp;{{ row.text }}</span>
              </ng-container>
            </div>
          }
        </li>
      } @empty {
        <li class="text-muted-foreground px-4 py-3 text-sm">It needs no account.</li>
      }
    </app-row-group>
    <app-row-group heading="Pays">
      <li data-testid="trigger-pays">
        @if (payerLink(); as link) {
          <a
            app-setting
            wrap
            icon="lucideWallet"
            [name]="pays.text"
            [value]="pays.detail ?? ''"
            [tone]="paysTone[pays.tone]"
            [routerLink]="link"
          ></a>
        } @else {
          <div
            app-setting
            wrap
            icon="lucideWallet"
            [opens]="false"
            [name]="pays.text"
            [value]="pays.detail ?? ''"
            [tone]="paysTone[pays.tone]"
          ></div>
        }
      </li>
    </app-row-group>
    <app-row-group heading="People">
      <li>
        <div
          app-setting
          wrap
          icon="lucideUsers"
          name="Sees its conversations and decides"
          [opens]="false"
          [value]="t.teamName ?? 'Only ' + (isMine() ? 'you' : (t.authorName ?? 'its author'))"
        ></div>
      </li>
      @if (t.openEventsAcknowledgedAt; as at) {
        <li data-testid="trigger-open-to-anyone">
          <div app-setting wrap icon="lucideUser" name="Can start it" [opens]="false">
            <ng-container settingValue>
              Anyone who may write at its source. Its author accepted that <app-time [value]="at" />
            </ng-container>
          </div>
        </li>
      }
      @if (t.rights.reassigns) {
        <li>
          <button
            type="button"
            app-setting
            wrap
            icon="lucideArrowLeftRight"
            name="Hand it over to someone"
            value="It stays paused until they accept it"
            data-testid="hand-over-row"
            (click)="handOver.emit()"
          ></button>
        </li>
      }
    </app-row-group>
  `,
})
export class TriggerAccountsTab {
  private readonly current = inject(CurrentCompany);

  readonly companyId = input.required<string>();
  readonly trigger = input.required<Trigger>();
  /** The reader's principal. */
  readonly reader = input<string | null>(null);
  /** Its agent, which knows the kinds of its systems; the reader may not see it. */
  readonly agent = input<Pick<Agent, 'systems'> | null>(null);
  readonly handOver = output<void>();

  protected readonly paysTone = PAYS_TONE;
  private readonly admin = computed(() => managesCompany(this.current.access()));
  protected readonly isMine = computed(() => this.trigger().authorPrincipalId === this.reader());

  private iconOf(systemId: string): string {
    const kind: SystemKind | undefined = this.agent()?.systems.find(
      (s) => s.systemId === systemId,
    )?.kind;
    return kind ? SYSTEM_KIND_ICONS[kind] : SYSTEM_ICON;
  }

  /** Where a row leads: one's own accounts, or for an admin the system. */
  private linkOf(systemId: string, mine: boolean): readonly unknown[] | null {
    if (mine) return ['/c', this.companyId(), 'accounts'];
    return this.admin() ? ['/c', this.companyId(), 'systems', systemId] : null;
  }

  protected readonly acts = computed<readonly ActsRow[]>(() => {
    const t = this.trigger();
    const reader = this.reader();
    const row = (
      systemId: string,
      name: string | null | undefined,
      rest: Omit<ActsRow, 'systemId' | 'name' | 'icon'>,
    ): ActsRow => ({ systemId, name: name ?? 'A system', icon: this.iconOf(systemId), ...rest });
    return [
      ...t.accounts.map((a) => {
        const mine = a.holderPrincipalId === reader;
        const link = this.linkOf(a.systemId, mine);
        if (!a.accountId && a.status !== 'NOT_ENTITLED') {
          return row(a.systemId, a.systemName, {
            tone: mine ? 'human' : 'warn',
            state: 'No account',
            text: 'It was disconnected: name another',
            link,
          });
        }
        const login = a.externalLogin && !mine ? ` (${a.externalLogin})` : '';
        const readOnly = a.access === 'READ' ? ', read-only' : '';
        return row(a.systemId, a.systemName, {
          tone:
            a.status === 'OK' ? 'good' : a.status === 'RECONNECT_YOURS' && mine ? 'human' : 'warn',
          state: a.status === 'OK' ? 'Working' : ACCOUNT_STATUS_LABELS[a.status],
          text: `${whose(a, reader)}${login}${readOnly}`,
          link,
        });
      }),
      ...t.noAccountSystems.map((s) =>
        row(s.systemId, s.systemName, {
          tone: 'good',
          state: 'Working',
          text: 'needs no account',
          link: this.linkOf(s.systemId, false),
        }),
      ),
      ...t.unavailableSystems.map((s) =>
        row(s.systemId, s.systemName, {
          tone: 'muted',
          state: 'Not used',
          text: 'not available to this trigger’s runs',
          link: this.linkOf(s.systemId, false),
        }),
      ),
    ];
  });

  protected readonly payer = computed(() => payerLine(this.trigger().payer, this.reader()));
  protected readonly payerLink = computed<readonly unknown[] | null>(() => {
    const payer = this.trigger().payer;
    if (!payer) return null;
    if (payer.principalId === this.reader()) return ['/c', this.companyId(), 'accounts', 'spend'];
    return payer.kind === 'SERVICE' && this.admin()
      ? ['/c', this.companyId(), 'service-identities', payer.principalId]
      : null;
  });
}
