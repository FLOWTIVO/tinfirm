import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import { putAiAppPolicy } from '../../../api/generated/functions';
import type { AiApp, AiAppPolicy, AiAppsShown } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorState } from '../../../shared/error-state';
import { Segmented } from '../../../shared/segmented';
import { Time } from '../../../shared/time';
import { SettingRow } from './setting-row';
import { SettingsData } from './settings-data';
import { UnsavedChangesBar } from './unsaved-changes-bar';

/** Every client that signs in with a personal access token, as the policy names them. */
export const TOKENS = 'personal-access-tokens';

const MAX_APPS = 50;

type Choosing = Exclude<AiAppsShown, 'NONE'>;

/** Who sees them, in the index's few words. */
export function aiAppsDetail(policy: AiAppPolicy | null | undefined): string {
  if (!policy) return '';
  const chosen = policy.apps.filter((app) => app.chosen).length;
  const levels = policy.restrictedToo ? 'Confidential and Restricted' : 'Confidential';
  if (policy.shown === 'NONE') return 'Confidential: shown to no app';
  if (policy.shown === 'CHOSEN') return `${levels}: ${chosen} ${chosen === 1 ? 'app' : 'apps'}`;
  return chosen === 0 ? `${levels}: every app` : `${levels}: all but ${chosen}`;
}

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
 * The settings' AI apps section (ADR-0131, decision 8): which of the AI apps that members connect
 * to Tinfirm are shown conversations above Standard. None by default; only the chosen ones; or
 * every app but the chosen ones. The list holds each app that members connected, each one the
 * company chose, and personal access tokens as one entry, since a token names no app. A change
 * waits in the unsaved-changes bar and holds from each app's next request on.
 */
@Component({
  selector: 'app-ai-apps-settings',
  imports: [
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmInput,
    HlmSkeleton,
    ErrorState,
    Segmented,
    SettingRow,
    Time,
    UnsavedChangesBar,
  ],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-5" data-testid="ai-apps">
      <p class="text-muted-foreground max-w-3xl px-1 text-sm text-pretty">
        Members can connect their own AI apps, such as Claude or ChatGPT, and an app then reads what
        its person may see in Tinfirm. Tinfirm can’t know which model an app uses, so Confidential
        and Restricted conversations are kept from apps until you allow it here.
      </p>
      @if (loading()) {
        <hlm-skeleton class="h-72 w-full rounded-xl" aria-busy="true" />
      } @else if (data.aiApps.error()) {
        <app-error-state
          [error]="data.aiApps.error()"
          heading="Couldn’t load the AI apps"
          (retry)="data.aiApps.reload()"
        />
      } @else {
        <section class="bg-card rounded-xl border" aria-labelledby="ai-apps-title">
          <div class="px-4 pt-4 pb-3.5 sm:px-5">
            <h2 id="ai-apps-title" class="text-base font-bold">
              Confidential conversations in AI apps
            </h2>
            <p class="text-muted-foreground mt-0.5 text-sm">
              An app that is shown them passes them to its own model, which nobody confirmed as
              private or self-hosted.
              @if (changedAt(); as at) {
                Last changed <app-time [value]="at" />{{ changedBy() ? ' by ' + changedBy() : '' }}.
              }
            </p>
          </div>
          <form id="ai-apps-form" novalidate (submit)="save($event)">
            <app-setting-row rowId="ai-apps-shown" label="Shown to">
              <span help
                >An app that isn’t shown a conversation lists it without its content, with a link to
                read it in Tinfirm.</span
              >
              <div
                class="flex flex-col gap-3"
                role="radiogroup"
                aria-labelledby="ai-apps-shown-label"
                aria-describedby="ai-apps-shown-help"
              >
                @for (choice of choices; track choice.value) {
                  <label class="flex items-start gap-2.5 text-sm">
                    <input
                      type="radio"
                      name="ai-apps-shown"
                      class="accent-primary mt-0.5 size-4 shrink-0"
                      [attr.data-choice]="choice.value"
                      [value]="choice.value"
                      [checked]="shown() === choice.value"
                      [disabled]="saving()"
                      (change)="shown.set(choice.value)"
                    />
                    <span class="flex flex-col">
                      <span class="font-medium">{{ choice.label }}</span>
                      @if (choice.help) {
                        <span class="text-muted-foreground text-xs text-pretty">{{
                          choice.help
                        }}</span>
                      }
                    </span>
                  </label>
                }
              </div>
            </app-setting-row>

            @if (choosing(); as mode) {
              <app-setting-row
                rowId="ai-apps-chosen"
                [label]="mode === 'CHOSEN' ? 'Apps that see them' : 'Apps that don’t'"
              >
                <span help
                  >The apps members connected. An app is known by its maker’s address, so another
                  program on a member’s own computer can pose as one that runs there.</span
                >
                <div
                  class="flex w-full flex-col gap-2.5"
                  role="group"
                  aria-labelledby="ai-apps-chosen-label"
                  aria-describedby="ai-apps-chosen-help"
                >
                  @for (app of apps(); track app.clientId) {
                    <label class="flex items-start gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        class="accent-primary mt-0.5 size-4 shrink-0"
                        [attr.data-app]="app.clientId"
                        [checked]="chosen().includes(app.clientId)"
                        [disabled]="saving()"
                        (change)="toggle(app.clientId, $any($event.target).checked)"
                      />
                      <span class="flex min-w-0 flex-col">
                        <span class="font-medium break-words">{{ app.name }}</span>
                        <span class="text-muted-foreground text-xs break-words">{{
                          about(app)
                        }}</span>
                      </span>
                    </label>
                  }
                </div>
                <div class="mt-2 flex w-full flex-col gap-1.5">
                  <label class="text-xs font-medium" for="ai-app-address"
                    >Add an app nobody connected yet</label
                  >
                  <div class="flex w-full gap-2 sm:max-w-lg">
                    <input
                      hlmInput
                      id="ai-app-address"
                      class="min-w-0 flex-1 font-mono text-xs"
                      placeholder="https://…"
                      autocomplete="off"
                      spellcheck="false"
                      aria-describedby="ai-app-address-help"
                      [value]="address()"
                      [disabled]="saving()"
                      [attr.aria-invalid]="!!addressError()"
                      (input)="typeAddress($any($event.target).value)"
                      (keydown.enter)="add($event)"
                    />
                    <button
                      hlmBtn
                      variant="outline"
                      type="button"
                      data-testid="ai-app-add"
                      [disabled]="saving() || !address().trim()"
                      (click)="add($event)"
                    >
                      Add
                    </button>
                  </div>
                  @if (addressError(); as message) {
                    <p class="text-destructive text-xs" role="alert" data-testid="ai-app-invalid">
                      {{ message }}
                    </p>
                  }
                  <p id="ai-app-address-help" class="text-muted-foreground text-xs text-pretty">
                    Its client ID: the address of the client metadata document its maker publishes.
                  </p>
                </div>
              </app-setting-row>

              <app-setting-row rowId="ai-apps-levels" label="Which conversations">
                <span help>Restricted ones otherwise go only to a self-hosted model.</span>
                <app-segmented
                  inputId="ai-apps-levels"
                  labelledBy="ai-apps-levels-label"
                  [options]="levels"
                  [value]="restrictedToo() ? 'both' : 'confidential'"
                  [disabled]="saving()"
                  (valueChange)="restrictedToo.set($event === 'both')"
                />
              </app-setting-row>
            }
          </form>
        </section>
        @if (error(); as message) {
          <div hlmAlert variant="destructive" data-testid="ai-apps-error">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>{{ message }}</p>
          </div>
        }
        @if (changes().length > 0) {
          <app-unsaved-changes-bar
            form="ai-apps-form"
            saveTestId="ai-apps-save"
            [changes]="changes()"
            [saving]="saving()"
            [blocked]="blocked()"
            (discard)="discard()"
          />
        }
      }
    </div>
  `,
})
export class AiAppsSettingsSection {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly choices: readonly { value: AiAppsShown; label: string; help?: string }[] = [
    { value: 'NONE', label: 'No app' },
    { value: 'CHOSEN', label: 'Only apps you choose' },
    {
      value: 'ALL_BUT_CHOSEN',
      label: 'Every app except those you choose',
      help: 'An app that a member connects later is shown them too.',
    },
  ];
  protected readonly levels = [
    { value: 'confidential', label: 'Confidential' },
    { value: 'both', label: 'Restricted too' },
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

  protected readonly address = signal('');
  protected readonly addressError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly changes = computed(() => {
    const saved = this.saved();
    if (!saved) return [];
    const changed: string[] = [];
    if (this.shown() !== saved.shown) changed.push('Shown to');
    if (this.choosing()) {
      const before = this.shown() === saved.shown ? this.chosenBefore() : [];
      if ([...this.chosen()].sort().join('\n') !== [...before].sort().join('\n')) {
        changed.push('Apps');
      }
      if (this.restrictedToo() !== saved.restrictedToo) changed.push('Which conversations');
    }
    return changed;
  });
  protected readonly blocked = computed(() => {
    if (this.shown() === 'CHOSEN' && this.chosen().length === 0) {
      return 'Choose at least one app first.';
    }
    return this.chosen().length > MAX_APPS ? `At most ${MAX_APPS} apps.` : null;
  });

  private shownBefore(): AiAppsShown {
    return this.saved()?.shown ?? 'NONE';
  }

  private chosenBefore(): readonly string[] {
    return (this.saved()?.apps ?? []).filter((app) => app.chosen).map((app) => app.clientId);
  }

  /** "claude.ai · 3 members", or what the entry of the tokens stands for. */
  protected about(app: AiApp): string {
    if (app.clientId === TOKENS) return 'Any client that signs in with a token, whatever it is';
    const members = app.members ?? 0;
    const connected =
      members === 0 ? 'nobody connected it' : members === 1 ? '1 member' : `${members} members`;
    return `${app.domain ?? app.clientId} · ${connected}`;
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
    this.typeAddress('');
  }

  protected discard(): void {
    const saved = this.saved();
    if (saved) this.data.aiApps.set({ ...saved });
    this.typeAddress('');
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
      this.typeAddress('');
      this.notify.success('AI apps saved', aiAppsDetail(next));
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
