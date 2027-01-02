import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  resource,
  signal,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideExternalLink, lucideShieldCheck } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  eraseExternalIdentity,
  erasePrincipal,
  listSystems,
  previewExternalIdentityErasure,
  previewPrincipalErasure,
} from '../../../api/generated/functions';
import type { Erasure, ErasurePreview, LegalHold } from '../../../api/generated/models';
import { hasProblemCode, problemHoldIds, problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { Session } from '../../../core/session';
import { erasedPhrase, formatCount, remainsLabel } from '../../../shared/governance-labels';
import { Choice } from '../../../shared/place/choice';
import { Field } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { ROWS } from '../../../shared/place/rows';
import { UnfoldRow } from '../../../shared/unfold-row';
import { capitalised, joinWords } from '../../../shared/words';
import {
  askPhrase,
  confirmLead,
  confirmMatches,
  confirmPhrase,
  type EraseTarget,
  goesCounts,
  heldTitle,
  holdOn,
  remainsReview,
  reviewOf,
  targetLabel,
  targetNote,
} from './erasure-view';
import { holdSetPhrase, holdTarget } from './holds-panel';
import type { PersonChoice } from './person-choice';

type Step = 1 | 2 | 3;

/** What the erasure answered, or why it was refused. */
interface Outcome {
  readonly label: string;
  readonly erasure?: Erasure;
  readonly error?: string;
  /** For `409 ON_HOLD`: the holds it names, by what they hold. */
  readonly holds?: readonly string[];
}

const WHO = [
  {
    value: 'member',
    label: 'A member, or one who left',
    help: 'Of one who left, everything. Of a member still here, the personal conversations that ended.',
  },
  {
    value: 'outside',
    label: 'Someone outside',
    help: 'Who wrote from a chat, GitHub or Jira: their words in every conversation.',
  },
] as const;

/** Two targets are the same person, or the same identity at the same system. */
function sameTarget(a: EraseTarget, b: EraseTarget): boolean {
  if (a.kind === 'person' && b.kind === 'person') {
    return a.principalId === b.principalId && a.left === b.left;
  }
  if (a.kind === 'identity' && b.kind === 'identity') {
    return a.systemId === b.systemId && a.externalId === b.externalId;
  }
  return false;
}

/** What the dry run is asked about: the company, the target, and the holds the page knows now. */
interface PreviewKey {
  readonly companyId: string;
  readonly target: EraseTarget;
  readonly holds: readonly LegalHold[];
}

/**
 * Erasure on request (the package 6 contract, §5.9, open point 17; CONVENTIONS §15.11), the
 * Owner's, in three steps: whose content (a member, or someone outside Tinfirm by their id at a
 * system), a review of what goes, what stays and what is not Tinfirm's to erase, then the person's
 * name typed to erase. The review is the erasure's dry run (`…/erase/preview`): what goes, counted
 * by the erasure's own selection, what remains, and the open holds that would refuse it, on the
 * person or on a conversation it reaches. A hold stops it there: no way on to the confirmation,
 * and whom to ask to lift it. Until the dry run answers, or if it fails, the review says it in
 * words, and the erasure itself still refuses under a hold (`409 ON_HOLD`, naming the holds). The
 * answer says what went and what remains, where, and who can remove it.
 *
 * The page's foot holds the way on and back: it reads the step and calls `goTo`, `back`,
 * `countAgain` and `restart`, and its button submits the last step's form, `erase-form`.
 */
@Component({
  selector: 'app-erasure-panel',
  imports: [
    Choice,
    Field,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    Notice,
    ROWS,
    UnfoldRow,
  ],
  providers: [provideIcons({ lucideExternalLink, lucideShieldCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex max-w-2xl flex-col md:gap-4 md:p-5" data-testid="erasure">
      @if (outcome()?.erasure; as e) {
        <div class="max-md:p-4">
          <app-notice
            tone="good"
            role="status"
            data-testid="erasure-result"
            [heading]="outcome()!.label + ': erased'"
          >
            {{ erased(e.erased) }}
            <span class="text-muted-foreground block">
              In the audit log as
              <span class="font-mono text-xs">{{
                doneKind() === 'person' ? 'principal.erased' : 'identity.erased'
              }}</span>.
            </span>
          </app-notice>
        </div>
        @if (e.remains.length) {
          <app-sheet class="max-md:border-t">
            <app-row-group heading="What remains" data-testid="erasure-remains">
              @for (r of e.remains; track r.what) {
                <li>
                  <div
                    app-setting
                    wrap
                    [name]="remains(r)"
                    [value]="r.where + '. ' + r.removedBy"
                    [opens]="false"
                  >
                    @if (r.count !== null && r.count !== undefined) {
                      <span settingEnd class="font-mono text-sm font-medium tabular-nums">{{
                        count(r.count)
                      }}</span>
                    }
                  </div>
                </li>
              }
            </app-row-group>
          </app-sheet>
        }
      } @else if (step() === 1) {
        <div class="flex flex-col gap-4 max-md:p-4">
          <div>
            <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">Step 1 of 3</p>
            <h2 class="text-[1.0625rem] leading-6 font-bold" id="erase-who-label">
              Whose content goes?
            </h2>
          </div>
          <div role="radiogroup" aria-labelledby="erase-who-label" class="flex flex-col gap-2">
            @for (choice of whoChoices; track choice.value) {
              <label
                app-choice
                [heading]="choice.label"
                [note]="choice.help"
                [attr.data-who]="choice.value"
              >
                <input
                  type="radio"
                  name="erase-who"
                  [id]="'erase-who-' + choice.value"
                  [value]="choice.value"
                  [checked]="who() === choice.value"
                  (change)="who.set(choice.value)"
                />
              </label>
            }
          </div>
          @if (who() === 'member') {
            <app-field for="erase-person" label="Person" [hint]="personNote()">
              <hlm-native-select
                selectId="erase-person"
                [value]="person()"
                (valueChange)="person.set($event ?? '')"
              >
                @for (p of people(); track p.value) {
                  <option [value]="p.value">{{ p.label }}</option>
                }
              </hlm-native-select>
            </app-field>
          } @else {
            <app-field for="erase-system" label="System">
              <hlm-native-select
                selectId="erase-system"
                [value]="systemId()"
                (valueChange)="systemId.set($event ?? '')"
              >
                @for (s of systems(); track s.id) {
                  <option [value]="s.id">{{ s.name }}</option>
                }
              </hlm-native-select>
            </app-field>
            <app-field
              for="erase-external"
              label="Their id there"
              hint="As the system knows them: a Slack member ID, a GitHub or Jira username."
            >
              <input
                hlmInput
                id="erase-external"
                class="font-mono"
                autocomplete="off"
                spellcheck="false"
                maxlength="255"
                [value]="externalId()"
                (input)="externalId.set($any($event.target).value)"
                (keydown.enter)="$event.preventDefault(); goTo(2)"
              />
            </app-field>
          }
        </div>
      } @else {
        <div class="flex flex-col gap-3.5 max-md:p-4" data-testid="erasure-target">
          <div>
            <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">
              Step {{ step() }} of 3
            </p>
            <h2
              class="text-[1.0625rem] leading-6 font-bold wrap-anywhere outline-none"
              id="erase-step-title"
              tabindex="-1"
            >
              {{ step() === 2 ? 'What goes of ' + label() : title() }}
            </h2>
            <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{ note() }}</p>
          </div>
          @if (step() === 2 && held()) {
            <app-notice
              tone="fail"
              role="alert"
              data-testid="erasure-held"
              [heading]="heldHeading()"
            >
              <ul data-testid="erasure-holds-named">
                @for (h of blocking(); track h.id) {
                  <li class="break-words">
                    “{{ h.reason }}”
                    <span class="text-muted-foreground"
                      >{{ heldWhat(h) }} · {{ setPhrase(h) }}</span
                    >
                  </li>
                }
              </ul>
              <p data-testid="erasure-ask">Nothing goes until then. {{ ask() }}</p>
              <button
                noticeAction
                hlmBtn
                variant="outline"
                size="sm"
                type="button"
                class="max-md:h-10"
                data-testid="erase-to-holds"
                (click)="toHolds.emit()"
              >
                See the holds
              </button>
            </app-notice>
          }
          @if (step() === 3) {
            <form
              id="erase-form"
              class="flex flex-col gap-4"
              novalidate
              (submit)="$event.preventDefault(); erase()"
            >
              <p class="text-sm text-pretty" data-testid="erase-lead">
                {{ lead() }} It can’t be undone.
              </p>
              <app-field for="erase-typed" [label]="'Type ' + phrase() + ' to confirm'">
                <input
                  hlmInput
                  id="erase-typed"
                  autocomplete="off"
                  spellcheck="false"
                  [value]="typed()"
                  (input)="typed.set($any($event.target).value)"
                />
              </app-field>
            </form>
            @if (outcome(); as o) {
              <app-notice
                tone="fail"
                role="alert"
                data-testid="erasure-refused"
                [heading]="o.label + ': nothing was erased'"
              >
                {{ o.error }}
                @if (o.holds?.length) {
                  <ul class="list-disc ps-5" data-testid="erasure-holds">
                    @for (h of o.holds; track h) {
                      <li>{{ h }}</li>
                    }
                  </ul>
                }
                @if (o.holds?.length) {
                  <button
                    noticeAction
                    hlmBtn
                    variant="outline"
                    size="sm"
                    type="button"
                    class="max-md:h-10"
                    (click)="toHolds.emit()"
                  >
                    See the holds
                  </button>
                }
              </app-notice>
            }
          }
        </div>
        @if (step() === 2) {
          <app-sheet class="max-md:border-t" data-testid="erasure-goes">
            <app-row-group [heading]="held() ? 'Would go, once nothing holds it' : 'Goes now'">
              @if (preview.isLoading() && !goes()) {
                <span
                  groupAction
                  class="text-muted-foreground flex items-center gap-1.5 text-xs font-normal"
                  role="status"
                  data-testid="erasure-counting"
                >
                  <hlm-spinner class="size-3.5" aria-hidden="true" />
                  Counting
                </span>
              }
              @for (item of gone(); track item.what) {
                <li>
                  <div app-setting wrap [name]="item.what" [value]="item.detail" [opens]="false">
                    @if (item.count !== null) {
                      <span settingEnd class="font-mono text-sm font-medium tabular-nums">{{
                        count(item.count)
                      }}</span>
                    }
                  </div>
                </li>
              } @empty {
                <li
                  class="text-muted-foreground px-4 py-3 text-sm @2xl:px-4.5"
                  data-testid="erasure-nothing"
                >
                  Nothing of theirs is left to erase.
                </li>
              }
            </app-row-group>
          </app-sheet>
          <app-sheet class="max-md:border-t">
            @for (part of staying(); track part.heading; let first = $first) {
              <app-unfold-row
                [class.border-t-0]="first"
                [icon]="part.icon"
                [heading]="part.heading"
                [summary]="part.summary"
                [attr.data-testid]="part.testId"
              >
                @for (item of part.items; track item.what) {
                  <p>
                    <span class="font-semibold">{{ item.what }}</span><span
                      class="text-muted-foreground block"
                      >{{ item.detail }}</span
                    >
                  </p>
                }
              </app-unfold-row>
            }
          </app-sheet>
          <div
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:py-3"
          >
            @if (previewFailed(); as failure) {
              <p role="alert" data-testid="erasure-preview-failed">
                Couldn’t count what goes: {{ failure }} The erasure still refuses if a hold covers
                any of it, and says what went.
                <button
                  type="button"
                  class="text-primary font-semibold underline-offset-4 hover:underline"
                  data-testid="erasure-preview-retry"
                  (click)="preview.reload()"
                >
                  Count again
                </button>
              </p>
            } @else if (previewed()) {
              <p data-testid="erasure-counted">
                Counted now, and nothing is erased yet. The result says what went.
              </p>
            }
          </div>
        }
      }
    </div>
  `,
})
export class ErasurePanel {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  private readonly session = inject(Session);
  private readonly injector = inject(Injector);

  // Not required: the page's foot reads the step before the inputs are first set.
  readonly holds = input<readonly LegalHold[]>([]);
  readonly people = input<readonly PersonChoice[]>([]);
  /** Members' names by their user id: who set a hold that stops the erasure. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  /** The person picked first (a checklist's `?erase=`), else the first. */
  readonly preselect = input<string | null>(null);
  /** The person asked to see the legal holds. */
  readonly toHolds = output<void>();
  /** A hold stops it: the page reads the holds again. */
  readonly refusedForHold = output<void>();

  protected readonly erased = erasedPhrase;
  protected readonly remains = remainsLabel;
  protected readonly whoChoices = WHO;

  readonly step = signal<Step>(1);
  protected readonly who = signal<'member' | 'outside'>('member');
  protected readonly person = linkedSignal(() => this.preselect() ?? this.people()[0]?.value ?? '');
  protected readonly externalId = signal('');
  protected readonly typed = signal('');
  readonly busy = signal(false);
  protected readonly outcome = signal<Outcome | null>(null);
  /** The kind of the target erased: its audit action. */
  protected readonly doneKind = signal<EraseTarget['kind']>('person');

  private readonly systemsList = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSystems, { companyId, limit: 100, cursor })),
  });
  protected readonly systems = computed(() =>
    (this.systemsList.hasValue() ? (this.systemsList.value() ?? []) : [])
      .filter((s) => !s.personal)
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  protected readonly systemId = linkedSignal(() => this.systems()[0]?.id ?? '');

  /** Whose content, as picked; null until a member or an id at a system is given. */
  readonly target = computed<EraseTarget | null>(() => {
    if (this.who() === 'member') {
      const choice = this.people().find((p) => p.value === this.person());
      return choice
        ? { kind: 'person', principalId: choice.value, name: choice.name, left: choice.left }
        : null;
    }
    const system = this.systems().find((s) => s.id === this.systemId());
    const externalId = this.externalId().trim();
    return system && externalId
      ? { kind: 'identity', systemId: system.id, systemName: system.name, externalId }
      : null;
  });

  protected readonly label = computed(() => {
    const t = this.target();
    return t ? targetLabel(t) : '';
  });
  protected readonly note = computed(() => {
    const t = this.target();
    return t ? targetNote(t) : '';
  });
  protected readonly personNote = computed(() => {
    const t = this.target();
    if (!t || t.kind !== 'person') return '';
    return t.left
      ? 'They left: everything of theirs goes.'
      : 'Still a member: only their personal conversations that ended go.';
  });

  // --- The dry run (`…/erase/preview`) ---------------------------------------------------------

  /** Asked from the review on, again when the target or the known holds change; not per step. */
  private readonly previewKey = computed<PreviewKey | undefined>(
    () => {
      const companyId = this.current.id();
      const target = this.target();
      if (!companyId || !target || this.step() === 1 || this.outcome()?.erasure) return undefined;
      return { companyId, target, holds: this.holds() };
    },
    {
      equal: (a, b) =>
        a === b ||
        (!!a &&
          !!b &&
          a.companyId === b.companyId &&
          a.holds === b.holds &&
          sameTarget(a.target, b.target)),
    },
  );
  protected readonly preview = resource({
    params: () => this.previewKey(),
    loader: ({ params: { companyId, target } }): Promise<ErasurePreview> =>
      target.kind === 'person'
        ? this.api.invoke(previewPrincipalErasure, {
            companyId,
            principalId: target.principalId,
            body: {},
          })
        : this.api.invoke(previewExternalIdentityErasure, {
            companyId,
            systemId: target.systemId,
            externalId: target.externalId,
          }),
  });
  /** The dry run's answer, once it came. */
  protected readonly previewed = computed<ErasurePreview | null>(() =>
    this.preview.hasValue() ? (this.preview.value() ?? null) : null,
  );
  protected readonly previewFailed = computed(() =>
    this.preview.error() ? problemMessage(this.preview.error()) : null,
  );

  /** The words of the review, until the dry run answers or when it failed. */
  protected readonly review = computed(() => {
    const t = this.target();
    return t ? reviewOf(t) : null;
  });
  /** What goes, counted by the dry run. */
  protected readonly goes = computed(() => {
    const t = this.target();
    const p = this.previewed();
    return t && p ? goesCounts(t, p.erases) : null;
  });
  /** The same, in words until it is counted. */
  protected readonly gone = computed(
    () => this.goes() ?? this.review()?.goes.map((item) => ({ ...item, count: null })) ?? [],
  );
  /** What stays and what is another's to remove: the dry run's, else the words'. */
  private readonly remaining = computed(() => {
    const t = this.target();
    const p = this.previewed();
    if (!t) return null;
    return p ? remainsReview(t, p.remains) : this.review();
  });
  /** The two, folded: each says what of it in one line. */
  protected readonly staying = computed(() => {
    const remaining = this.remaining();
    if (!remaining) return [];
    const named = (items: readonly { what: string }[]) =>
      capitalised(joinWords(items.map((i) => i.what.charAt(0).toLowerCase() + i.what.slice(1))));
    return [
      {
        heading: 'Stays',
        icon: 'lucideShieldCheck',
        testId: 'erasure-stays',
        items: remaining.stays,
        summary: named(remaining.stays),
      },
      {
        heading: 'Not Tinfirm’s to erase',
        icon: 'lucideExternalLink',
        testId: 'erasure-elsewhere',
        items: remaining.elsewhere,
        summary: named(remaining.elsewhere),
      },
    ].filter((part) => part.items.length > 0);
  });
  protected readonly count = formatCount;

  /**
   * The holds that stop it: those the dry run names; before it answers, or when it failed, a hold
   * on the person known from the holds loaded.
   */
  readonly blocking = computed<readonly LegalHold[]>(() => {
    const p = this.previewed();
    if (p) return p.holds;
    const t = this.target();
    const known = t ? holdOn(this.holds(), t) : null;
    return known ? [known] : [];
  });
  readonly held = computed(() => this.blocking().length > 0);
  protected readonly heldHeading = computed(() => {
    const t = this.target();
    return t ? heldTitle(t, this.blocking()) : '';
  });
  protected readonly ask = computed(() =>
    askPhrase(this.blocking(), this.names(), this.session.user()?.id),
  );
  protected setPhrase(hold: LegalHold): string {
    return holdSetPhrase(hold, this.names());
  }
  protected readonly heldWhat = holdTarget;

  protected readonly lead = computed(() => {
    const t = this.target();
    return t ? confirmLead(t, this.previewed()?.erases) : '';
  });
  protected readonly phrase = computed(() => {
    const t = this.target();
    return t ? confirmPhrase(t) : '';
  });
  readonly matches = computed(() => {
    const t = this.target();
    return !!t && confirmMatches(t, this.typed());
  });
  protected readonly title = computed(() => {
    const t = this.target();
    return t?.kind === 'person'
      ? `Erase ${t.name}’s content?`
      : `Erase what ${this.label()} wrote?`;
  });
  readonly done = computed(() => !!this.outcome()?.erasure);

  back(): void {
    this.goTo(this.step() === 3 ? 2 : 1);
  }

  /** Under a hold: reads the holds again, and what goes with them. */
  countAgain(): void {
    this.refusedForHold.emit();
    this.preview.reload();
  }

  goTo(step: Step): void {
    if (step > 1 && !this.target()) return;
    if (step === 3 && this.held()) return;
    if (step < 3) {
      this.typed.set('');
      this.outcome.set(null);
    }
    this.step.set(step);
    afterNextRender(
      () => {
        const id =
          step === 1 ? `erase-who-${this.who()}` : step === 2 ? 'erase-step-title' : 'erase-typed';
        document.getElementById(id)?.focus();
      },
      { injector: this.injector },
    );
  }

  restart(): void {
    this.outcome.set(null);
    this.typed.set('');
    this.externalId.set('');
    this.goTo(1);
  }

  protected async erase(): Promise<void> {
    const companyId = this.current.id();
    const target = this.target();
    if (!companyId || !target || this.busy() || !this.matches() || this.held()) return;
    this.busy.set(true);
    this.outcome.set(null);
    const label = targetLabel(target);
    try {
      let erasure: Erasure;
      if (target.kind === 'person') {
        erasure = await this.api.invoke(erasePrincipal, {
          companyId,
          principalId: target.principalId,
          body: {},
        });
      } else {
        erasure = await this.api.invoke(eraseExternalIdentity, {
          companyId,
          systemId: target.systemId,
          externalId: target.externalId,
        });
      }
      this.doneKind.set(target.kind);
      this.outcome.set({ label, erasure });
    } catch (error) {
      this.outcome.set({ label, ...this.refusal(error) });
    } finally {
      this.busy.set(false);
    }
  }

  private refusal(error: unknown): { error: string; holds?: string[] } {
    if (hasProblemCode(error, 'ON_HOLD')) {
      this.refusedForHold.emit();
      const ids = problemHoldIds(error);
      const known = this.holds();
      const named = ids.map((id) => {
        const hold = known.find((h) => h.id === id);
        return hold ? `${holdTarget(hold)}: “${hold.reason}”` : 'A hold set meanwhile';
      });
      return {
        error:
          ids.length === 1
            ? 'A legal hold covers some of it. Lift the hold first:'
            : 'Legal holds cover some of it. Lift them first:',
        holds: named,
      };
    }
    return {
      error: problemMessage(error, {
        ERASURE_NOT_ALLOWED:
          'One of their conversations is still open: a member still here has only their ended conversations erased. End it first.',
        'status:403': 'Only the Owner erases content.',
        'status:404': 'Nothing of this company has this id.',
      }),
    };
  }
}
