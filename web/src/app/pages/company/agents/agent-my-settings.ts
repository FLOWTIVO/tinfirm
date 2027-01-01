import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import {
  lucideBrain,
  lucideBrainCircuit,
  lucideCircleDollarSign,
  lucideFolderGit2,
  lucideLibraryBig,
  lucidePlug,
  lucideScrollText,
  lucideServer,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import type { Agent } from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { mediaQuery, WIDE_SCREEN } from '../../../core/media-query';
import type { SettingsPart } from '../../../shared/agent-settings-form';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { gatewayModels, ownServers } from '../../../shared/gateway-models';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PANEL } from '../../../shared/place/panel';
import { Setting } from '../../../shared/place/rows';
import { type IndexItem, SectionIndex } from '../../../shared/place/section-index';
import { MY_SETTING_FORM, MySetting } from './my-setting';
import type { MySettings } from './my-settings';
import { settingsIndex } from './my-settings-view';

const NOT_USABLE = {
  AGENT_NOT_USABLE:
    'This agent is not shared with you, so you keep no settings of it. Ask its owner to share it with you or your group.',
};

/** The parts that a narrow screen opens as a screen of their own, and the page draws there. */
export const SCREEN_PARTS: ReadonlySet<SettingsPart> = new Set<SettingsPart>(['systems', 'memory']);

/**
 * My settings of an agent (plan §4.4): how it works for the reader alone. An index says how each
 * part stands in a line. From `lg` the open part is beside it, the model first; below that a part
 * opens over the page, and the two long ones as screens (`SCREEN_PARTS`). Each saves with its own
 * Save; a switch saves at once. "Back to defaults" asks first.
 */
@Component({
  selector: 'app-agent-my-settings',
  imports: [
    HlmButton,
    HlmSpinner,
    HlmSwitch,
    ConfirmDialog,
    ErrorState,
    ListSkeleton,
    MySetting,
    ...PANEL,
    SectionIndex,
    Setting,
  ],
  providers: [
    provideIcons({
      lucideBrain,
      lucideBrainCircuit,
      lucideCircleDollarSign,
      lucideFolderGit2,
      lucideLibraryBig,
      lucidePlug,
      lucideScrollText,
      lucideServer,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block lg:flex lg:min-h-full', 'data-testid': 'my-settings' },
  template: `
    @let m = mine();
    @if (m.loading()) {
      <app-list-skeleton class="block flex-1 p-4" [rows]="5" />
    } @else if (m.loadError(); as error) {
      <app-error-state
        class="block flex-1 p-4"
        heading="Couldn't load your settings"
        [error]="error"
        [messages]="notUsable"
        (retry)="m.retry()"
      />
    } @else if (m.draft(); as draft) {
      <div class="lg:w-58 lg:shrink-0 lg:border-e">
        <p
          class="text-muted-foreground border-b px-4 py-3.5 text-[0.8125rem] leading-[1.125rem] text-pretty lg:border-b-0 lg:pb-0"
        >
          How it works for you alone. It never lets it do more than its owner allowed.
          @if (!m.saved()?.stored) {
            <span data-testid="defaults-note">Nothing is saved yet: these are the defaults.</span>
          }
        </p>
        <app-section-index
          class="lg:w-full lg:border-e-0"
          label="My settings"
          [items]="index()"
          [current]="wide() ? shown() : null"
          (picked)="opened.emit($any($event))"
        />
        @if (!wide()) {
          <div app-setting name="Retry failed turns" class="border-y" [opens]="false">
            <span settingLead class="w-4.5 shrink-0"></span>
            <ng-container settingValue>When the model or a host was the cause</ng-container>
            <hlm-switch
              settingEnd
              data-testid="auto-retry-switch"
              aria-label="Retry failed turns"
              [checked]="draft.autoRetry"
              [disabled]="m.busy()"
              (checkedChange)="m.switch('retries', $event)"
            />
          </div>
        }
        <div class="ps-9.5 pe-4 py-2 lg:px-0 lg:pt-0">
          <button
            hlmBtn
            variant="ghost"
            type="button"
            class="text-muted-foreground px-2.5 max-lg:h-11 lg:ms-2.5"
            data-testid="reset-settings"
            [disabled]="m.busy() || !m.saved()?.stored"
            (click)="resetOpen.set(true)"
          >
            Back to defaults…
          </button>
        </div>
      </div>

      @if (wide()) {
        <section class="min-w-0 flex-1 pt-3.5" [attr.aria-label]="titleOf(shown())">
          <h2 class="px-5 text-base font-bold" data-testid="setting-title">
            {{ titleOf(shown()) }}
          </h2>
          <app-my-setting
            class="max-w-3xl"
            [companyId]="companyId()"
            [agent]="agent()"
            [mine]="m"
            [part]="shown()"
            [gateway]="gateway"
            [ownServers]="servers()"
            (save)="save()"
          />
          @if (!switches(shown())) {
            <div class="flex items-center gap-2.5 px-5 pt-1 pb-5">
              <button
                hlmBtn
                variant="outline"
                type="button"
                data-testid="cancel-settings"
                [disabled]="m.busy() || m.changed().size === 0"
                (click)="m.discard()"
              >
                Cancel
              </button>
              <button
                hlmBtn
                type="submit"
                data-testid="save-settings"
                [attr.form]="formId"
                [disabled]="m.busy() || m.changed().size === 0"
              >
                @if (m.busy()) {
                  <hlm-spinner aria-hidden="true" />
                }
                {{ saveLabel() }}
              </button>
            </div>
          }
        </section>
      } @else {
        <app-panel
          bare
          testId="setting-panel"
          [open]="!!panel()"
          [heading]="titleOf(panelPart())"
          (closed)="cancel()"
        >
          <app-my-setting
            [companyId]="companyId()"
            [agent]="agent()"
            [mine]="m"
            [part]="panelPart()"
            [gateway]="gateway"
            [ownServers]="servers()"
            (save)="save()"
          />
          <ng-container panelFoot>
            <button hlmBtn variant="outline" type="button" (click)="cancel()">Cancel</button>
            <button
              hlmBtn
              type="submit"
              class="max-md:flex-1"
              data-testid="save-settings"
              [attr.form]="formId"
              [disabled]="m.busy()"
            >
              @if (m.busy()) {
                <hlm-spinner aria-hidden="true" />
              }
              {{ saveLabel() }}
            </button>
          </ng-container>
        </app-panel>
      }
    }

    <app-confirm-dialog
      [open]="resetOpen()"
      heading="Back to the defaults?"
      confirmLabel="Back to defaults"
      [busy]="m.busy()"
      [error]="resetOpen() ? m.formError() : null"
      testId="reset-dialog"
      confirmTestId="confirm-reset"
      (confirm)="reset()"
      (closed)="resetOpen.set(false)"
    >
      Your model, effort, added instructions, default repositories and projects, every system and
      tool you narrowed and every skill you switched off go back to what {{ agent().name }}’s owner
      set, from each conversation’s next turn. New conversations start with the default runtime and
      payer. The version you accepted stays.
    </app-confirm-dialog>
  `,
})
export class AgentMySettings {
  private readonly caller = inject(CallerPrincipal);

  readonly companyId = input.required<string>();
  readonly agent = input.required<Agent>();
  readonly mine = input.required<MySettings>();
  /** The part its address names; none for the index alone. */
  readonly setting = input<SettingsPart | null>(null);
  /** Opens a part, or none. */
  readonly opened = output<SettingsPart | null>();

  protected readonly notUsable = NOT_USABLE;
  protected readonly formId = MY_SETTING_FORM;
  protected readonly wide = mediaQuery(WIDE_SCREEN);
  protected readonly resetOpen = signal(false);

  protected readonly gateway = gatewayModels();
  /** The reader's own MCP servers, with the tools each serves. */
  protected readonly servers = ownServers();

  protected readonly index = computed<IndexItem[]>(() => {
    const draft = this.mine().draft();
    if (!draft) return [];
    const items = settingsIndex(this.agent(), draft, this.mine().changed(), {
      subscriptions: this.caller.modelAccess()?.subscriptions ?? [],
      notes: this.mine().notes(),
      ownServers: new Map(this.servers().map((s) => [s.system.id, s.system.name])),
    });
    return this.wide()
      ? [
          ...items,
          { id: 'retries', name: 'Retry failed turns', value: draft.autoRetry ? 'On' : 'Off' },
        ]
      : items;
  });

  /** The part that shows beside the index, or over it. */
  protected readonly shown = computed<SettingsPart>(() => {
    const setting = this.setting();
    return setting && this.index().some((item) => item.id === setting) ? setting : 'model';
  });
  protected readonly panel = computed(() => {
    const setting = this.setting();
    return setting && !SCREEN_PARTS.has(setting) && setting !== 'retries' ? this.shown() : null;
  });
  /** Kept while the panel closes, so that its words do not change as it goes. */
  protected readonly panelPart = linkedSignal<SettingsPart | null, SettingsPart>({
    source: this.panel,
    computation: (now, before) => now ?? before?.value ?? 'model',
  });

  protected readonly saveLabel = computed(() => {
    const changed = this.mine().changed();
    const part = this.wide() ? this.shown() : this.panelPart();
    return [...changed].some((p) => p !== part) ? 'Save all changes' : 'Save';
  });

  protected titleOf(part: SettingsPart): string {
    return this.index().find((item) => item.id === part)?.name ?? '';
  }

  /** A part of a switch alone, which saves at once. */
  protected switches(part: SettingsPart): boolean {
    return part === 'memory' || part === 'retries';
  }

  protected cancel(): void {
    this.mine().discard();
    this.opened.emit(null);
  }

  protected async save(): Promise<void> {
    const mine = this.mine();
    if (this.wide()) {
      await mine.save(this.shown());
    } else if (mine.changed().size === 0 || (await mine.save(this.panelPart()))) {
      this.opened.emit(null);
    }
  }

  protected async reset(): Promise<void> {
    if (await this.mine().reset()) this.resetOpen.set(false);
  }
}
