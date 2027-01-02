import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import type {
  SystemKind,
  TriggerAccount,
  TriggerChoice,
  TriggerChoiceSystem,
  TriggerPreviewAccount,
} from '../../../api/generated/models';
import { formatDay } from '../../../shared/labels';
import { FIELDS } from '../../../shared/place/fields';
import { withPeriod } from '../../../shared/words';
import {
  fillFromChoice,
  type RowOption,
  rowKey,
  rowOptions,
  type TriggerDraft,
  withRow,
} from './trigger-draft';
import { ACCOUNT_STATUS_LABELS } from './trigger-labels';

interface TableRow {
  readonly systemId: string;
  readonly name: string;
  readonly source: boolean;
  /** A Slack channel trigger's own system: its account reads the thread asked in (`history`). */
  readonly history: boolean;
  /** The row's account, or empty: none. */
  readonly accountId: string;
  /** Whom it acts through and with what, as the select's value (`rowKey`). */
  readonly key: string;
  readonly options: RowOption[];
  readonly status: TriggerPreviewAccount['status'] | null;
  readonly error: string | null;
  /** An MCP server that needs no account (ADR-0071): the runs call it without one, and it takes no row. */
  readonly noAccount: boolean;
  /** The row's credential is lent read-only (`READ`): its runs call no write tool there. */
  readonly readOnly: boolean;
}

/**
 * "Acts as" and "Paid by" of the trigger editor (plan §4.5, steps 3 and 4; the package 4
 * contract, §5.2): one choice, "Use the accounts of: You | svc-ba | svc-dev", from
 * `/triggers/choices`, each with its account and status per system (a service account's the
 * credential it borrows there, by name, ADR-0072), its budget and the systems it leaves out; it
 * fills the account table, whose rows the author may then change or remove, except the source's,
 * which must exist. Who pays is the author or a service account they may use. A
 * Slack channel trigger's own row is optional: its account, someone's own Slack sign-in, reads the
 * thread the agent is asked in and nothing else (the package 5 contract, open point 13). An MCP
 * server that needs no account (ADR-0071) takes no row: its runs call it without one.
 */
@Component({
  selector: 'app-trigger-accounts-fields',
  imports: [NgIcon, HlmNativeSelectImports, ...FIELDS],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    @let d = draft();
    <app-field name="Uses the accounts of" labelId="trigger-choices-label">
      <div
        class="flex min-w-0 flex-col gap-2"
        role="radiogroup"
        aria-labelledby="trigger-choices-label"
        data-testid="trigger-choices"
      >
        @for (c of choices(); track c.principalId) {
          <app-option
            framed
            group="trigger-choice"
            [attr.data-choice]="c.principalId"
            [inputId]="'trigger-choice-' + c.principalId"
            [heading]="whoOf(c) + (c.kind === 'SERVICE' ? ', a service account' : '')"
            [note]="noteOf(c)"
            [checked]="d.choice === c.principalId"
            (picked)="choose(c)"
          />
        } @empty {
          <p class="text-muted-foreground text-sm" data-testid="no-choices">
            Pick the agent{{ needsSystem() ? ' and the system' : '' }} first: the choices are the
            accounts you may lend it.
          </p>
        }
      </div>
    </app-field>

    @if (rows().length) {
      <app-field name="One by one" labelId="trigger-table-label" [hint]="tableHint()">
        <ul
          class="flex flex-col divide-y rounded-[14px] border"
          aria-labelledby="trigger-table-label"
          data-testid="trigger-account-table"
        >
          @for (row of rows(); track row.systemId) {
            <li
              class="flex min-w-0 items-center gap-3 py-2 ps-3.5 pe-2"
              [attr.data-row]="row.systemId"
            >
              <label
                class="w-24 min-w-0 shrink-0 text-sm wrap-anywhere"
                [attr.for]="'trigger-row-' + row.systemId"
                >{{ row.name }}</label
              >
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                @if (row.noAccount && !row.accountId) {
                  <p class="py-1.5 text-sm" [attr.data-row-no-account]="row.systemId">
                    Needs no account
                  </p>
                } @else {
                  <hlm-native-select
                    class="w-full"
                    [selectId]="'trigger-row-' + row.systemId"
                    [forceInvalid]="!!row.error"
                    [value]="row.key"
                    (valueChange)="setRow(row.systemId, row.options, $event ?? '')"
                  >
                    @if (!row.source || !row.accountId) {
                      <option hlmNativeSelectOption value="">
                        {{
                          row.source
                            ? 'Pick an account'
                            : row.noAccount
                              ? 'No account: its runs call it without one'
                              : 'Not available to this trigger’s runs'
                        }}
                      </option>
                    }
                    @for (o of row.options; track o.key) {
                      <option hlmNativeSelectOption [value]="o.key" [selected]="o.key === row.key">
                        {{ o.label }}
                      </option>
                    }
                  </hlm-native-select>
                }
                @if (row.error) {
                  <p
                    class="text-destructive text-xs"
                    role="alert"
                    [attr.data-row-error]="row.systemId"
                  >
                    {{ row.error }}
                  </p>
                } @else if (row.status && row.status !== 'OK') {
                  <p class="text-warning text-xs" [attr.data-row-status]="row.systemId">
                    {{ accountStatus[row.status] }}
                  </p>
                } @else if (row.readOnly) {
                  <p class="text-muted-foreground text-xs" [attr.data-row-read-only]="row.systemId">
                    Lent read-only: its runs call no write tool there.
                  </p>
                } @else if (row.history) {
                  <p class="text-muted-foreground text-xs" [attr.data-row-history]="row.systemId">
                    Optional: with a Slack sign-in the agent reads the thread it is asked in, and
                    nothing else, when it lists the history tool.
                  </p>
                }
              </div>
            </li>
          }
        </ul>
      </app-field>
    }

    @if (error(); as message) {
      <p
        class="text-destructive flex items-start gap-1.5 text-sm outline-none"
        role="alert"
        tabindex="-1"
        data-error="accounts"
      >
        <ng-icon name="lucideCircleAlert" class="mt-0.5 shrink-0" aria-hidden="true" />
        {{ message }}
      </p>
    }

    @if (choices().length) {
      <app-field for="trigger-payer" name="Paid from" data-field="payer">
        <hlm-native-select
          class="w-full"
          selectId="trigger-payer"
          [forceInvalid]="!!payerError()"
          [value]="d.payerPrincipalId ?? ''"
          (valueChange)="setPayer($event ?? '')"
        >
          @if (!d.payerPrincipalId) {
            <option hlmNativeSelectOption value="">Pick who pays</option>
          }
          @for (c of choices(); track c.principalId) {
            <option
              hlmNativeSelectOption
              [value]="c.principalId"
              [selected]="c.principalId === d.payerPrincipalId"
            >
              {{ payerText(c) }}
            </option>
          }
        </hlm-native-select>
        @if (payerError(); as message) {
          <p class="text-destructive text-sm" role="alert" data-error="payer">{{ message }}</p>
        } @else if (payerState(); as text) {
          <p class="text-warning text-xs text-pretty" data-testid="payer-state">{{ text }}</p>
        }
      </app-field>
    }
  `,
})
export class TriggerAccountsFields {
  readonly draft = model.required<TriggerDraft>();
  readonly choices = input<readonly TriggerChoice[]>([]);
  /** The author's principal: "You" and "Yours". */
  readonly author = input<string | null>(null);
  /** The preview's rows, for each row's status. */
  readonly previewAccounts = input<readonly TriggerPreviewAccount[]>([]);
  /** A row the server refused (`ACCOUNT_NOT_ENTITLED` with `details.systemId`). */
  readonly rowErrors = input<Readonly<Record<string, string>>>({});
  readonly error = input<string | null>(null);
  /** A change's stored rows: kept as options, since the choices are the caller's (an admin's). */
  readonly kept = input<readonly TriggerAccount[]>([]);
  readonly payerError = input<string | null>(null);
  /** The source system's kind: a Slack channel trigger's row reads its threads. */
  readonly sourceKind = input<SystemKind | null>(null);

  protected readonly accountStatus = ACCOUNT_STATUS_LABELS;

  protected readonly needsSystem = computed(
    () => this.draft().source === 'TRACKER' && !this.draft().systemId,
  );

  /** One row per system the trigger needs: every system the choices list, the source first. */
  protected readonly rows = computed<TableRow[]>(() => {
    const d = this.draft();
    const names = new Map<string, string>();
    for (const c of this.choices()) {
      for (const s of c.systems) {
        if (!names.has(s.systemId)) names.set(s.systemId, s.systemName ?? 'A system');
      }
    }
    for (const k of this.kept()) {
      if (!names.has(k.systemId)) names.set(k.systemId, k.systemName ?? 'A system');
    }
    const ids = [...names.keys()].sort((a, b) =>
      a === d.systemId ? -1 : b === d.systemId ? 1 : 0,
    );
    return ids.map((systemId) => {
      const current = d.accounts.find((a) => a.systemId === systemId);
      const options = this.optionsOf(systemId, current?.accountId);
      const key = current ? this.keyOf(current, options) : '';
      const preview = this.previewAccounts().find((a) => a.systemId === systemId);
      return {
        systemId,
        name: names.get(systemId)!,
        source: d.source === 'TRACKER' && systemId === d.systemId,
        history: d.source === 'CHANNEL' && systemId === d.systemId && this.sourceKind() === 'SLACK',
        accountId: current?.accountId ?? '',
        key,
        options,
        status: preview?.status ?? null,
        error: this.rowErrors()[systemId] ?? null,
        noAccount: this.choices().some((c) =>
          c.systems.some((s) => s.systemId === systemId && s.status === 'NOT_NEEDED'),
        ),
        // The preview's access, where it read this row; else what the option picked says.
        readOnly:
          !!current && (preview?.access ?? options.find((o) => o.key === key)?.access) === 'READ',
      };
    });
  });

  /** Under the table: what its rows say together. */
  protected readonly tableHint = computed(() => {
    const source = this.rows().find((row) => row.source);
    const byHand = this.choices().length && this.draft().choice === null;
    return [
      ...(source
        ? [`${source.name} is needed: the trigger reads it and writes results back with it.`]
        : []),
      ...(byHand && this.draft().accounts.length ? ['Picked one by one.'] : []),
    ].join(' ');
  });

  /** Why the payer cannot pay now; empty while it can. */
  protected readonly payerState = computed(() => {
    const payer = this.choices().find((c) => c.principalId === this.draft().payerPrincipalId);
    return payer && payer.budget.state !== 'READY' ? this.budgetText(payer) : '';
  });

  /** "Your budget, $101.80 left of $200"; one that cannot pay now says so under the field. */
  protected payerText(c: TriggerChoice): string {
    return c.budget.state === 'READY' && c.budget.detail ? this.budgetText(c) : this.ownerText(c);
  }

  private optionsOf(systemId: string, current: string | undefined): RowOption[] {
    const options = rowOptions(this.choices(), systemId, this.author());
    const kept = this.kept().find((k) => k.systemId === systemId && k.accountId === current);
    const key = kept?.accountId ? rowKey(kept.holderPrincipalId, kept.accountId) : '';
    if (kept?.accountId && !options.some((o) => o.key === key)) {
      const login = kept.externalLogin ? ` (${kept.externalLogin})` : '';
      const what =
        kept.holderPrincipalId === this.author()
          ? 'The author’s account'
          : kept.credentialName
            ? `${kept.holderName ?? 'A service account'} with ${kept.credentialName}`
            : `${kept.holderName ?? 'An'}’s account`;
      const readOnly = kept.access === 'READ' ? ', read-only' : '';
      options.unshift({
        key,
        accountId: kept.accountId,
        principalId: kept.holderPrincipalId,
        label: `${what}${login}${readOnly}, as saved`,
        reconnect: false,
        access: kept.access ?? null,
      });
    }
    return options;
  }

  /** The option a row holds: by whom it acts through, else the first with its account. */
  private keyOf(
    row: { accountId: string; holderPrincipalId?: string | null },
    options: readonly RowOption[],
  ): string {
    const exact = row.holderPrincipalId ? rowKey(row.holderPrincipalId, row.accountId) : null;
    if (exact && options.some((o) => o.key === exact)) return exact;
    return options.find((o) => o.accountId === row.accountId)?.key ?? exact ?? '';
  }

  protected whoOf(c: TriggerChoice): string {
    return c.principalId === this.author() ? 'You' : (c.name ?? 'A service account');
  }

  /** What it acts with on each system, and what pays: the line under a choice. */
  protected noteOf(c: TriggerChoice): string {
    return [...c.systems.map((s) => this.systemText(c, s)), this.budgetText(c)]
      .map(withPeriod)
      .join(' ');
  }

  /** "Jira: reader-bot (svc-reader), read-only". */
  private systemText(c: TriggerChoice, s: TriggerChoiceSystem): string {
    const name = s.systemName ?? 'A system';
    if (s.status === 'NOT_NEEDED') return `${name}: no account needed`;
    if (s.status === 'NONE') return `${name}: no account, so not available`;
    const login = s.externalLogin;
    const what =
      c.kind === 'SERVICE' && s.credentialName
        ? `${s.credentialName}${login ? ` (${login})` : ''}`
        : (login ?? 'an account');
    const access = s.access === 'READ' ? ', read-only' : '';
    const status = s.status === 'OK' ? '' : ', needs signing in again';
    return `${name}: ${what}${access}${status}`;
  }

  private ownerText(c: TriggerChoice): string {
    return c.principalId === this.author() ? 'Your budget' : `${c.name ?? 'Its'}’s budget`;
  }

  private budgetText(c: TriggerChoice): string {
    const owner = this.ownerText(c);
    const b = c.budget;
    if (b.state === 'READY') return b.detail ? `${owner}, ${b.detail}` : `${owner} pays`;
    if (b.state === 'WAITING') {
      const until = formatDay(b.until);
      return `${owner}, spent${until ? ` until ${until}` : ''}: turns wait`;
    }
    return `${owner} cannot pay${b.detail ? `: ${b.detail}` : ''}`;
  }

  protected choose(c: TriggerChoice): void {
    this.draft.update((d) => fillFromChoice(d, c, this.author()));
  }

  protected setRow(systemId: string, options: readonly RowOption[], key: string): void {
    const option = options.find((o) => o.key === key) ?? null;
    this.draft.update((d) => withRow(d, systemId, option));
  }

  protected setPayer(principalId: string): void {
    // Someone else's budget pays with the budget only, never the author's subscription (§3.3).
    const author = this.author();
    this.draft.update((d) => ({
      ...d,
      payerPrincipalId: principalId || null,
      settings:
        d.settings && principalId !== author
          ? { ...d.settings, modelAccess: 'BUDGET', subscription: null }
          : d.settings,
    }));
  }
}
