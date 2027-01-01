import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  untracked,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideBot, lucidePlug, lucideUserRoundKey, lucideZap } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { previewTrigger } from '../../../api/generated/functions';
import type {
  Draft,
  TriggerCreateRequest,
  TriggerPreview,
  TriggerPreviewRequest,
} from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { Notify } from '../../../core/notify';
import { Fact } from '../../../shared/place/rows';
import { Tile } from '../../../shared/place/tile';
import { DraftDesk } from './draft-desk';
import { agentReach, agentRows, type FactRow, serverRows, triggerRows } from './draft-facts';
import { type FactsWanted, factsWanted, readFacts } from './draft-reads';
import { applicableDrafts, DRAFT_KIND_ICONS, DRAFT_KIND_LABELS, lostDependencies } from './drafts';

/** What the card says of a trigger, of all that its review does. */
const TRIGGER_ROWS = ['systemId', 'scope', 'channels', 'shadow'];
/** What starts it: the first of these that the draft sets. */
const WHEN_ROWS = ['schedule', 'events', 'source'];

/** "Jira, GitHub and 2 more". */
function listed(names: readonly string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : [...names];
  const last = shown.pop() ?? '';
  return shown.length > 0 ? `${shown.join(', ')} and ${last}` : last;
}

/**
 * The one draft that waits in a conversation with the Setup assistant (ADR-0127): what it makes, the
 * few facts that matter, and two ways on. **See all of it** opens its review. **Apply** sends it from
 * here, which is offered only for what the card says in full: something new, which writes nothing
 * without asking, names no network host and cannot be driven by anyone. Anything else, a change
 * included, is read in its review first, and the card says why. A refusal opens the review too.
 */
@Component({
  selector: 'app-draft-card',
  imports: [Fact, HlmButton, HlmSpinner, Tile],
  providers: [provideIcons({ lucideBot, lucidePlug, lucideUserRoundKey, lucideZap })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2.5 p-3.5', 'data-testid': 'draft-card' },
  template: `
    @let d = draft();
    <h2 class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-normal">
      <strong class="text-human font-semibold">Draft</strong> · nothing is changed yet
    </h2>
    <div class="flex min-w-0 items-center gap-3">
      <app-tile [icon]="icons[d.kind]" />
      <span class="flex min-w-0 flex-col">
        <strong class="text-[0.9375rem] leading-5 font-semibold text-pretty wrap-anywhere">{{
          d.title
        }}</strong>
        <span
          class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty wrap-anywhere"
          >{{ what() }}</span
        >
      </span>
    </div>
    @if (rows().length > 0) {
      <dl>
        @for (row of rows(); track row.key) {
          <div app-fact [name]="row.label">
            <span class="whitespace-pre-line" [attr.data-field]="row.key">{{ row.text }}</span>
          </div>
        }
      </dl>
    }
    @if (first(); as why) {
      <p class="text-[0.8125rem] leading-[1.1875rem] text-pretty" data-testid="draft-card-first">
        {{ why }}
      </p>
    }
    <div class="flex gap-2 pt-0.5 max-md:[&_[hlmBtn]]:h-11 max-md:[&_[hlmBtn]]:flex-1">
      @if (first()) {
        <button hlmBtn type="button" data-testid="draft-card-open" (click)="opened.emit()">
          Review it
        </button>
      } @else {
        <button
          hlmBtn
          variant="outline"
          type="button"
          data-testid="draft-card-open"
          (click)="opened.emit()"
        >
          See all of it
        </button>
        <button
          hlmBtn
          type="button"
          data-testid="draft-card-apply"
          [disabled]="desk.busy() !== null || reading()"
          (click)="apply()"
        >
          @if (desk.busy() === d.id) {
            <hlm-spinner aria-hidden="true" />
          }
          Apply
        </button>
      }
    </div>
  `,
})
export class DraftCard {
  private readonly api = inject(Api);
  private readonly caller = inject(CallerPrincipal);
  private readonly notify = inject(Notify);
  protected readonly desk = inject(DraftDesk);

  readonly companyId = input.required<string>();
  readonly draft = input.required<Draft>();
  /** The person wants its review. */
  readonly opened = output<void>();

  protected readonly icons = DRAFT_KIND_ICONS;

  private readonly wanted = computed(() => {
    const wanted = factsWanted(this.companyId(), this.draft());
    return wanted && JSON.stringify(wanted);
  });
  private readonly factsRes = resource({
    params: () => this.wanted() ?? undefined,
    loader: ({ params }) => readFacts(this.api, JSON.parse(params) as FactsWanted),
  });
  private readonly facts = computed(() =>
    this.factsRes.hasValue() ? (this.factsRes.value() ?? null) : null,
  );

  /** Whether Apply could send it at all: a draft that makes something, with all it needs made. */
  private readonly applies = computed(
    () =>
      applicableDrafts(this.desk.drafts()).some((d) => d.id === this.draft().id) &&
      !this.desk.unrecorded(this.draft()),
  );
  /** A new trigger as its save would bind it now, with the request that made it so. */
  private readonly plan = resource({
    params: () =>
      this.draft().kind === 'TRIGGER' && this.applies()
        ? `${this.companyId()}|${this.draft().id}`
        : undefined,
    loader: async (): Promise<{ body: Record<string, unknown>; preview: TriggerPreview }> => {
      const body = await this.desk.prepared(untracked(this.draft));
      const request: TriggerPreviewRequest = {
        triggerId: null,
        draft: body as unknown as TriggerCreateRequest,
      };
      const companyId = untracked(this.companyId);
      return { body, preview: await this.api.invoke(previewTrigger, { companyId, body: request }) };
    },
  });
  private readonly planned = computed(() =>
    this.plan.hasValue() ? (this.plan.value() ?? null) : null,
  );
  protected readonly reading = computed(() => this.factsRes.isLoading() || this.plan.isLoading());

  private readonly reach = computed(() => {
    const facts = this.facts();
    return this.draft().kind === 'AGENT' && facts ? agentReach(this.draft().body, facts) : [];
  });

  /** "New trigger, starts Release writer". */
  protected readonly what = computed(() => {
    const d = this.draft();
    const label = DRAFT_KIND_LABELS[d.kind];
    const agent = this.facts()?.names.get(String(d.body['agentId']));
    return d.kind === 'TRIGGER' && agent ? `${label}, starts ${agent}` : label;
  });

  protected readonly rows = computed<readonly FactRow[]>(() => {
    const { kind, body } = this.draft();
    const facts = this.facts();
    if (kind === 'PERSONAL_SERVER') return serverRows(body).filter((r) => r.key !== 'name');
    if (!facts) return [];
    if (kind === 'AGENT') {
      const all = agentRows(body, facts);
      const reached = this.reach().map((r) => r.name);
      const asks = this.reach().some((r) => r.lines.some((line) => line.tone === 'ask'));
      return [
        ...all.filter((r) => r.key === 'description'),
        ...(reached.length > 0 ? [{ key: 'reach', label: 'Uses', text: listed(reached) }] : []),
        ...(asks ? [{ key: 'asks', label: 'Writes', text: 'It asks you first' }] : []),
        ...all.filter((r) => r.key === 'shares'),
      ];
    }
    if (kind !== 'TRIGGER') return [];
    const all = triggerRows(body, facts);
    const when = WHEN_ROWS.flatMap((key) => all.find((r) => r.key === key) ?? [])[0];
    const acts = this.actsAs();
    return [
      ...(when ? [{ ...when, label: 'When' }] : []),
      ...all.filter((r) => TRIGGER_ROWS.includes(r.key)),
      ...(acts ? [{ key: 'acts', label: 'Acts as', text: acts }] : []),
    ];
  });

  /** "You, at most 4 times an hour", or the service accounts it acts through. */
  private readonly actsAs = computed(() => {
    const preview = this.planned()?.preview;
    if (!preview) return null;
    const me = this.caller.id();
    const names = preview.accounts
      .filter((a) => a.holderPrincipalId && a.holderPrincipalId !== me)
      .map((a) => a.holderName ?? 'A service account');
    const most = this.draft().body['maxFiringsPerHour'];
    const own = preview.accounts.length === 0 || names.length < preview.accounts.length;
    const who = listed([...(own ? ['You'] : []), ...new Set(names)]);
    return typeof most === 'number'
      ? `${who}, at most ${most === 1 ? 'once' : `${most} times`} an hour`
      : who;
  });

  /** Why it is read before it is applied; null while the card says enough. */
  protected readonly first = computed<string | null>(() => {
    const d = this.draft();
    if (this.desk.errors()[d.id]) return 'Tinfirm refused it. Its review says why.';
    if (this.desk.unrecorded(d)) return 'It is applied, but its draft is not marked so yet.';
    const lost = lostDependencies(d, this.desk.drafts());
    if (lost.length > 0) return `It needs “${lost[0]}”, which was discarded.`;
    if (d.kind === 'CONNECT_ACCOUNT') return 'You connect it yourself, on your Accounts page.';
    if (!this.applies()) return 'Look at what it changes before you apply it.';
    if (this.plan.error()) return 'Tinfirm would refuse it as it stands. Its review says why.';
    const preview = this.planned()?.preview;
    if (preview?.openToAnyone) {
      return 'Anyone who can write there can drive it. Read it before you apply it.';
    }
    if (preview && (preview.payer.state === 'REFUSED' || !preview.hosts.runnable)) {
      return 'It could not run as things are. Its review says why.';
    }
    if (this.factsRes.error()) return 'Look at what it may do before you apply it.';
    const reach = this.reach();
    if (reach.some((r) => r.kind === 'host')) {
      return 'It may reach a host on the internet. Read it before you apply it.';
    }
    if (reach.some((r) => r.lines.some((line) => line.tone === 'warn'))) {
      return 'It would write without asking you. Read it before you apply it.';
    }
    const tools = this.facts()?.tools;
    const unknown = reach.some(
      (r) => r.kind === 'system' && !tools?.get(r.key.slice('system:'.length)),
    );
    return unknown ? 'Look at what it may do before you apply it.' : null;
  });

  protected async apply(): Promise<void> {
    const draft = this.draft();
    const done = await this.desk.apply(draft, { body: this.planned()?.body });
    if (done) this.notify.success('Applied', draft.title);
    else this.opened.emit();
  }
}
