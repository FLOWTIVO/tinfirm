import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronDown,
  lucideChevronRight,
  lucideCircleAlert,
  lucideCircleCheck,
  lucideEye,
  lucideKeyRound,
  lucidePencil,
  lucidePlus,
  lucideRefreshCw,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import {
  listMyAccounts,
  listSystemTools,
  refreshSystemTools,
  updateSystemTool,
} from '../../../api/generated/functions';
import type {
  ExternalSystem,
  SystemCredential,
  SystemTool,
  SystemToolList,
  SystemToolRefresh,
  ToolEffect,
} from '../../../api/generated/models';
import { toProblem } from '../../../api/problem';
import { sameParams } from '../../../core/paged-resource';
import { Notify } from '../../../core/notify';
import { pollWhileVisible } from '../../../core/polling';
import { ErrorState } from '../../../shared/error-state';
import { plural } from '../../../shared/labels';
import { Time } from '../../../shared/time';
import { CredentialDialog } from './credential-dialog';
import { credentialState, holdsCredentials } from './credential-labels';
import { systemKind } from './system-kinds';

/** Messages of a refresh or a tool's change, in this section's words. */
export const TOOL_MESSAGES: Record<string, string> = {
  SYSTEM_KIND_INVALID: 'Tinfirm’s own tools of a tracker are fixed; only an MCP server’s change.',
  'status:403': 'Only owners and admins can change the company’s systems.',
};

/**
 * Whether the server asked for a credential none was given for (`credentialRequired` without
 * `withAccount`): it was reached, and whoever manages it adds a credential and reads it again.
 */
export function asksForCredential(
  result: Pick<SystemToolRefresh, 'credentialRequired' | 'withAccount'> | null,
): boolean {
  return !!result?.credentialRequired && !result.withAccount;
}

/**
 * What the tools were read with, after the summary: the credential, by the name the server gives,
 * the reader's own account, or nothing.
 */
export function readWith(
  result: Pick<SystemToolRefresh, 'withAccount' | 'credentialId' | 'credentialName'>,
): string {
  if (result.credentialId) {
    return result.credentialName
      ? `Read with the credential ${result.credentialName}.`
      : 'Read with one of its credentials.';
  }
  return result.withAccount ? 'Read with your own account.' : 'Read without an account.';
}

/** What a refresh found, in one sentence; `ok: false` keeps the catalogue as it was. */
export function refreshSummary(result: SystemToolRefresh): string {
  if (asksForCredential(result)) {
    return 'The server asks for a credential, and none was given: you hold no account of your own on it, and it has no working credential to read it with. The catalogue stays as it was.';
  }
  if (!result.ok && result.credentialRequired) {
    return `The server refused the account it was read with: ${result.message ?? 'no reason given'}. Sign it in again, or store a new token. The catalogue stays as it was.`;
  }
  if (!result.ok) {
    return `Couldn't read the server's tools: ${result.message ?? 'no reason given'}. The catalogue stays as it was.`;
  }
  const parts: string[] = [];
  if (result.added.length) parts.push(`${plural(result.added.length, 'tool')} added`);
  if (result.removed.length) parts.push(`${plural(result.removed.length, 'tool')} removed`);
  const changes = parts.length ? parts.join(', ') : 'Nothing was added or removed';
  const lost = result.unconfirmed.length
    ? ` ${result.unconfirmed.join(', ')} changed (description, schema or hints), so ${result.unconfirmed.length === 1 ? 'its effect needs' : 'their effects need'} confirming again.`
    : '';
  return `Read the tools again. ${changes}.${lost}`;
}

/** What the hints suggest, as a short phrase; null without hints or where the effect is known. */
export function suggestion(tool: Pick<SystemTool, 'effect' | 'suggestedEffect'>): string | null {
  if (tool.effect !== 'UNKNOWN') return null;
  switch (tool.suggestedEffect) {
    case 'READ':
      return 'Its hints say it only reads.';
    case 'WRITE':
      return 'Its hints say it writes.';
    default:
      return 'It sends no hints.';
  }
}

/** Whether the last refresh here found the tool: it is new, so nobody confirmed it yet. */
export function newAtRefresh(
  name: string,
  refreshed: Pick<SystemToolRefresh, 'ok' | 'added'> | null,
): boolean {
  return !!refreshed?.ok && refreshed.added.includes(name);
}

/** The tools to confirm: first those that were confirmed and changed on the server since (ADR-0134). */
export function toConfirmFirst(tools: readonly SystemTool[]): SystemTool[] {
  const pending = tools.filter((tool) => tool.effect === 'UNKNOWN');
  return [
    ...pending.filter((tool) => tool.confirmationLostAt),
    ...pending.filter((tool) => !tool.confirmationLostAt),
  ];
}

/** How often the list is read while Tinfirm reads the server's tools, and how many times at most: a minute. */
const POLL_MS = 3000;
const POLLS = 20;

/** The age at which whoever manages the server reads the tools with their own account on opening them. */
const OWN_READ_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Why Tinfirm does not read an MCP server's tools by itself (`nextReadAt` null, ADR-0134), as far as
 * whoever manages it can tell: it is paused, or it asks for an account. `own`: the company holds no
 * working credential on it, but the reader has an account of their own, which reads them when the
 * reader opens them here. Null when it does read them, or when there is no telling (the operator
 * switched the reads off, or the accounts are not known).
 */
export type NotRead = 'paused' | 'credential' | 'account' | 'own' | null;

export function whyNotRead(
  system: Pick<ExternalSystem, 'paused' | 'personal' | 'accountsRequired'>,
  list: Pick<SystemToolList, 'nextReadAt'> | null,
  known: {
    /** The company's credentials on it; null while unknown. */
    readonly credentials: readonly Pick<SystemCredential, 'bot' | 'enabled' | 'status'>[] | null;
    /** Whether the reader's own account on it works; null while unknown. */
    readonly own: boolean | null;
  },
): NotRead {
  if (!list || list.nextReadAt) return null;
  if (system.paused) return 'paused';
  if (!system.accountsRequired || known.own === null) return null;
  if (system.personal) return known.own ? null : 'account';
  if (!known.credentials || known.credentials.some(usable)) return null;
  return known.own ? 'own' : 'credential';
}

/** A credential Tinfirm can read a server's tools with: not a chat's bot, enabled, and working. */
function usable(credential: Pick<SystemCredential, 'bot' | 'enabled' | 'status'>): boolean {
  return !credential.bot && credential.enabled && credential.status === 'OK';
}

/** How many tools there are, and how many wait to be confirmed: the page's tab says both. */
export interface ToolsSummary {
  readonly count: number;
  readonly toConfirm: number;
}

/**
 * A system's tools (the web plan §5, Systems), one compact row each: its name as a run calls it, its
 * label and whether it reads or writes, its description on expand. A tracker's are Tinfirm's own,
 * fixed, each with its known effect. An MCP server's are its catalogue as it was last read: each tool
 * counts as a write until whoever manages the system says what it does (`UNKNOWN`, the one thing here
 * waiting on a person, so those come first, orange, under "To confirm"), and each can be switched off
 * for every agent. Tinfirm reads the catalogue by itself (ADR-0134), and the section follows a read
 * that is due and says when the next one is, or what it lacks for it; a refresh reads it at once. New
 * tools come unconfirmed, and a tool whose description, schema or hints changed loses its
 * confirmation (security review, row 13): it comes first, and says when it changed.
 */
@Component({
  selector: 'app-system-tools',
  imports: [
    NgTemplateOutlet,
    NgIcon,
    RouterLink,
    HlmButton,
    HlmNativeSelectImports,
    HlmSpinner,
    HlmSwitch,
    CredentialDialog,
    ErrorState,
    Time,
  ],
  providers: [
    provideIcons({
      lucideChevronDown,
      lucideChevronRight,
      lucideCircleAlert,
      lucideCircleCheck,
      lucideEye,
      lucideKeyRound,
      lucidePencil,
      lucidePlus,
      lucideRefreshCw,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      class="bg-card overflow-hidden rounded-xl border"
      aria-labelledby="tools-title"
      data-testid="system-tools"
    >
      <div class="flex flex-wrap items-start gap-3 px-4 py-4 sm:px-5 sm:pt-5">
        <div class="flex min-w-0 flex-1 basis-72 flex-col gap-0.5">
          <h2 id="tools-title" class="flex flex-wrap items-center gap-2 text-base font-bold">
            Tools
            @if (tools().length) {
              <span class="text-muted-foreground font-mono text-xs font-medium">{{
                tools().length
              }}</span>
            }
            @if (toConfirm() > 0) {
              <span
                class="inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold"
                [class]="
                  canManage() ? 'bg-human-soft text-human' : 'bg-muted text-muted-foreground'
                "
                data-testid="tools-to-confirm"
                >{{ toConfirm() }} to confirm</span
              >
            }
          </h2>
          <p class="text-muted-foreground text-sm text-pretty">
            @if (catalogue()) {
              What the server lists. An unconfirmed tool counts as a write everywhere, so agents ask
              before every call to it. The token stays with Tinfirm; agents never see it. In a run
              they are named
            } @else {
              Tinfirm's own tools for {{ kindLabel() }}, each with what it does. An agent gets the
              ones its definition names; in a run they are named
            }
            <code class="text-foreground font-mono text-[0.8125rem]" data-testid="tools-handle"
              >{{ system().handle }}_…</code
            >.
          </p>
          @if (catalogue() && list(); as read) {
            <p
              class="text-muted-foreground mt-1 flex items-start gap-2 text-[0.8125rem] text-pretty"
              role="status"
              data-testid="tools-read"
            >
              @if (reading()) {
                <hlm-spinner class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>Tinfirm is reading the tools from the server…</span>
              } @else {
                <span>
                  @if (read.readAt) {
                    Last read <app-time [value]="read.readAt" />.
                  } @else if (read.readPending || read.nextReadAt || notRead() === 'own') {
                    Not read yet.
                  }
                  @if (read.readPending) {
                    Tinfirm reads them {{ read.readAt ? 'again' : '' }} shortly.
                  } @else if (read.nextReadAt) {
                    Tinfirm reads them {{ read.readAt ? 'again' : '' }} by itself
                    <app-time [value]="read.nextReadAt" />.
                  } @else if (read.readAt || notRead() === 'own') {
                    @switch (notRead()) {
                      @case ('paused') {
                        They are read again once it is resumed.
                      }
                      @case ('own') {
                        {{ system().name }} has no working credential to read them with, so your own
                        account reads them when you open them here, once a day.
                      }
                      @case ('credential') {
                        Tinfirm reads them by itself once {{ system().name }} has a working
                        credential.
                      }
                      @case ('account') {
                        Tinfirm reads them by itself once your account on it works.
                      }
                    }
                  }
                </span>
              }
            </p>
          }
        </div>
        @if (catalogue() && canManage()) {
          <div class="flex flex-wrap items-center gap-2">
            @if (pickable().length > 1) {
              <label class="sr-only" for="tools-credential">Read the tools with</label>
              <hlm-native-select
                size="sm"
                class="w-full sm:w-56"
                selectId="tools-credential"
                data-testid="tools-credential"
                [value]="credentialId()"
                (valueChange)="credentialId.set($event ?? '')"
              >
                <option value="" [title]="defaultTitle">With the usual account</option>
                @for (c of pickable(); track c.id) {
                  <option [value]="c.id">With {{ c.name }}{{ c.note }}</option>
                }
              </hlm-native-select>
            }
            <button
              hlmBtn
              variant="outline"
              size="sm"
              class="max-sm:h-11"
              type="button"
              data-testid="refresh-tools"
              [disabled]="refreshing()"
              (click)="refresh()"
            >
              @if (refreshing()) {
                <hlm-spinner aria-hidden="true" />
              } @else {
                <ng-icon name="lucideRefreshCw" aria-hidden="true" />
              }
              Refresh tools
            </button>
          </div>
        }
      </div>

      <div role="status" aria-live="polite" class="empty:hidden">
        @if (readError(); as reason) {
          <p
            class="bg-muted/50 flex items-start gap-2.5 border-t px-4 py-2.5 text-[0.8125rem] text-pretty sm:px-5"
            data-testid="tools-read-error"
          >
            <ng-icon
              name="lucideCircleAlert"
              class="text-destructive mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <span class="min-w-0 break-words"
              >Tinfirm couldn’t read the tools at its last try, so they stay as they were.
              {{ reason }}</span
            >
          </p>
        }
        @if (refreshed(); as result) {
          <p
            class="bg-muted/50 flex items-start gap-2.5 border-t px-4 py-2.5 text-[0.8125rem] text-pretty sm:px-5"
            data-testid="refresh-result"
            [attr.data-ok]="result.ok"
          >
            <ng-icon
              [name]="result.ok ? 'lucideCircleCheck' : 'lucideCircleAlert'"
              class="mt-0.5 shrink-0"
              [class]="result.ok ? 'text-success' : 'text-destructive'"
              aria-hidden="true"
            />
            <span class="flex min-w-0 flex-col gap-2">
              <span>{{ refreshText(result) }}</span>
              @if (asksForCredential(result)) {
                @if (offersCredential()) {
                  <span
                    class="flex flex-wrap items-center gap-2"
                    data-testid="tools-credential-required"
                  >
                    <span class="text-muted-foreground"
                      >Add one here, and the tools are read with it at once.</span
                    >
                    <button
                      hlmBtn
                      size="sm"
                      type="button"
                      class="max-sm:h-11"
                      data-testid="add-credential-for-tools"
                      (click)="addOpen.set(true)"
                    >
                      <ng-icon name="lucidePlus" aria-hidden="true" />
                      Add a credential
                    </button>
                  </span>
                } @else if (system().personal) {
                  <span class="text-muted-foreground" data-testid="tools-credential-required"
                    ><a
                      class="text-foreground underline underline-offset-4"
                      [routerLink]="accountsLink()"
                      [queryParams]="{ tab: 'systems' }"
                      [fragment]="'system-' + system().id"
                      >Connect your own account on it</a
                    >
                    under Accounts: the tools are then read with it.</span
                  >
                }
              }
            </span>
          </p>
        }
      </div>

      @if (toolsRes.error() && !toolsRes.hasValue()) {
        <div class="px-4 pb-4 sm:px-5">
          <app-error-state
            [error]="toolsRes.error()"
            heading="Couldn't load the tools"
            (retry)="toolsRes.reload()"
          />
        </div>
      } @else if (toolsRes.isLoading() && !toolsRes.hasValue()) {
        <p class="text-muted-foreground border-t px-4 py-4 text-sm sm:px-5" role="status">
          Loading the tools…
        </p>
      } @else if (tools().length === 0) {
        <p
          class="text-muted-foreground mx-4 mb-4 rounded-lg border border-dashed px-3 py-4 text-center text-sm sm:mx-5 sm:mb-5"
          data-testid="tools-empty"
        >
          @if (catalogue()) {
            @if (reading()) {
              Its tools appear here in a moment.
            } @else if (list()?.readAt) {
              The server lists no tools.
            } @else {
              No tools read yet.
              @if (canManage()) {
                @switch (notRead()) {
                  @case ('paused') {
                    Tinfirm reads them once {{ system().name }} is resumed.
                  }
                  @case ('credential') {
                    {{ system().name }} asks for an account. With a credential of the company’s,
                    Tinfirm reads its tools by itself; with
                    <a
                      class="text-foreground underline underline-offset-4"
                      [routerLink]="accountsLink()"
                      [queryParams]="{ tab: 'systems' }"
                      [fragment]="'system-' + system().id"
                      >your own account</a
                    >, when you open them here.
                    @if (!asksForCredential(refreshed())) {
                      <button
                        hlmBtn
                        variant="outline"
                        size="sm"
                        type="button"
                        class="mx-auto mt-3 flex w-fit max-sm:h-11"
                        data-testid="add-credential-for-tools"
                        (click)="addOpen.set(true)"
                      >
                        <ng-icon name="lucidePlus" aria-hidden="true" />
                        Add a credential
                      </button>
                    }
                  }
                  @case ('account') {
                    <a
                      class="text-foreground underline underline-offset-4"
                      data-testid="connect-account-for-tools"
                      [routerLink]="accountsLink()"
                      [queryParams]="{ tab: 'systems' }"
                      [fragment]="'system-' + system().id"
                      >Connect your account on it</a
                    >, and Tinfirm reads them with it by itself.
                  }
                  @default {
                    Refresh them once the server answers.
                  }
                }
              }
            }
          } @else {
            This kind of system has no tools of its own.
          }
        </p>
      } @else {
        @if (pending().length) {
          <div
            class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t px-4 pt-4 pb-2.5 sm:px-5"
          >
            <h3 class="text-sm font-bold" id="tools-pending-title">
              To confirm
              <span class="text-human font-mono font-medium">{{ pending().length }}</span>
            </h3>
            <span class="text-muted-foreground text-[0.8125rem]"
              >Say whether each tool only reads or also writes.</span
            >
          </div>
          <ul aria-labelledby="tools-pending-title">
            @for (tool of pending(); track tool.name) {
              @let open = isOpen(tool.name);
              @let busy = busyTool() === tool.name;
              <li
                class="border-t"
                [attr.data-testid]="'tool-' + tool.name"
                [attr.data-effect]="tool.effect"
                [attr.data-enabled]="tool.enabled"
              >
                <div
                  class="flex min-h-15 flex-wrap items-center gap-x-3 gap-y-2 py-2.5 ps-4 pe-3 sm:ps-5 sm:pe-4"
                >
                  <span class="flex min-w-0 flex-1 basis-72 flex-col">
                    <span class="flex min-w-0 flex-wrap items-baseline gap-x-3">
                      <code class="font-mono text-[0.8125rem] font-medium break-all">{{
                        tool.name
                      }}</code>
                      @if (tool.title) {
                        <span class="text-sm font-semibold">{{ tool.title }}</span>
                      }
                    </span>
                    <span class="text-muted-foreground text-xs text-pretty">
                      <span class="text-human font-semibold" data-testid="tool-effect"
                        >Counts as a write until you say</span
                      >
                      @if (tool.confirmationLostAt; as changedAt) {
                        ·
                        <span data-testid="tool-changed"
                          >Changed on the server <app-time [value]="changedAt" />, so it needs
                          confirming again</span
                        >
                      } @else if (isNew(tool.name)) {
                        · New at the last refresh
                      }
                      · <span data-testid="tool-suggestion">{{ suggestionOf(tool) }}</span>
                    </span>
                  </span>
                  <button
                    hlmBtn
                    variant="outline"
                    size="sm"
                    type="button"
                    class="border-human/40 bg-human-soft text-human hover:border-human hover:bg-human-soft hover:text-human aria-expanded:bg-human-soft aria-expanded:text-human max-sm:h-11"
                    data-testid="confirm-effect"
                    [id]="'tool-ask-' + tool.name"
                    [attr.aria-expanded]="open"
                    [attr.aria-controls]="'tool-choices-' + tool.name"
                    (click)="toggle(tool.name)"
                  >
                    Reads or writes?
                    <ng-icon
                      name="lucideChevronDown"
                      class="transition-transform motion-reduce:transition-none"
                      [class.rotate-180]="open"
                      aria-hidden="true"
                    />
                  </button>
                  <ng-container
                    *ngTemplateOutlet="offered; context: { $implicit: tool, busy: busy }"
                  />
                </div>
                @if (open) {
                  <div
                    class="border-human mx-4 mb-4 rounded-xl border p-3.5 sm:mx-5"
                    [id]="'tool-choices-' + tool.name"
                  >
                    @if (tool.description) {
                      <p class="text-muted-foreground text-[0.8125rem] text-pretty">
                        {{ tool.description }}
                      </p>
                    }
                    <p class="mt-3 mb-2 text-sm font-semibold first:mt-0">
                      What does <code class="font-mono text-[0.8125rem]">{{ tool.name }}</code> do?
                    </p>
                    <div
                      class="grid gap-2 sm:grid-cols-2"
                      role="group"
                      [attr.aria-label]="'What ' + tool.name + ' does'"
                    >
                      @for (choice of effectChoices; track choice.value) {
                        <button
                          type="button"
                          class="bg-card hover:bg-accent focus-visible:ring-ring/50 flex min-h-11 flex-col items-start gap-1 rounded-[10px] border px-3.5 py-3 text-start outline-none focus-visible:ring-3 disabled:opacity-50"
                          [attr.data-testid]="'confirm-' + choice.value"
                          [disabled]="busy"
                          (click)="confirm(tool, choice.value)"
                        >
                          <span class="flex flex-wrap items-center gap-2 text-sm font-semibold">
                            <ng-icon [name]="choice.icon" size="14" aria-hidden="true" />
                            {{ choice.ask }}
                            @if (tool.suggestedEffect === choice.value) {
                              <span
                                class="text-muted-foreground inline-flex h-5 items-center rounded-full border px-2 text-[0.6875rem] font-semibold"
                                >Its hints say so</span
                              >
                            }
                          </span>
                          <span class="text-muted-foreground text-xs text-pretty">{{
                            choice.means
                          }}</span>
                        </button>
                      }
                    </div>
                  </div>
                }
              </li>
            }
          </ul>
        } @else if (catalogue() && canManage()) {
          <p
            class="flex items-center gap-2.5 border-t px-4 py-3.5 text-sm sm:px-5"
            data-testid="tools-all-confirmed"
          >
            <ng-icon name="lucideCircleCheck" class="text-success" aria-hidden="true" />
            Every tool’s effect is confirmed.
          </p>
        }

        @if (catalogue() && canManage() && rest().length) {
          <div
            class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t px-4 pt-4 pb-2.5 sm:px-5"
          >
            <h3 class="text-sm font-bold" id="tools-confirmed-title">
              Confirmed
              <span class="text-muted-foreground font-mono font-medium">{{ rest().length }}</span>
            </h3>
            <span class="text-muted-foreground text-[0.8125rem]"
              >Offered: an agent whose definition names it gets it. Off: no agent gets it.</span
            >
          </div>
        }
        <ul [attr.aria-labelledby]="restTitle()">
          @for (tool of rest(); track tool.name) {
            @let open = isOpen(tool.name);
            @let busy = busyTool() === tool.name;
            @let editable = !tool.fixed && canManage();
            <li
              class="border-t"
              [attr.data-testid]="'tool-' + tool.name"
              [attr.data-effect]="tool.effect"
              [attr.data-enabled]="tool.enabled"
            >
              <div class="flex items-center gap-2 pe-3 sm:pe-4">
                <button
                  type="button"
                  class="hover:bg-muted/50 focus-visible:ring-ring/50 flex min-h-13 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 py-2 ps-4 pe-2 text-start outline-none focus-visible:ring-3 focus-visible:ring-inset sm:ps-5"
                  [class.text-muted-foreground]="!tool.enabled"
                  [id]="'tool-row-' + tool.name"
                  [attr.aria-expanded]="open"
                  [attr.aria-controls]="'tool-details-' + tool.name"
                  (click)="toggle(tool.name)"
                >
                  <ng-icon
                    name="lucideChevronRight"
                    class="text-muted-foreground shrink-0 transition-transform motion-reduce:transition-none"
                    [class.rotate-90]="open"
                    aria-hidden="true"
                  />
                  <code class="shrink-0 font-mono text-[0.8125rem] font-medium break-all sm:w-52">{{
                    tool.name
                  }}</code>
                  @if (tool.title) {
                    <span class="min-w-0 flex-1 basis-40 text-sm font-semibold">{{
                      tool.title
                    }}</span>
                  }
                </button>
                <span
                  class="bg-card text-muted-foreground inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap"
                  data-testid="tool-effect"
                >
                  @if (tool.effect === 'READ') {
                    <ng-icon name="lucideEye" size="12" aria-hidden="true" />
                  } @else {
                    <ng-icon name="lucidePencil" size="12" aria-hidden="true" />
                  }
                  {{ effectLabel(tool.effect) }}
                </span>
                @if (editable) {
                  <ng-container
                    *ngTemplateOutlet="offered; context: { $implicit: tool, busy: busy }"
                  />
                } @else if (!tool.enabled) {
                  <span
                    class="bg-muted text-muted-foreground inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold"
                    >Off</span
                  >
                }
              </div>
              @if (open) {
                <div
                  class="flex flex-wrap items-center gap-x-6 gap-y-2.5 ps-11 pe-4 pb-3.5 sm:ps-12 sm:pe-5"
                  [id]="'tool-details-' + tool.name"
                >
                  <p
                    class="text-muted-foreground max-w-[72ch] min-w-0 flex-1 basis-80 text-[0.8125rem] text-pretty"
                  >
                    {{ tool.description || 'It gives no description.' }}
                  </p>
                  @if (editable) {
                    <div
                      class="bg-muted inline-flex shrink-0 rounded-full p-[3px]"
                      role="group"
                      [attr.aria-label]="'What ' + tool.name + ' does'"
                    >
                      @for (choice of effectChoices; track choice.value) {
                        <button
                          type="button"
                          class="text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground focus-visible:ring-ring/50 h-7 rounded-full px-3 text-xs font-semibold outline-none focus-visible:ring-3 disabled:opacity-50 aria-pressed:shadow-[0_1px_3px_rgb(0_0_0/0.08)] max-sm:h-9"
                          [attr.aria-pressed]="tool.effect === choice.value"
                          [attr.data-testid]="'confirm-' + choice.value"
                          [disabled]="busy"
                          (click)="confirm(tool, choice.value)"
                        >
                          {{ choice.label }}
                        </button>
                      }
                    </div>
                  }
                </div>
              }
            </li>
          }
        </ul>
      }
    </section>

    @if (offersCredential()) {
      <app-credential-dialog
        [(open)]="addOpen"
        [companyId]="companyId()"
        [system]="system()"
        (saved)="onCredentialAdded($event)"
      />
    }

    <ng-template #offered let-tool let-busy="busy">
      <span class="flex shrink-0 items-center gap-2">
        @if (busy) {
          <hlm-spinner class="size-4" aria-hidden="true" />
        }
        <label
          class="text-muted-foreground w-[3.6em] text-end text-xs font-semibold"
          [for]="'tool-enabled-' + tool.name"
          >{{ tool.enabled ? 'Offered' : 'Off'
          }}<span class="sr-only"> : offer {{ tool.name }} to agents</span></label
        >
        <hlm-switch
          #enabledSwitch
          size="sm"
          [inputId]="'tool-enabled-' + tool.name"
          [checked]="tool.enabled"
          [disabled]="busy"
          (checkedChange)="setEnabled(tool, $event, enabledSwitch)"
        />
      </span>
    </ng-template>
  `,
})
export class SystemTools {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** Whoever manages the system: OWNER and ADMIN, or a personal server's owner. */
  readonly canManage = input(false);
  /** The system's credentials, as its credentials section read them (OWNER, ADMIN); null until then. */
  readonly credentials = input<readonly SystemCredential[] | null>(null);
  /** The section is on screen: its page keeps it rendered behind another tab. */
  readonly shown = input(true);
  /** How many tools, and how many to confirm, once read: the page's tab shows them. */
  readonly summary = output<ToolsSummary>();
  /** A credential added here, when the server asked for one: the page reads them again. */
  readonly credentialAdded = output<SystemCredential>();
  /** The server's tools were read, by Tinfirm or by a refresh here: its status may have changed. */
  readonly catalogueRead = output<void>();

  protected readonly asksForCredential = asksForCredential;
  protected readonly defaultTitle = 'Your own account, else the only working credential, else none';

  protected readonly effectChoices: readonly {
    value: Exclude<ToolEffect, 'UNKNOWN'>;
    label: string;
    ask: string;
    means: string;
    icon: string;
  }[] = [
    {
      value: 'READ',
      label: 'Reads',
      ask: 'It only reads',
      means: 'Agents may run it without asking, where their definition says so.',
      icon: 'lucideEye',
    },
    {
      value: 'WRITE',
      label: 'Writes',
      ask: 'It writes',
      means: 'It counts as a write: a read-only grant never calls it.',
      icon: 'lucidePencil',
    },
  ];
  protected readonly catalogue = computed(
    () => systemKind(this.system().kind).tools === 'catalogue',
  );
  protected readonly kindLabel = computed(() => systemKind(this.system().kind).label);

  private readonly key = computed(
    () => ({ companyId: this.companyId(), systemId: this.system().id }),
    { equal: sameParams },
  );
  protected readonly toolsRes = resource({
    params: () => this.key(),
    loader: ({ params }) => this.api.invoke(listSystemTools, params),
  });
  protected readonly list = computed<SystemToolList | null>(() =>
    this.toolsRes.hasValue() ? this.toolsRes.value() : null,
  );
  protected readonly tools = linkedSignal<readonly SystemTool[]>(() => this.list()?.items ?? []);
  protected readonly toConfirm = computed(
    () => this.tools().filter((tool) => tool.effect === 'UNKNOWN').length,
  );
  /** The tools whoever manages the server is to confirm, first; for anyone else none are. */
  protected readonly pending = computed(() =>
    this.catalogue() && this.canManage() ? toConfirmFirst(this.tools()) : [],
  );
  protected readonly rest = computed(() => {
    const pending = new Set(this.pending());
    return this.tools().filter((tool) => !pending.has(tool));
  });

  /** What names the list of the rest: "Confirmed" beside those to confirm, else the section. */
  protected readonly restTitle = computed(() =>
    this.catalogue() && this.canManage() && this.rest().length
      ? 'tools-confirmed-title'
      : 'tools-title',
  );

  /** A company system's credentials are added here too; a personal server holds none. */
  protected readonly offersCredential = computed(
    () => this.canManage() && holdsCredentials(this.system()),
  );
  /** The credentials to read the tools with, when there is a choice: not the bot's. */
  protected readonly pickable = computed(() =>
    this.offersCredential()
      ? (this.credentials() ?? [])
          .filter((c) => !c.bot)
          .map((c) => {
            const state = credentialState(c);
            return {
              id: c.id,
              name: c.name,
              note: state.tone === 'success' ? '' : ` (${state.label.toLowerCase()})`,
            };
          })
      : [],
  );
  /** The credential the next refresh names; empty: the server's choice. */
  protected readonly credentialId = linkedSignal<readonly { id: string }[], string>({
    source: this.pickable,
    computation: (pickable, previous) => {
      const kept = previous?.value ?? '';
      return pickable.some((c) => c.id === kept) ? kept : '';
    },
  });
  protected readonly addOpen = signal(false);

  protected readonly refreshing = signal(false);
  protected readonly refreshed = signal<SystemToolRefresh | null>(null);
  protected readonly busyTool = signal<string | null>(null);
  private readonly opened = signal<ReadonlySet<string>>(new Set());

  // --- Tinfirm's own reads (ADR-0134) -----------------------------------------------------------

  /** How often the list was read again while a read is due, for this system as it is now. */
  private readonly polls = linkedSignal<string, number>({
    source: computed(() => this.readBy()),
    computation: () => 0,
  });
  /** Tinfirm reads the server now, or within seconds: the list is read again until it has. */
  protected readonly reading = computed(
    () => !!this.list()?.readPending && this.polls() < POLLS && !this.refreshing(),
  );

  /**
   * What decides whether and with what Tinfirm reads the server: its endpoint, a pause, its accounts
   * and the credentials that work. The list is read again when one changes.
   */
  private readonly readBy = computed(() => {
    const s = this.system();
    const credentials = this.credentials()?.filter(usable) ?? null;
    return JSON.stringify([
      s.id,
      s.baseUrl,
      s.network?.key ?? null,
      !!s.paused,
      s.accountsRequired,
      credentials?.map((c) => c.id) ?? null,
    ]);
  });

  /** Whether the reader has a working account of their own there: asked only where it tells something. */
  private readonly ownRes = resource({
    params: () => {
      const list = this.list();
      const s = this.system();
      return this.catalogue() &&
        this.canManage() &&
        !!list &&
        !list.nextReadAt &&
        !s.paused &&
        s.accountsRequired
        ? this.key()
        : undefined;
    },
    loader: async ({ params }) => {
      const mine = await this.api.invoke(listMyAccounts, { companyId: params.companyId });
      return mine.items.some(
        (item) => item.system.id === params.systemId && item.account?.status === 'OK',
      );
    },
  });
  protected readonly notRead = computed(() =>
    this.catalogue() && this.canManage()
      ? whyNotRead(this.system(), this.list(), {
          credentials: this.credentials(),
          own: this.ownRes.hasValue() ? this.ownRes.value() : null,
        })
      : null,
  );
  /** Why Tinfirm's last read failed, for whoever can help; a refresh here has its own answer. */
  protected readonly readError = computed(() => {
    const reason = this.canManage() ? this.list()?.readError : null;
    return reason && !this.reading() && !this.refreshing() && !this.refreshed()
      ? reason.replace(/[.!?]?$/, '.')
      : null;
  });
  protected readonly accountsLink = computed(() => ['/c', this.companyId(), 'accounts']);

  constructor() {
    effect(() => {
      if (!this.toolsRes.hasValue()) return;
      const summary = { count: this.tools().length, toConfirm: this.toConfirm() };
      untracked(() => this.summary.emit(summary));
    });

    pollWhileVisible(() => {
      if (!this.reading() || this.toolsRes.isLoading() || this.busyTool()) return;
      this.polls.update((polls) => polls + 1);
      this.toolsRes.reload();
    }, POLL_MS);

    // A read that was due is over: the page shows the system as it left it.
    let pending: string | null = null;
    effect(() => {
      const list = this.list();
      const id = this.system().id;
      if (!list) return;
      const over = pending === id && !list.readPending;
      pending = list.readPending ? id : null;
      if (over) untracked(() => this.catalogueRead.emit());
    });

    // Changed on this page, the system may be due to be read at once.
    let before: { id: string; readBy: string } | null = null;
    effect(() => {
      const now = { id: this.system().id, readBy: this.readBy() };
      // Until the credentials are read, there is nothing to compare with.
      if (this.canManage() && holdsCredentials(this.system()) && !this.credentials()) return;
      const changed = before?.id === now.id && before.readBy !== now.readBy;
      before = now;
      if (changed && untracked(this.catalogue)) untracked(() => this.toolsRes.reload());
    });

    // With no credential of the company's, the tools are read as their reader, who opened them.
    let asked: string | null = null;
    effect(() => {
      const id = this.system().id;
      if (!this.shown() || this.notRead() !== 'own' || asked === id) return;
      const readAt = this.list()?.readAt;
      if (readAt && Date.now() - Date.parse(readAt) < OWN_READ_AGE_MS) return;
      asked = id;
      untracked(() => void this.refresh('', { quiet: true }));
    });
  }

  protected isOpen(name: string): boolean {
    return this.opened().has(name);
  }

  protected toggle(name: string): void {
    this.opened.update((opened) => {
      const next = new Set(opened);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }

  protected refreshText(result: SystemToolRefresh): string {
    const summary = refreshSummary(result);
    return asksForCredential(result) ? summary : `${summary} ${readWith(result)}`;
  }

  protected suggestionOf(tool: SystemTool): string | null {
    return suggestion(tool);
  }

  protected isNew(name: string): boolean {
    return newAtRefresh(name, this.refreshed());
  }

  protected effectLabel(effect: ToolEffect): string {
    switch (effect) {
      case 'READ':
        return 'Reads';
      case 'WRITE':
        return 'Writes';
      default:
        return 'Counts as a write';
    }
  }

  /** A credential the server asked for is added: the page reads them again, and the tools too. */
  protected onCredentialAdded(credential: SystemCredential): void {
    this.credentialAdded.emit(credential);
    this.notify.success(
      `${credential.name} is added to ${this.system().name}`,
      'Its tools are read with it now. Lend it to groups and service accounts under Overview.',
    );
    void this.readWithAdded(credential.id);
  }

  /** Tinfirm reads the tools with a new credential by itself; where it does not, a refresh does. */
  private async readWithAdded(credentialId: string): Promise<void> {
    this.refreshed.set(null);
    try {
      const list = await this.api.invoke(listSystemTools, this.key());
      if (list.readPending) {
        this.toolsRes.set(list);
        return;
      }
    } catch {
      // The refresh says what is wrong.
    }
    await this.refresh(credentialId);
  }

  /**
   * Reads the tools now, with the credential named, else as the server chooses. `quiet`: nobody
   * pressed for it, so one refused, such as within a minute of another, is not reported.
   */
  protected async refresh(
    credentialId: string = this.credentialId(),
    options: { readonly quiet?: boolean } = {},
  ): Promise<void> {
    if (this.refreshing()) return;
    this.refreshing.set(true);
    this.refreshed.set(null);
    try {
      const result = await this.api.invoke(refreshSystemTools, {
        ...this.key(),
        ...(credentialId ? { credentialId } : {}),
      });
      this.refreshed.set(result);
      this.toolsRes.reload();
      this.catalogueRead.emit();
    } catch (error) {
      if (options.quiet) return;
      const problem = toProblem(error);
      this.notify.error("Couldn't read the tools", error, {
        ...TOOL_MESSAGES,
        // How long to wait is in the answer; "too many attempts" is not what happened.
        ...(problem.status === 429 && problem.detail ? { RATE_LIMITED: problem.detail } : {}),
      });
    } finally {
      this.refreshing.set(false);
    }
  }

  protected async confirm(tool: SystemTool, effect: Exclude<ToolEffect, 'UNKNOWN'>): Promise<void> {
    const wasPending = tool.effect === 'UNKNOWN';
    // Where the focus goes once a confirmed tool leaves "To confirm": the next one to confirm.
    const pending = this.pending();
    const next = pending[pending.indexOf(tool) + 1] ?? pending[pending.indexOf(tool) - 1];
    await this.change(tool, { effect }, () => {
      this.notify.success(
        `${tool.name} ${effect === 'READ' ? 'reads' : 'writes'}`,
        effect === 'READ'
          ? 'Agents may run it without asking where their definition says so.'
          : 'It counts as a write: a grant that is read-only never calls it.',
      );
      if (!wasPending) return;
      this.opened.update((opened) => {
        const rest = new Set(opened);
        rest.delete(tool.name);
        return rest;
      });
      const focus = next ? `tool-ask-${next.name}` : `tool-row-${tool.name}`;
      afterNextRender(() => this.document.getElementById(focus)?.focus(), {
        injector: this.injector,
      });
    });
  }

  protected async setEnabled(
    tool: SystemTool,
    enabled: boolean,
    toggle?: { readonly checked: { set(value: boolean): void } },
  ): Promise<void> {
    if (enabled === tool.enabled) return;
    const ok = await this.change(tool, { enabled });
    // A refused change shows what the server holds again.
    if (!ok) toggle?.checked.set(tool.enabled);
  }

  private async change(
    tool: SystemTool,
    body: { effect?: Exclude<ToolEffect, 'UNKNOWN'>; enabled?: boolean },
    done?: () => void,
  ): Promise<boolean> {
    if (this.busyTool()) return false;
    this.busyTool.set(tool.name);
    try {
      const updated = await this.api.invoke(updateSystemTool, {
        ...this.key(),
        toolName: tool.name,
        body,
      });
      this.tools.update((tools) => tools.map((t) => (t.name === updated.name ? updated : t)));
      done?.();
      return true;
    } catch (error) {
      this.notify.error(`Couldn't change ${tool.name}`, error, TOOL_MESSAGES);
      return false;
    } finally {
      this.busyTool.set(null);
    }
  }
}
