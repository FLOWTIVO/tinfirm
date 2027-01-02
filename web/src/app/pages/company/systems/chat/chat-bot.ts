import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { form, FormField, maxLength, required, submit, validate } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideBot } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../../api/generated/api';
import {
  listServiceIdentities,
  removeChatBot,
  setChatBot,
} from '../../../../api/generated/functions';
import type { ExternalSystem, ServiceIdentity } from '../../../../api/generated/models';
import { problemMessage, toProblem } from '../../../../api/problem';
import { Notify } from '../../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../../shared/error-alert';
import { shownError } from '../../../../shared/forms';
import { FIELDS } from '../../../../shared/place/fields';
import { PANEL } from '../../../../shared/place/panel';
import { ROWS } from '../../../../shared/place/rows';
import { refusalReason } from '../../../../shared/token-hints';
import { SetupRow } from '../setup-row';
import { CHAT_SYSTEM_MESSAGES, chatPlatform } from './chat-words';

/** The bot's token as each platform calls it, and where its admin finds it (package 5, §5.1). */
export function botTokenHint(kind: ExternalSystem['kind']): {
  label: string;
  placeholder: string;
  hint: string;
} {
  return kind === 'TEAMS'
    ? {
        label: 'App password',
        placeholder: 'A client secret of the app',
        hint: 'A client secret of the Azure Bot’s Microsoft App ID (Certificates & secrets). Tinfirm asks Microsoft for a token with it before it keeps it.',
      }
    : {
        label: 'Bot token',
        placeholder: 'xoxb-…',
        hint: 'The app’s Bot User OAuth Token (OAuth & Permissions, after installing it). Tinfirm checks it with Slack before it keeps it; its workspace becomes the system’s.',
      };
}

/** The bot's holder: the service account that borrows the bot, an account of the company. */
export interface BotHolder {
  readonly id: string;
  readonly name: string;
}

/**
 * A chat system's bot (package 5, §3.2; CONVENTIONS §15.16; ADR-0072), a line of its Setup: an
 * account of the company on the system that a service account borrows, used only to receive and post
 * in the chat, never lent to a group, bound or used by a trigger. Set, replaced and removed only
 * here (`PUT`, `DELETE /systems/{id}/bot`); only the same service account replaces its token,
 * another one waits until the bot is removed. Without a bot, the chat's messages are verified and
 * dropped unanswered.
 */
@Component({
  selector: 'app-chat-bot',
  imports: [
    ConfirmDialog,
    ErrorAlert,
    FormField,
    RouterLink,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    SetupRow,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
  ],
  providers: [provideIcons({ lucideBot })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let s = system();
    <app-setup-row
      icon="lucideBot"
      name="Bot"
      data-testid="chat-bot"
      [attr.data-bot-set]="botSet()"
      [tone]="botSet() || !canManage() ? 'muted' : 'human'"
      [value]="
        botSet()
          ? 'Set, borrowed by ' + (holder()?.name ?? 'a service account')
          : 'Not set: what people write is dropped, unanswered'
      "
      [opens]="canManage() || botSet()"
      (picked)="openSet()"
    />

    <app-panel testId="bot-dialog" heading="The bot" [open]="setOpen()" (closed)="closeSet()">
      <div class="flex flex-col gap-4">
        <p class="text-sm text-pretty">
          The bot receives and answers in {{ platform() }}. Agents still act as the person who
          writes, never as the bot.
        </p>
        @if (botSet()) {
          <dl class="divide-y rounded-xl border px-3.5 py-1" data-testid="bot-details">
            <div app-fact name="Borrowed by" data-testid="bot-holder">
              @if (holder(); as h) {
                <a
                  class="text-primary font-semibold underline-offset-2 hover:underline"
                  [routerLink]="['/c', companyId(), 'service-identities', h.id]"
                  >{{ h.name }}</a
                >
              } @else {
                A service account
              }
            </div>
            @if (s.chat?.botCredentialName; as account) {
              <div app-fact name="Account" data-testid="bot-credential">{{ account }}</div>
            }
            <div
              app-fact
              data-testid="bot-identity"
              [name]="s.kind === 'TEAMS' ? 'Microsoft App ID' : 'Bot user'"
            >
              <span class="font-mono text-[0.8125rem] break-all">{{
                s.kind === 'TEAMS' ? s.chat?.appId : s.chat?.botUserId
              }}</span>
            </div>
            @if (s.kind === 'SLACK') {
              <div app-fact name="Workspace" data-testid="bot-workspace">
                {{ s.chat?.teamName ?? 'Not known yet' }}
                @if (s.chat?.teamId; as team) {
                  <code class="text-muted-foreground font-mono text-xs">{{ team }}</code>
                }
              </div>
            }
          </dl>
        }
        @if (canManage()) {
          <form id="bot-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
            <app-error-alert testId="bot-form-error" [message]="formError()" />
            @if (!botSet()) {
              <app-field
                name="Borrowed by"
                for="bot-principal"
                [hint]="
                  identitiesRes.hasValue() && !activeIdentities().length
                    ? ''
                    : 'A service account that borrows nothing else is best.'
                "
                [error]="principalError()"
              >
                <hlm-native-select
                  selectId="bot-principal"
                  [value]="model().principalId"
                  (valueChange)="setPrincipal($event)"
                >
                  <option value="" disabled>Choose a service account</option>
                  @for (identity of activeIdentities(); track identity.id) {
                    <option [value]="identity.id">{{ identity.name }}</option>
                  }
                </hlm-native-select>
                @if (identitiesRes.hasValue() && !activeIdentities().length) {
                  <p class="text-muted-foreground text-xs">
                    No active service account yet.
                    <a
                      class="text-primary font-semibold underline-offset-2 hover:underline"
                      [routerLink]="['/c', companyId(), 'service-identities']"
                      >Create one</a
                    >, such as svc-{{ s.kind === 'TEAMS' ? 'teams' : 'slack' }}-bot.
                  </p>
                }
              </app-field>
            }
            <app-field
              for="bot-token"
              [name]="botSet() ? 'New ' + hint().label.toLowerCase() : hint().label"
              [hint]="hint().hint + ' It is never shown again.'"
              [error]="shownError(botForm.token)"
            >
              <input
                hlmInput
                id="bot-token"
                type="password"
                class="font-mono"
                autocomplete="off"
                spellcheck="false"
                [placeholder]="
                  botSet() ? 'Stored. Paste a new one to replace it' : hint().placeholder
                "
                [formField]="botForm.token"
              />
            </app-field>
          </form>
          @if (botSet()) {
            <button
              hlmBtn
              variant="ghost"
              size="sm"
              type="button"
              class="text-destructive -ms-2.5 self-start max-md:h-11"
              data-testid="remove-bot"
              (click)="closeSet(); removing.ask(s)"
            >
              Remove the bot
            </button>
          }
        }
      </div>
      @if (canManage()) {
        <button
          panelFoot
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          (click)="closeSet()"
        >
          Cancel
        </button>
      }
      @if (canManage()) {
        <button
          panelFoot
          hlmBtn
          type="submit"
          form="bot-form"
          class="max-md:flex-1"
          data-testid="bot-save"
          [disabled]="botForm().submitting() || s.paused"
        >
          @if (botForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ botSet() ? 'Save' : 'Set the bot' }}
        </button>
      }
    </app-panel>

    <app-confirm-dialog
      confirmLabel="Remove the bot"
      confirmTestId="confirm-remove-bot"
      [open]="removing.open()"
      [heading]="'Remove the bot of ' + s.name + '?'"
      [busy]="removing.busy()"
      [error]="removing.error()"
      (confirm)="confirmRemove()"
      (closed)="removing.close()"
    >
      Its {{ tokenWord() }} is deleted. Until a bot is set again, what people write to Tinfirm in
      {{ platform() }} is checked and dropped, and never answered later. Open conversations stay,
      readable in the app.
    </app-confirm-dialog>
  `,
})
export class ChatBot {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** The bot was set, replaced or removed: the page reads the system again. */
  readonly changed = output<void>();

  protected readonly shownError = shownError;
  protected readonly botSet = computed(() => !!this.system().chat?.botSet);
  protected readonly platform = computed(() => chatPlatform(this.system().kind));
  protected readonly hint = computed(() => botTokenHint(this.system().kind));
  protected readonly tokenWord = computed(() =>
    this.system().kind === 'TEAMS' ? 'app password' : 'bot token',
  );

  /** The company's service accounts to pick the bot's from, while it has none. */
  protected readonly identitiesRes = resource({
    params: () => (this.canManage() && !this.botSet() ? this.companyId() : undefined),
    loader: ({ params: companyId }) =>
      this.api.invoke(listServiceIdentities, { companyId, limit: 200 }),
  });
  protected readonly activeIdentities = computed<readonly ServiceIdentity[]>(() =>
    (this.identitiesRes.hasValue() ? this.identitiesRes.value().items : []).filter(
      (identity) => identity.status === 'ACTIVE',
    ),
  );

  /** Who borrows the bot: the service account the system names, for whoever manages it. */
  protected readonly holder = computed<BotHolder | null>(() => {
    const chat = this.system().chat;
    return chat?.botPrincipalId
      ? { id: chat.botPrincipalId, name: chat.botPrincipalName ?? 'A service account' }
      : null;
  });

  // --- Set or replace -------------------------------------------------------------------------

  protected readonly setOpen = signal(false);
  protected readonly model = signal({ principalId: '', token: '' });
  protected readonly formError = signal<string | null>(null);
  protected readonly principalError = signal<string | null>(null);
  protected readonly botForm = form(this.model, (path) => {
    required(path.token, { message: 'Paste the token.' });
    validate(path.token, ({ value }) =>
      value() && !value().trim() ? { kind: 'blank', message: 'Paste the token.' } : undefined,
    );
    maxLength(path.token, 4000, { message: 'At most 4000 characters.' });
  });

  /** Opens the bot: what it is, and the form that sets it or replaces its token. */
  openSet(): void {
    this.model.set({ principalId: this.holder()?.id ?? '', token: '' });
    this.botForm().reset();
    this.formError.set(null);
    this.principalError.set(null);
    this.setOpen.set(true);
  }

  /** The token lives only in the dialog: it is dropped when the dialog closes. */
  protected closeSet(): void {
    this.setOpen.set(false);
    this.model.update((m) => ({ ...m, token: '' }));
  }

  protected setPrincipal(principalId: string | null | undefined): void {
    this.principalError.set(null);
    this.model.update((m) => ({ ...m, principalId: principalId ?? '' }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const principalId = this.model().principalId;
    this.formError.set(null);
    if (!principalId) {
      this.principalError.set(
        this.botSet()
          ? 'Tinfirm could not tell which service account borrows the bot. Reload the page.'
          : 'Choose the service account that borrows the bot.',
      );
      return;
    }
    void submit(this.botForm, async () => {
      try {
        const bot = await this.api.invoke(setChatBot, {
          companyId: this.companyId(),
          systemId: this.system().id,
          body: { principalId, token: this.model().token.trim() },
        });
        this.closeSet();
        this.changed.emit();
        this.notify.success(
          `The bot of ${this.system().name} is set`,
          bot.teamName ? `It answers in ${bot.teamName}.` : undefined,
        );
        return undefined;
      } catch (error) {
        this.formError.set(botProblemMessage(error));
        return undefined;
      }
    });
  }

  // --- Remove ---------------------------------------------------------------------------------

  protected readonly removing = new Confirmation<ExternalSystem>();

  protected async confirmRemove(): Promise<void> {
    const system = await this.removing.run(
      (system) =>
        this.api.invoke(removeChatBot, { companyId: this.companyId(), systemId: system.id }),
      CHAT_SYSTEM_MESSAGES,
    );
    if (!system) return;
    this.changed.emit();
    this.notify.success(`The bot of ${system.name} is removed`);
  }
}

/** A refused bot in the words of this card: the platform's own reason where it gave one. */
export function botProblemMessage(error: unknown): string {
  const problem = toProblem(error);
  if (problem.code === 'ACCOUNT_REFUSED') {
    const reason = refusalReason(problem.detail);
    return reason
      ? `The platform refused the token: ${reason.replace(/\.?$/, '.')}`
      : 'The platform refused the token. Check that it is the installed app’s, and current.';
  }
  return problemMessage(error, CHAT_SYSTEM_MESSAGES);
}
