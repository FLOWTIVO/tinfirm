import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { Api } from '../../../api/generated/api';
import { putAiAppPolicy } from '../../../api/generated/functions';
import type { AiApp, AiAppsShown } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Choice, Tick } from '../../../shared/place/choice';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { SaveFoot } from '../../../shared/place/save-foot';
import { SwitchRow } from '../../../shared/place/switch-row';
import { THING } from '../../../shared/place/thing-page';
import { Time } from '../../../shared/time';
import { SettingsData } from './settings-data';
import { aiAppsStanding } from './settings-view';

/** Every client that signs in with a personal access token, as the policy names them. */
export const TOKENS = 'personal-access-tokens';

const MAX_APPS = 50;

type Choosing = Exclude<AiAppsShown, 'NONE'>;

/** An app's address as typed: an https address with a path, else null. */
export function parseAppAddress(text: string): string | null {
  const trimmed = text.trim();
  try {
    const url = new URL(trimmed);
    const valid =
      url.protocol === 'https:' &&
      url.pathname !== '/' &&
      !url.username &&
      !url.hash &&
      trimmed.startsWith(`https://${url.host}`) &&
      trimmed.length <= 500;
    return valid ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Settings › AI apps (ADR-0131, decision 8): which of the AI apps that members connect to Tinfirm
 * are shown conversations above Standard. None by default; only the chosen ones; or every app but
 * the chosen ones. The list holds each app that members connected, each one the company chose, and
 * personal access tokens as one entry, since a token names no app. A change waits in the foot, and
 * holds from each app's next request on.
 */
@Component({
  selector: 'app-ai-apps-settings',
  imports: [
    Choice,
    ErrorAlert,
    ErrorState,
    Field,
    HlmButton,
    HlmInput,
    ListSkeleton,
    PANEL,
    ROWS,
    SaveFoot,
    SwitchRow,
    THING,
    Tick,
    Time,
  ],
  providers: [provideIcons({ lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="AI apps"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">Which apps see confidential conversations</span>
      <div class="max-w-2xl md:p-5" data-testid="ai-apps">
        @if (loading()) {
          <app-list-skeleton [rows]="3" />
        } @else if (data.aiApps.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the AI apps"
            [error]="data.aiApps.error()"
            (retry)="data.aiApps.reload()"
          />
        } @else {
          <form id="ai-apps-form" class="flex flex-col md:gap-4" novalidate (submit)="save($event)">
            <div class="flex flex-col gap-3 max-md:p-4">
              <app-error-alert testId="ai-apps-error" [message]="error()" />
              <div
                class="flex flex-col gap-2"
                role="radiogroup"
                aria-label="Which apps see them"
                aria-describedby="ai-apps-help"
              >
                @for (choice of choices; track choice.value) {
                  <label app-choice [heading]="choice.label" [note]="choice.help">
                    <input
                      type="radio"
                      name="ai-apps-shown"
                      [attr.data-choice]="choice.value"
                      [value]="choice.value"
                      [checked]="shown() === choice.value"
                      [disabled]="saving()"
                      (change)="shown.set(choice.value)"
                    />
                  </label>
                }
              </div>
              <p
                id="ai-apps-help"
                class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
              >
                Tinfirm can’t know which model an app uses. Any other app lists a confidential
                conversation without its content, with a link to read it here.
                @if (changedAt(); as at) {
                  Last changed <app-time [value]="at" />{{
                    changedBy() ? ' by ' + changedBy() : ''
                  }}.
                }
              </p>
            </div>
            @if (choosing(); as mode) {
              <app-sheet class="max-md:border-t">
                <app-row-group
                  [heading]="mode === 'CHOSEN' ? 'Apps that see them' : 'Apps that don’t'"
                >
                  @for (app of apps(); track app.clientId) {
                    <li>
                      <label
                        app-tick
                        class="px-4 @2xl:px-4.5"
                        [name]="app.name"
                        [note]="about(app)"
                      >
                        <input
                          type="checkbox"
                          [attr.data-app]="app.clientId"
                          [checked]="chosen().includes(app.clientId)"
                          [disabled]="saving()"
                          (change)="toggle(app.clientId, $any($event.target).checked)"
                        />
                      </label>
                    </li>
                  }
                  <li>
                    <button
                      app-setting
                      type="button"
                      icon="lucidePlus"
                      name="Add by its address"
                      aria-haspopup="dialog"
                      data-testid="ai-app-new"
                      [opens]="false"
                      [disabled]="saving()"
                      (click)="adding.set(true)"
                    ></button>
                  </li>
                </app-row-group>
              </app-sheet>
              <app-sheet class="max-md:border-t">
                <app-switch-row
                  inputId="ai-apps-restricted"
                  name="Restricted ones too"
                  note="Otherwise only a self-hosted model reads them"
                  [on]="restrictedToo()"
                  [disabled]="saving()"
                  (turned)="restrictedToo.set($event)"
                />
              </app-sheet>
            }
          </form>
        }
      </div>
      @if (changes().length > 0) {
        <app-save-foot
          thingFoot
          form="ai-apps-form"
          saveTestId="ai-apps-save"
          [changes]="changes()"
          [saving]="saving()"
          [blocked]="blocked()"
          (discard)="discard()"
        />
      }
    </app-thing-page>

    <app-panel
      heading="Add an app"
      width="narrow"
      testId="ai-app-panel"
      [open]="adding()"
      (closed)="closeAdding()"
    >
      <form id="ai-app-form" novalidate (submit)="add($event)">
        <app-field
          for="ai-app-address"
          label="Its address"
          hint="The client ID: the address of the document its maker publishes."
          [error]="addressError()"
        >
          <input
            hlmInput
            id="ai-app-address"
            placeholder="https://…"
            autocomplete="off"
            spellcheck="false"
            [value]="address()"
            (input)="typeAddress($any($event.target).value)"
          />
        </app-field>
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="submit"
          form="ai-app-form"
          class="max-md:flex-1"
          data-testid="ai-app-add"
          [disabled]="!address().trim()"
        >
          Add
        </button>
      </div>
    </app-panel>
  `,
})
export class AiAppsSettingsSection {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly choices: readonly { value: AiAppsShown; label: string; help: string }[] = [
    { value: 'NONE', label: 'No app', help: 'They stay in Tinfirm' },
    { value: 'CHOSEN', label: 'Only apps you choose', help: 'The ones ticked below' },
    {
      value: 'ALL_BUT_CHOSEN',
      label: 'Every app except some',
      help: 'Also apps that nobody checked, and those a member connects later',
    },
  ];

  protected readonly loading = computed(
    () => this.data.aiApps.isLoading() && !this.data.aiApps.hasValue(),
  );
  private readonly saved = computed(() =>
    this.data.aiApps.hasValue() ? this.data.aiApps.value() : undefined,
  );
  protected readonly changedAt = computed(() => this.saved()?.updatedAt ?? null);
  protected readonly changedBy = computed(() => this.saved()?.updatedByName ?? null);

  protected readonly shown = linkedSignal<AiAppsShown>(() => this.saved()?.shown ?? 'NONE');
  protected readonly restrictedToo = linkedSignal(() => this.saved()?.restrictedToo ?? false);
  /**
   * The apps ticked, for each way of choosing: "only these" and "all but these" mean the opposite,
   * so what is ticked for one never carries over to the other.
   */
  private readonly ticked = linkedSignal<Record<Choosing, readonly string[]>>(() => ({
    CHOSEN: [],
    ALL_BUT_CHOSEN: [],
    ...(this.shownBefore() === 'NONE' ? {} : { [this.shownBefore()]: this.chosenBefore() }),
  }));
  /** The apps added by their address here, until they are saved. */
  private readonly added = linkedSignal<readonly AiApp[]>(() => (this.saved(), []));

  protected readonly choosing = computed<Choosing | null>(() => {
    const shown = this.shown();
    return shown === 'NONE' ? null : shown;
  });
  protected readonly apps = computed<readonly AiApp[]>(() => {
    const saved = this.saved()?.apps ?? [];
    const tokens = saved.filter((app) => app.clientId === TOKENS);
    return [...saved.filter((app) => app.clientId !== TOKENS), ...this.added(), ...tokens];
  });
  protected readonly chosen = computed<readonly string[]>(() => {
    const mode = this.choosing();
    return mode ? this.ticked()[mode] : [];
  });

  protected readonly adding = signal(false);
  protected readonly address = signal('');
  protected readonly addressError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly changes = computed(() => {
    const saved = this.saved();
    if (!saved) return [];
    const changed: string[] = [];
    if (this.shown() !== saved.shown) changed.push('who sees them');
    if (this.choosing()) {
      const before = this.shown() === saved.shown ? this.chosenBefore() : [];
      if ([...this.chosen()].sort().join('\n') !== [...before].sort().join('\n')) {
        changed.push('the apps');
      }
      if (this.restrictedToo() !== saved.restrictedToo) changed.push('restricted ones');
    }
    return changed;
  });
  protected readonly blocked = computed(() => {
    if (this.shown() === 'CHOSEN' && this.chosen().length === 0) {
      return 'Choose at least one app first';
    }
    return this.chosen().length > MAX_APPS ? `At most ${MAX_APPS} apps` : null;
  });

  private shownBefore(): AiAppsShown {
    return this.saved()?.shown ?? 'NONE';
  }

  private chosenBefore(): readonly string[] {
    return (this.saved()?.apps ?? []).filter((app) => app.chosen).map((app) => app.clientId);
  }

  /** "3 members · claude.ai", or what the entry of the tokens stands for. */
  protected about(app: AiApp): string {
    if (app.clientId === TOKENS) return 'Any client that signs in with a token, whatever it is';
    const members = app.members ?? 0;
    const connected =
      members === 0 ? 'Nobody connected it' : members === 1 ? '1 member' : `${members} members`;
    return `${connected} · ${app.domain ?? app.clientId}`;
  }

  protected toggle(clientId: string, on: boolean): void {
    const mode = this.choosing();
    if (!mode) return;
    this.ticked.update((ticked) => ({
      ...ticked,
      [mode]: on
        ? [...ticked[mode].filter((id) => id !== clientId), clientId]
        : ticked[mode].filter((id) => id !== clientId),
    }));
  }

  protected typeAddress(value: string): void {
    this.address.set(value);
    this.addressError.set(null);
  }

  protected closeAdding(): void {
    this.adding.set(false);
    this.typeAddress('');
  }

  /** Lists the app of the typed address, ticked. */
  protected add(event: Event): void {
    event.preventDefault();
    if (!this.address().trim()) return;
    const clientId = parseAppAddress(this.address());
    if (!clientId) {
      this.addressError.set(
        'An https address with a path, such as https://app.example/client.json.',
      );
      return;
    }
    if (!this.apps().some((app) => app.clientId === clientId)) {
      const app = { clientId, name: clientId, domain: new URL(clientId).hostname, chosen: false };
      this.added.update((added) => [...added, app]);
    }
    this.toggle(clientId, true);
    this.closeAdding();
  }

  protected discard(): void {
    const saved = this.saved();
    if (saved) this.data.aiApps.set({ ...saved });
    this.error.set(null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    const saved = this.saved();
    if (!companyId || !saved || this.saving() || this.blocked() || !this.changes().length) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const next = await this.api.invoke(putAiAppPolicy, {
        companyId,
        body: {
          shown: this.shown(),
          restrictedToo: this.choosing() !== null && this.restrictedToo(),
          clientIds: [...this.chosen()],
          version: saved.version,
        },
      });
      this.data.aiApps.set(next);
      this.notify.success('AI apps saved', aiAppsStanding(next).text);
    } catch (error) {
      if (toProblem(error).code === 'SETTINGS_CHANGED') {
        // Someone else saved first: show the policy as they left it.
        this.data.aiApps.reload();
        this.error.set(
          'Someone changed this meanwhile. The page shows it as it is now: make your change again.',
        );
      } else {
        this.error.set(problemMessage(error));
      }
    } finally {
      this.saving.set(false);
    }
  }
}
