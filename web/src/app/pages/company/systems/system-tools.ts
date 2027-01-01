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
  lucideCircleAlert,
  lucideCircleCheck,
  lucideEye,
  lucidePencilLine,
  lucidePlus,
  lucideRefreshCw,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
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
import { ListSkeleton } from '../../../shared/list-skeleton';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { matchesSearch, plural, withPeriod } from '../../../shared/words';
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
 * What the tools were read with, after the summary: the company's account, by the name the server
 * gives, the reader's own, or nothing.
 */
export function readWith(
  result: Pick<SystemToolRefresh, 'withAccount' | 'credentialId' | 'credentialName'>,
): string {
  if (result.credentialId) {
    return result.credentialName
      ? `Read with the account ${result.credentialName}.`
      : 'Read with one of the company’s accounts.';
  }
  return result.withAccount ? 'Read with your own account.' : 'Read without an account.';
}

/** What a refresh found, in a few words; `ok: false` keeps the tools as they were. */
export function refreshSummary(result: SystemToolRefresh): string {
  if (asksForCredential(result)) {
    return 'The server asks for an account, and there was none: you have none of your own on it, and the company has none that works. The tools stay as they were.';
  }
  if (!result.ok && result.credentialRequired) {
    return `The server refused the account it was read with: ${result.message ?? 'no reason given'}. Sign it in again, or store a new token. The tools stay as they were.`;
  }
  if (!result.ok) {
    return `Couldn't read the server's tools: ${result.message ?? 'no reason given'}. The tools stay as they were.`;
  }
  const parts: string[] = [];
  if (result.added.length) parts.push(`${plural(result.added.length, 'tool')} added`);
  if (result.removed.length) parts.push(`${plural(result.removed.length, 'tool')} removed`);
  const changes = parts.length ? parts.join(', ') : 'Nothing was added or removed';
  const lost = result.unconfirmed.length
    ? ` ${result.unconfirmed.join(', ')} changed (description, schema or hints), so ${result.unconfirmed.length === 1 ? 'its effect needs' : 'their effects need'} confirming again.`
    : '';
  return `${changes}.${lost}`;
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

/** The tools to confirm that show at once; a button shows the rest. */
const PENDING_SHOWN = 3;

/** From how many tools on a field finds one. */
const FIND_FROM = 10;

/**
 * A system's tools (the web plan §5, Systems), a row each: its name as a run calls it, and whether it
 * reads or writes; it opens with its description. A tracker's are Tinfirm's own, fixed, each with its
 * known effect. An MCP server's are its catalogue as it was last read: each tool counts as a write
 * until whoever manages the system says what it does (`UNKNOWN`, the one thing here waiting on a
 * person, so those come first, orange, with the two answers on the row), and each can be switched off
 * for every agent. Tinfirm reads the catalogue by itself (ADR-0134), and the section follows a read
 * that is due and says when the next one is, or what it lacks for it; Refresh reads it at once. New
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
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    HlmSwitch,
    CredentialDialog,
    ErrorState,
    ListSkeleton,
    Time,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
  ],
  providers: [
    provideIcons({
      lucideCircleAlert,
      lucideCircleCheck,
      lucideEye,
      lucidePencilLine,
      lucidePlus,
      lucideRefreshCw,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', 'data-testid': 'system-tools' },
  template: `
    @if (catalogue() && canManage() && !system().accountsRequired && pending().length) {
      <p class="border-b px-4 py-3 text-sm text-pretty @2xl:px-4.5" data-testid="tools-no-account">
        {{ system().name }} needs no account. Say here what each of its tools does.
      </p>
    }

    <div role="status" aria-live="polite" class="empty:hidden">
      @if (readError(); as reason) {
        <p
          class="flex items-start gap-2.5 border-b px-4 py-3 text-sm text-pretty @2xl:px-4.5"
          data-testid="tools-read-error"
        >
          <ng-icon
            name="lucideCircleAlert"
            class="text-destructive mt-1 shrink-0"
            aria-hidden="true"
          />
          <span class="min-w-0 wrap-anywhere"
            >Tinfirm couldn’t read the tools at its last try, so they stay as they were.
            {{ reason }}</span
          >
        </p>
      }
      @if (!refreshOpen() && refreshed()) {
        <div class="border-b px-4 py-3 @2xl:px-4.5">
          <ng-container *ngTemplateOutlet="outcome" />
        </div>
      }
    </div>

    @if (toolsRes.error() && !toolsRes.hasValue()) {
      <div class="p-4">
        <app-error-state
          [error]="toolsRes.error()"
          heading="Couldn't load the tools"
          (retry)="toolsRes.reload()"
        />
      </div>
    } @else if (toolsRes.isLoading() && !toolsRes.hasValue()) {
      <app-list-skeleton label="Loading the tools" />
    } @else if (tools().length === 0) {
      <div
        class="text-muted-foreground flex flex-col items-center gap-3 px-6 py-10 text-center text-sm text-pretty"
        data-testid="tools-empty"
      >
        <p class="max-w-[52ch]">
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
                    {{ system().name }} asks for an account. With one of the company’s, Tinfirm
                    reads its tools by itself; with
                    <a
                      class="text-foreground underline underline-offset-4"
                      [routerLink]="accountsLink()"
                      [fragment]="'system-' + system().id"
                      >your own account</a
                    >, when you open them here.
                  }
                  @case ('account') {
                    <a
                      class="text-foreground underline underline-offset-4"
                      data-testid="connect-account-for-tools"
                      [routerLink]="accountsLink()"
                      [fragment]="'system-' + system().id"
                      >Connect your account on it</a
                    >, and Tinfirm reads them with it by itself.
                  }
                  @default {
                    Read them once the server answers.
                  }
                }
              }
            }
          } @else {
            This kind of system has no tools of its own.
          }
        </p>
        @if (catalogue() && canManage() && !reading()) {
          <span class="flex flex-wrap justify-center gap-2">
            @if (notRead() === 'credential' && !asksForCredential(refreshed())) {
              <button
                hlmBtn
                type="button"
                data-testid="add-credential-for-tools"
                (click)="addOpen.set(true)"
              >
                <ng-icon name="lucidePlus" aria-hidden="true" />
                Add an account
              </button>
            }
            @if (notRead() !== 'paused') {
              <button
                hlmBtn
                variant="outline"
                type="button"
                data-testid="refresh-tools"
                (click)="openRefresh()"
              >
                <ng-icon name="lucideRefreshCw" aria-hidden="true" />
                Read them now
              </button>
            }
          </span>
        }
      </div>
    } @else {
      @if (tools().length > FIND_FROM) {
        <div class="border-b px-4 py-3 @2xl:px-4.5">
          <input
            hlmInput
            type="search"
            class="w-full"
            autocomplete="off"
            aria-label="Find a tool"
            placeholder="Find a tool"
            data-testid="tools-find"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
          />
        </div>
      }
      @if (pendingFound().length) {
        <app-row-group
          tone="human"
          data-testid="tools-pending"
          [heading]="pending().length + ' to confirm'"
        >
          <span
            groupAction
            class="text-muted-foreground text-xs font-normal max-sm:text-end"
            data-testid="tools-pending-note"
            >Until then they count as writes</span
          >
          @for (tool of pendingShown(); track tool.name) {
            <li
              class="flex flex-col gap-2 px-4 py-3 @2xl:px-4.5"
              [attr.data-testid]="'tool-' + tool.name"
              [attr.data-effect]="tool.effect"
              [attr.data-enabled]="tool.enabled"
            >
              <button
                type="button"
                class="hover:bg-accent/50 focus-visible:ring-ring/50 -mx-2 -my-1 flex flex-col rounded-lg px-2 py-1 text-start outline-none focus-visible:ring-3"
                data-testid="open-tool"
                (click)="openTool(tool)"
              >
                <code class="font-mono text-[0.84375rem] leading-5 wrap-anywhere">{{
                  tool.name
                }}</code>
                <span
                  class="text-muted-foreground line-clamp-2 text-[0.8125rem] leading-[1.125rem]"
                  data-testid="tool-says"
                >
                  {{ says(tool) ? period(says(tool)) : '' }}
                  @if (tool.confirmationLostAt; as changedAt) {
                    <span data-testid="tool-changed"
                      >Changed on the server <app-time [value]="changedAt" />.</span
                    >
                  } @else if (isNew(tool.name)) {
                    New.
                  }
                </span>
              </button>
              <span
                class="flex items-center gap-2"
                role="group"
                [attr.aria-label]="'What ' + tool.name + ' does'"
              >
                @for (choice of effectChoices; track choice.value) {
                  <button
                    hlmBtn
                    variant="outline"
                    type="button"
                    class="max-md:h-11 max-md:flex-1 md:h-8.5"
                    [id]="'tool-ask-' + choice.value + '-' + tool.name"
                    [attr.data-testid]="'confirm-' + choice.value"
                    [disabled]="busyTool() === tool.name"
                    (click)="confirm(tool, choice.value)"
                  >
                    <ng-icon aria-hidden="true" [name]="choice.icon" />
                    {{ choice.label }}
                  </button>
                }
                @if (busyTool() === tool.name) {
                  <hlm-spinner class="size-4 max-md:hidden" aria-hidden="true" />
                }
              </span>
            </li>
          }
          @if (pendingFound().length > pendingShown().length) {
            <li class="flex justify-center px-4 py-1">
              <button
                hlmBtn
                variant="ghost"
                type="button"
                data-testid="tools-pending-more"
                (click)="allPending.set(true)"
              >
                {{ pendingFound().length - pendingShown().length }} more
              </button>
            </li>
          }
        </app-row-group>
      }

      @for (group of groups(); track group.key) {
        <app-row-group [heading]="group.heading" [attr.data-testid]="'tools-' + group.key">
          @if (group.refreshes) {
            <button
              groupAction
              type="button"
              class="text-primary focus-visible:ring-ring/50 -my-2 rounded-md px-1 py-2 text-[0.8125rem] font-semibold outline-none hover:underline focus-visible:ring-3"
              data-testid="refresh-tools"
              (click)="openRefresh()"
            >
              Refresh
            </button>
          }
          @for (tool of group.tools; track tool.name) {
            <li
              class="flex items-center gap-3 pe-4 @2xl:pe-4.5"
              [attr.data-testid]="'tool-' + tool.name"
              [attr.data-effect]="tool.effect"
              [attr.data-enabled]="tool.enabled"
            >
              <button
                type="button"
                class="hover:bg-accent/50 focus-visible:ring-ring/50 flex min-h-13 min-w-0 flex-1 flex-col justify-center py-2 ps-4 text-start outline-none focus-visible:ring-3 focus-visible:ring-inset @2xl:ps-4.5"
                data-testid="open-tool"
                [class.text-muted-foreground]="!tool.enabled"
                [id]="'tool-row-' + tool.name"
                (click)="openTool(tool)"
              >
                <code class="truncate font-mono text-[0.84375rem] leading-5">{{ tool.name }}</code>
                <span class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]">
                  <span data-testid="tool-effect">{{ effectLabel(tool.effect) }}</span>
                  @if (says(tool); as text) {
                    · {{ text }}
                  }
                </span>
              </button>
              @if (!tool.fixed && canManage()) {
                <label class="sr-only" [for]="'tool-enabled-' + tool.name"
                  >Offer {{ tool.name }} to agents</label
                >
                <hlm-switch
                  #enabledSwitch
                  [inputId]="'tool-enabled-' + tool.name"
                  [checked]="tool.enabled"
                  [disabled]="busyTool() === tool.name"
                  (checkedChange)="setEnabled(tool, $event, enabledSwitch)"
                />
              } @else if (!tool.enabled) {
                <span class="text-muted-foreground text-[0.8125rem]">Off</span>
              }
            </li>
          }
        </app-row-group>
      }
      @if (!pendingFound().length && !groups().length) {
        <p
          class="text-muted-foreground px-4 py-8 text-center text-sm"
          data-testid="tools-none-found"
        >
          No tool has “{{ query() }}” in it.
        </p>
      }
    }

    @if (catalogue() && list(); as read) {
      <p
        class="text-muted-foreground flex items-start gap-2 border-t px-4 py-3 text-[0.8125rem] text-pretty empty:hidden @2xl:px-4.5"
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
                  The company has no working account on {{ system().name }} to read them with, so
                  your own reads them when you open them here, once a day.
                }
                @case ('credential') {
                  Tinfirm reads them by itself once the company has a working account on
                  {{ system().name }}.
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

    <ng-template #outcome>
      @if (refreshed(); as result) {
        <div
          class="flex items-start gap-2.5 text-sm text-pretty"
          data-testid="refresh-result"
          [attr.data-ok]="result.ok"
        >
          <ng-icon
            class="mt-1 shrink-0"
            aria-hidden="true"
            [name]="result.ok ? 'lucideCircleCheck' : 'lucideCircleAlert'"
            [class]="result.ok ? 'text-success' : 'text-destructive'"
          />
          <span class="flex min-w-0 flex-col items-start gap-2">
            <span class="wrap-anywhere">{{ refreshText(result) }}</span>
            @if (asksForCredential(result)) {
              @if (offersCredential()) {
                <span data-testid="tools-credential-required">
                  <button
                    hlmBtn
                    size="sm"
                    type="button"
                    class="max-sm:h-11"
                    data-testid="add-credential-for-tools"
                    (click)="refreshOpen.set(false); addOpen.set(true)"
                  >
                    <ng-icon name="lucidePlus" aria-hidden="true" />
                    Add an account
                  </button>
                </span>
              } @else if (system().personal) {
                <span class="text-muted-foreground" data-testid="tools-credential-required"
                  ><a
                    class="text-foreground underline underline-offset-4"
                    [routerLink]="accountsLink()"
                    [fragment]="'system-' + system().id"
                    >Connect your own account on it</a
                  >: the tools are then read with it.</span
                >
              }
            }
          </span>
        </div>
      }
    </ng-template>

    <app-panel
      heading="Read the tools again"
      testId="refresh-dialog"
      width="narrow"
      [open]="refreshOpen()"
      (closed)="refreshOpen.set(false)"
    >
      @if (refreshOpen()) {
        <div class="flex flex-col gap-4">
          @if (pickable().length > 1) {
            <app-field name="Read the tools with" for="tools-credential">
              <hlm-native-select
                selectId="tools-credential"
                data-testid="tools-credential"
                [value]="credentialId()"
                (valueChange)="credentialId.set($event ?? '')"
              >
                <option value="">The usual account</option>
                @for (c of pickable(); track c.id) {
                  <option [value]="c.id">{{ c.name }}{{ c.note }}</option>
                }
              </hlm-native-select>
            </app-field>
          }
          <p class="text-muted-foreground text-sm text-pretty">
            @if (pickable().length > 1) {
              The usual account is your own, else the company’s only working one, else none.
            } @else {
              With your own account on it, else the company’s only working one, else none.
            }
            @if (list()?.readAt; as at) {
              Last read <app-time [value]="at" />.
            }
          </p>
          <div role="status" aria-live="polite" class="bg-agent-soft rounded-xl p-3.5 empty:hidden">
            @if (refreshed()) {
              <ng-container *ngTemplateOutlet="outcome" />
            }
          </div>
        </div>
      }
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="refreshOpen.set(false)"
      >
        Close
      </button>
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="read-tools"
        [disabled]="refreshing()"
        (click)="refresh()"
      >
        @if (refreshing()) {
          <hlm-spinner aria-hidden="true" />
        }
        Read them
      </button>
    </app-panel>

    <app-panel
      testId="tool-dialog"
      [heading]="picked()?.name ?? 'Tool'"
      [open]="!!picked()"
      (closed)="pickedName.set(null)"
    >
      @if (picked(); as tool) {
        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-2">
            <p class="text-[0.9375rem] leading-[1.375rem] text-pretty wrap-anywhere">
              @if (tool.title) {
                <span class="block font-semibold">{{ tool.title }}</span>
              }
              {{ tool.description || 'It gives no description.' }}
            </p>
            <p class="text-muted-foreground text-[0.8125rem] text-pretty">
              In a run it is named
              <code class="text-foreground font-mono" data-testid="tool-run-name"
                >{{ system().handle }}_{{ tool.name }}</code
              >.
              @if (tool.confirmationLostAt; as changedAt) {
                It changed on the server <app-time [value]="changedAt" />, so say again what it
                does.
              }
              @if (!editable()) {
                {{ effectSentence(tool.effect) }}
                @if (!tool.enabled) {
                  It is off: no agent gets it.
                }
              }
            </p>
          </div>
          @if (editable()) {
            <fieldset class="flex flex-col gap-2.5">
              <legend class="sr-only">What {{ tool.name }} does</legend>
              @for (choice of effectChoices; track choice.value) {
                <app-option
                  framed
                  group="tool-effect"
                  [heading]="choice.ask"
                  [note]="
                    choice.means +
                    (tool.suggestedEffect === choice.value ? ' Its own hints say this.' : '')
                  "
                  [value]="choice.value"
                  [checked]="draftEffect() === choice.value"
                  [inputId]="'tool-effect-' + choice.value"
                  [testId]="'tool-effect-' + choice.value"
                  (picked)="draftEffect.set(choice.value)"
                />
              }
            </fieldset>
            @if (!hinted(tool) && suggestionOf(tool); as hint) {
              <p class="text-muted-foreground text-[0.8125rem]" data-testid="tool-suggestion">
                {{ hint }}
              </p>
            }
            <app-switch
              heading="Offer it to agents"
              note="Off: no agent gets it."
              inputId="tool-offered"
              testId="tool-offered"
              [checked]="draftEnabled()"
              (picked)="draftEnabled.set($event)"
            />
          }
        </div>
      }
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="pickedName.set(null)"
      >
        {{ editable() ? 'Cancel' : 'Close' }}
      </button>
      @if (editable()) {
        <button
          panelFoot
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="tool-save"
          [disabled]="busyTool() === picked()?.name"
          (click)="saveTool()"
        >
          Save
        </button>
      }
    </app-panel>

    @if (offersCredential()) {
      <app-credential-dialog
        [(open)]="addOpen"
        [companyId]="companyId()"
        [system]="system()"
        (saved)="onCredentialAdded($event)"
      />
    }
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
  protected readonly FIND_FROM = FIND_FROM;
  protected readonly period = withPeriod;

  protected readonly effectChoices: readonly {
    value: Exclude<ToolEffect, 'UNKNOWN'>;
    label: string;
    ask: string;
    means: string;
    icon: string;
  }[] = [
    {
      value: 'READ',
      label: 'Only reads',
      ask: 'It only reads',
      means: 'Agents call it without asking, where their settings say so.',
      icon: 'lucideEye',
    },
    {
      value: 'WRITE',
      label: 'Writes',
      ask: 'It writes',
      means:
        'Agents ask first where their settings say so. Where they may only read, they never call it.',
      icon: 'lucidePencilLine',
    },
  ];
  protected readonly catalogue = computed(
    () => systemKind(this.system().kind).tools === 'catalogue',
  );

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

  protected readonly query = signal('');
  private readonly found = (tool: SystemTool) =>
    matchesSearch(this.query(), [tool.name, tool.title, tool.description]);
  protected readonly pendingFound = computed(() => this.pending().filter(this.found));
  /** The reader asked for every tool to confirm. */
  protected readonly allPending = signal(false);
  protected readonly pendingShown = computed(() =>
    this.allPending() ? this.pendingFound() : this.pendingFound().slice(0, PENDING_SHOWN),
  );
  /** The rest: an MCP server's as one list, Tinfirm's own by what they do. */
  protected readonly groups = computed(() => {
    const found = this.rest().filter(this.found);
    const of = (key: string, heading: string, tools: readonly SystemTool[], refreshes = false) =>
      tools.length || refreshes ? [{ key, heading, tools, refreshes }] : [];
    if (!this.catalogue()) {
      const reads = found.filter((tool) => tool.effect === 'READ');
      const writes = found.filter((tool) => tool.effect !== 'READ');
      return [
        ...of('reads', `${reads.length} read`, reads),
        ...of('writes', `${writes.length} write`, writes),
      ];
    }
    if (!this.canManage()) return of('all', plural(found.length, 'tool'), found);
    return of('confirmed', `${found.length} confirmed`, found, !this.query());
  });

  // --- One tool -----------------------------------------------------------------------------------

  protected readonly pickedName = signal<string | null>(null);
  protected readonly picked = computed(
    () => this.tools().find((tool) => tool.name === this.pickedName()) ?? null,
  );
  protected readonly editable = computed(
    () => !!this.picked() && !this.picked()?.fixed && this.canManage(),
  );
  protected readonly draftEffect = signal<ToolEffect>('UNKNOWN');
  protected readonly draftEnabled = signal(true);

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
  protected readonly refreshOpen = signal(false);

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

  protected openRefresh(): void {
    this.refreshed.set(null);
    this.refreshOpen.set(true);
  }

  protected openTool(tool: SystemTool): void {
    this.draftEffect.set(tool.effect);
    this.draftEnabled.set(tool.enabled);
    this.pickedName.set(tool.name);
  }

  /** What was said about the tool that is open: only what changed is sent. */
  protected async saveTool(): Promise<void> {
    const tool = this.picked();
    if (!tool) return;
    const effect = this.draftEffect();
    const enabled = this.draftEnabled();
    const body = {
      ...(effect !== tool.effect && effect !== 'UNKNOWN' ? { effect } : {}),
      ...(enabled !== tool.enabled ? { enabled } : {}),
    };
    if (!Object.keys(body).length || (await this.change(tool, body))) this.pickedName.set(null);
  }

  protected refreshText(result: SystemToolRefresh): string {
    const summary = refreshSummary(result);
    return asksForCredential(result) ? summary : `${summary} ${readWith(result)}`;
  }

  /** Whether the tool's own hints say what it does: one of the two choices then says so. */
  protected hinted(tool: SystemTool): boolean {
    return tool.suggestedEffect === 'READ' || tool.suggestedEffect === 'WRITE';
  }

  protected suggestionOf(tool: SystemTool): string | null {
    return suggestion(tool);
  }

  protected isNew(name: string): boolean {
    return newAtRefresh(name, this.refreshed());
  }

  /** A tool's line under its name: its title, else the first of its description. */
  protected says(tool: SystemTool): string {
    return tool.title || tool.description?.split('\n')[0] || '';
  }

  protected effectSentence(effect: ToolEffect): string {
    switch (effect) {
      case 'READ':
        return 'It only reads.';
      case 'WRITE':
        return 'It writes.';
      default:
        return 'Nobody said yet whether it writes, so it counts as a write.';
    }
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
      'Its tools are read with it now. Lend it to groups and service accounts under Accounts.',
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
    // Where the focus goes once the tool leaves those to confirm: the next one of them.
    const pending = this.pendingFound();
    const next = pending[pending.indexOf(tool) + 1] ?? pending[pending.indexOf(tool) - 1];
    await this.change(tool, { effect }, () => {
      this.notify.success(
        `${tool.name} ${effect === 'READ' ? 'only reads' : 'writes'}`,
        this.effectChoices.find((choice) => choice.value === effect)?.means,
      );
      const focus = next ? `tool-ask-READ-${next.name}` : `tool-row-${tool.name}`;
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
