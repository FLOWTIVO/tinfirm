import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  InjectionToken,
  input,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideClock,
  lucideLock,
  lucideMessagesSquare,
  lucideTrash2,
  lucideUndo2,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  listHolds,
  listMembers,
  listRetentionOpenConversations,
  previewRetention,
  updateRetention,
} from '../../../api/generated/functions';
import type {
  RetentionOpenConversation,
  RetentionPeriods,
  RetentionSettings,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { PLACE_LABELS } from '../../../shared/governance-labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { NumberRow } from '../../../shared/place/number-row';
import { PANEL } from '../../../shared/place/panel';
import { type Point, Points } from '../../../shared/place/points';
import { ROWS } from '../../../shared/place/rows';
import { SaveFoot } from '../../../shared/place/save-foot';
import { THING, type ThingTab } from '../../../shared/place/thing-page';
import { Time } from '../../../shared/time';
import { UnfoldRow } from '../../../shared/unfold-row';
import { plural } from '../../../shared/words';
import { SettingsData } from '../settings/settings-data';
import { ErasurePanel } from './erasure-panel';
import { HoldsPanel } from './holds-panel';
import { personChoices } from './person-choice';
import {
  changedPeriods,
  changePhrase,
  daysWords,
  duePhrase,
  forecastOf,
  PERIOD_FIELDS,
  PERIOD_RULES,
  type PeriodField,
  periodErrors,
  periodsForm,
  type PeriodsForm,
  periodsRequest,
  samePeriods,
  shortenedPeriods,
  shorterQuestion,
  storedDays,
  sweepHeadline,
} from './retention-view';

/** How long the page waits after the periods were typed before it counts what they delete (ms). */
export const RETENTION_PREVIEW_DEBOUNCE = new InjectionToken<number>('RETENTION_PREVIEW_DEBOUNCE', {
  factory: () => 400,
});

/**
 * Settings › Retention (the package 6 contract, §5.9; CONVENTIONS §15.11), the Owner's, in three
 * parts. Periods: how long the company keeps its conversations' content, files, chats' words and
 * transcripts, and agents' memory notes from their last use (ADR-0063); what the next daily sweep
 * removes; and the open conversations it never removes, by key and age, never by title. Legal holds.
 * Erase, on request. While the Owner changes the periods, a pause in the typing asks what the next
 * sweep would delete under them (`POST /retention/preview`), beside the saved ones and what the
 * legal holds keep: the line under the periods and the question before shorter ones are saved say
 * it. An admin reads the periods only.
 */
@Component({
  selector: 'app-retention',
  imports: [
    ErasurePanel,
    ErrorAlert,
    ErrorState,
    HlmButton,
    HlmSpinner,
    HoldsPanel,
    ListSkeleton,
    Notice,
    NumberRow,
    PANEL,
    Points,
    ROWS,
    RouterLink,
    SaveFoot,
    THING,
    Time,
    UnfoldRow,
  ],
  providers: [
    provideIcons({
      lucideClock,
      lucideLock,
      lucideMessagesSquare,
      lucideTrash2,
      lucideUndo2,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  templateUrl: './retention.html',
})
export class RetentionPage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly debounce = inject(RETENTION_PREVIEW_DEBOUNCE);

  /** From a leaver's checklist: the principal to erase or hold, and their name. */
  readonly erase = input<string | undefined>();
  readonly name = input<string | undefined>();

  protected readonly data = inject(SettingsData);
  protected readonly companyId = this.current.id;
  protected readonly fields = PERIOD_FIELDS;
  protected readonly rules = PERIOD_RULES;
  protected readonly plural = plural;
  /** `MANAGE_RETENTION`: the Owner's alone (CONVENTIONS §6). */
  protected readonly isOwner = computed(() => this.current.access().role === 'OWNER');

  private readonly licence = inject(LicenceState);
  /**
   * Periods of the company's own: Pro and Enterprise (ADR-0077 decisions 4 and 8). The server says
   * which periods are in force (`mode`); before it does, the licence's features say it.
   */
  protected readonly periodsLicensed = computed(() => {
    const mode = this.loaded()?.mode;
    return mode ? mode === 'PERIODS' : this.licence.has('RETENTION_SETTINGS');
  });
  /** Setting a legal hold: Enterprise; an open hold stays in force and is lifted in any edition. */
  protected readonly holdsLicensed = computed(() => this.licence.has('LEGAL_HOLDS'));
  protected readonly editsPeriods = computed(() => this.isOwner() && this.periodsLicensed());
  /** Why the periods cannot be changed under the licence in force. */
  protected readonly periodsEditionText = computed(() =>
    (this.loaded()?.mode ?? (this.licence.value()?.state === 'EXPIRED' ? 'FROZEN' : null)) ===
    'FROZEN'
      ? 'The licence ran out. These periods keep running, and changing them needs Pro again.'
      : 'Under Community everything is kept. Periods of your own need Pro.',
  );

  protected readonly settings = this.data.retention;
  protected readonly loaded = computed<RetentionSettings | null>(() =>
    this.settings.hasValue() ? (this.settings.value() ?? null) : null,
  );

  // --- The parts --------------------------------------------------------------------------------

  /** The part open; a checklist's `?erase=` opens the erasure. */
  protected readonly part = linkedSignal<string>(() => (this.erase() ? 'erase' : 'periods'));
  protected readonly parts = computed<ThingTab[]>(() =>
    this.isOwner()
      ? [
          { id: 'periods', label: 'Periods' },
          { id: 'holds', label: 'Legal holds', count: this.holdItems().length },
          { id: 'erase', label: 'Erase' },
        ]
      : [],
  );
  protected readonly holdsPanel = viewChild(HoldsPanel);
  protected readonly erasure = viewChild(ErasurePanel);

  /** From the erasure, stopped by a hold: the holds, with their tab in focus. */
  protected showHolds(): void {
    this.part.set('holds');
    document.getElementById('page-tab-holds')?.focus();
  }

  constructor() {
    // The periods as typed are counted once the typing pauses, not at every key.
    effect((onCleanup) => {
      const proposal = this.proposal();
      if (!proposal) {
        this.settled.set(null);
        return;
      }
      const timer = setTimeout(() => this.settled.set(proposal), this.debounce);
      onCleanup(() => clearTimeout(timer));
    });
  }

  // --- The periods ------------------------------------------------------------------------------

  private readonly savedForm = computed(() => {
    const s = this.loaded();
    return s ? periodsForm(s) : null;
  });
  /** The periods as typed; unsaved changes outlive the settings read again after a hold. */
  protected readonly form = linkedSignal<PeriodsForm | null, PeriodsForm | null>({
    source: this.savedForm,
    computation: (saved, previous) => {
      const typed = previous?.value;
      const before = previous?.source;
      return saved && typed && before && changedPeriods(typed, before).length ? typed : saved;
    },
  });
  protected readonly errors = computed(() => {
    const form = this.form();
    return form ? periodErrors(form) : {};
  });
  protected readonly invalid = computed(() => Object.keys(this.errors()).length > 0);
  private readonly changed = computed(() => {
    const form = this.form();
    const saved = this.savedForm();
    return form && saved ? changedPeriods(form, saved) : [];
  });
  protected readonly dirty = computed(() => this.changed().length > 0);
  protected readonly changes = computed(() => {
    const form = this.form();
    const saved = this.savedForm();
    return form && saved ? this.changed().map((f) => changePhrase(f, form, saved)) : [];
  });
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  /** What a changed period replaces; null while it is the same. */
  protected wasOf(field: PeriodField): string | null {
    const form = this.form();
    const saved = this.savedForm();
    if (!form || !saved || form[field].trim() === saved[field]) return null;
    return daysWords(saved[field]);
  }

  /** A saved period in words, for who only reads it. */
  protected keptFor(settings: RetentionSettings, field: PeriodField): string {
    return daysWords(String(storedDays(settings, field) ?? ''));
  }

  protected patch(field: PeriodField, value: string): void {
    this.form.update((f) => (f ? { ...f, [field]: value } : f));
  }

  protected discard(): void {
    this.form.set(this.savedForm());
    this.saveError.set(null);
  }

  // --- What the changed periods delete (`POST /retention/preview`) -------------------------------

  /** The Owner's valid, unsaved periods; null while nothing is changed or a period is marked. */
  private readonly proposal = computed<RetentionPeriods | null>(
    () => {
      const form = this.form();
      return this.isOwner() && form && this.dirty() && !this.invalid()
        ? periodsRequest(form)
        : null;
    },
    { equal: samePeriods },
  );
  /** The proposal once the typing paused. */
  private readonly settled = signal<RetentionPeriods | null>(null, { equal: samePeriods });
  protected readonly preview = resource({
    params: () => {
      const companyId = this.current.id();
      const body = this.settled();
      return companyId && body ? { companyId, body } : undefined;
    },
    loader: ({ params }) => this.api.invoke(previewRetention, params),
  });
  /** The preview's sentences, for the periods as typed now; null while counting or without one. */
  protected readonly forecast = computed(() => {
    const proposal = this.proposal();
    if (!proposal || !samePeriods(proposal, this.settled()) || !this.preview.hasValue()) {
      return null;
    }
    const preview = this.preview.value();
    return preview ? forecastOf(preview) : null;
  });
  /** Counting what the periods as typed delete: waiting for a pause, or for the answer. */
  protected readonly counting = computed(() => {
    const proposal = this.proposal();
    return !!proposal && (!samePeriods(proposal, this.settled()) || this.preview.isLoading());
  });
  protected readonly previewFailed = computed(
    () => !!this.proposal() && !this.counting() && !!this.preview.error(),
  );
  /** What the next sweep removes, in one line and in full: of the periods as typed once counted. */
  protected readonly sweep = computed(() => {
    const s = this.loaded();
    const forecast = this.forecast();
    if (this.counting()) return { heading: 'Counting what the next sweep removes…', lines: [] };
    if (forecast) {
      return {
        heading: `The next sweep would remove ${forecast.headline}`,
        lines: [forecast.proposed, forecast.current, forecast.held].filter((l) => l !== null),
      };
    }
    return {
      heading: `The next sweep removes ${s ? sweepHeadline(s.nextSweep) : 'nothing'}`,
      lines: s ? [duePhrase(s)] : [],
    };
  });

  /** Shorter periods ask first: the next sweep may remove more, which cannot be brought back. */
  protected readonly confirmOpen = signal(false);
  protected readonly shortened = computed(() => {
    const form = this.form();
    const saved = this.savedForm();
    return form && saved ? shortenedPeriods(form, saved) : [];
  });
  protected readonly question = computed(() => {
    const form = this.form();
    return form ? shorterQuestion(this.shortened(), form) : { heading: '', confirm: '' };
  });
  /** What saving the shorter periods does: each of them where there are several, and what goes. */
  protected readonly consequences = computed<Point[]>(() => {
    const form = this.form();
    const saved = this.savedForm();
    const forecast = this.forecast();
    if (!form || !saved) return [];
    const fields = this.shortened();
    return [
      ...(fields.length > 1 ? fields : []).map((f) => ({
        icon: 'lucideClock',
        text: changePhrase(f, form, saved),
      })),
      {
        icon: 'lucideTrash2',
        text:
          forecast?.proposed ??
          (this.counting()
            ? 'Counting what the next sweep deletes…'
            : 'The next sweep removes what is older. It could not be counted now.'),
      },
      ...(forecast?.held ? [{ icon: 'lucideLock', text: forecast.held }] : []),
      { icon: 'lucideUndo2', text: 'What a sweep removed can’t come back' },
    ];
  });

  protected save(event: Event): void {
    event.preventDefault();
    if (!this.form() || this.saving() || this.invalid() || !this.dirty()) return;
    if (this.shortened().length) {
      this.confirmOpen.set(true);
      return;
    }
    void this.commit();
  }

  protected async commit(): Promise<void> {
    const companyId = this.current.id();
    const form = this.form();
    if (!companyId || !form || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const saved = await this.api.invoke(updateRetention, {
        companyId,
        body: periodsRequest(form),
      });
      this.settings.set(saved);
      this.notify.success('Retention saved', duePhrase(saved));
    } catch (error) {
      this.saveError.set(
        problemMessage(error, { 'status:403': 'Only the Owner changes retention.' }),
      );
    } finally {
      this.saving.set(false);
      this.confirmOpen.set(false);
    }
  }

  // --- Open conversations older than their period (the Owner's) ---------------------------------

  protected readonly open = resource({
    params: () => (this.isOwner() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      this.api.invoke(listRetentionOpenConversations, { companyId, limit: 50 }),
  });
  protected readonly openItems = computed(() =>
    this.open.hasValue() ? (this.open.value()?.items ?? []) : [],
  );

  /** "in a chat", "on an issue". */
  protected placeOf(c: RetentionOpenConversation): string {
    const label = PLACE_LABELS[c.place];
    return label.charAt(0).toLowerCase() + label.slice(1);
  }

  // --- Holds and erasure (the Owner's) ----------------------------------------------------------

  protected readonly holds = resource({
    params: () => (this.isOwner() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listHolds, { companyId, limit: 100, cursor })),
  });
  protected readonly holdItems = computed(() =>
    this.holds.hasValue() ? (this.holds.value() ?? []) : [],
  );

  private readonly members = resource({
    params: () => (this.isOwner() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listMembers, { companyId, limit: 100, cursor })),
  });
  private readonly memberList = computed(() =>
    this.members.hasValue() ? (this.members.value() ?? []) : [],
  );
  /** Members' names by their user id: who set a hold. */
  protected readonly names = computed(
    () => new Map(this.memberList().map((m) => [m.userId, m.displayName])),
  );
  protected readonly people = computed(() => {
    const erase = this.erase();
    const left = erase ? { principalId: erase, name: this.name() ?? 'The member who left' } : null;
    return personChoices(this.memberList(), left);
  });
  protected readonly preselect = computed(() => this.erase() ?? null);

  protected holdsChanged(): void {
    this.holds.reload();
    this.settings.reload();
    // What the holds keep changed with them.
    if (this.settled()) this.preview.reload();
  }
}
