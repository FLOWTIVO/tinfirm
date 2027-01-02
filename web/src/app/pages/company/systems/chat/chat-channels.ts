import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideHash, lucideLock } from '@ng-icons/lucide';
import { HlmInput } from '@spartan-ng/helm/input';
import { Api } from '../../../../api/generated/api';
import { listChatChannels } from '../../../../api/generated/functions';
import type { ChatChannel, ExternalSystem } from '../../../../api/generated/models';
import { ErrorState } from '../../../../shared/error-state';
import { ListSkeleton } from '../../../../shared/list-skeleton';
import { ROWS } from '../../../../shared/place/rows';
import { chatPlatform } from './chat-words';

/** What a channel is, where it is not a public one of the platform, and why no trigger may go there. */
export function channelState(channel: ChatChannel): { kind: string; note: string | null } {
  const kind =
    channel.kind === 'PRIVATE' ? 'Private' : channel.kind === 'SHARED' ? 'Shared' : 'Public';
  if (channel.archived) return { kind, note: 'Archived: no trigger answers here' };
  if (channel.kind === 'SHARED') {
    return { kind, note: 'Shared with another organisation: no trigger answers here' };
  }
  if (!channel.available) return { kind, note: 'The bot may not write here' };
  return { kind, note: null };
}

interface Group {
  readonly heading: string;
  readonly id: 'answered' | 'silent' | 'closed';
  readonly channels: readonly ChatChannel[];
}

/**
 * The channels a chat system's bot is in (package 5b, §5.7; `GET /systems/{id}/chat/channels`):
 * public ones, and private ones the reader is in; first those where a trigger answers, with the
 * triggers the reader sees, the default marked; then those with none yet, and those where none may.
 * Triggers are made in the trigger editor; this only shows where they answer.
 */
@Component({
  selector: 'app-chat-channels',
  imports: [ErrorState, HlmInput, ListSkeleton, RouterLink, ...ROWS],
  providers: [provideIcons({ lucideHash, lucideLock })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'chat-channels' },
  template: `
    @if (items().length > 7 || query()) {
      <div class="px-4 pt-3 pb-2 @2xl:px-4.5">
        <input
          hlmInput
          type="search"
          class="w-full"
          autocomplete="off"
          aria-label="Find a channel"
          placeholder="Find a channel"
          data-testid="channel-query"
          [value]="query()"
          (input)="onQuery($any($event.target).value)"
        />
      </div>
    }
    @if (channels.isLoading() && !channels.hasValue()) {
      <app-list-skeleton class="block p-4" [rows]="4" />
    } @else if (channels.error() && !channels.hasValue()) {
      <app-error-state
        class="block p-4"
        heading="Couldn't read the channels"
        [error]="channels.error()"
        (retry)="channels.reload()"
      />
    } @else if (items().length === 0) {
      <p class="text-muted-foreground px-4 py-6 text-sm text-pretty" data-testid="channels-empty">
        @if (query()) {
          No channel of the bot's matches "{{ query() }}".
        } @else if (!system().chat?.botSet) {
          The bot is in no channel: set the bot first.
        } @else {
          The bot is in no channel yet. Invite it to one in {{ platform() }}; until then it answers
          direct messages only.
        }
      </p>
    } @else {
      @for (group of groups(); track group.id) {
        <app-row-group [heading]="group.heading" [attr.data-testid]="'channels-' + group.id">
          @for (channel of group.channels; track channel.channelId) {
            @let name = channel.name ?? channel.channelId;
            @let state = stateOf(channel);
            <li
              data-testid="channel"
              [attr.data-channel]="channel.channelId"
              [attr.data-available]="channel.available && !channel.archived"
            >
              @if (channel.triggers.length === 1 && !state.note) {
                @let only = channel.triggers[0];
                <a
                  app-row
                  stacked
                  data-testid="channel-trigger"
                  [heading]="name"
                  [routerLink]="['/c', companyId(), 'triggers', only.triggerId]"
                >
                  <app-tile
                    rowLead
                    [icon]="channel.kind === 'PRIVATE' ? 'lucideLock' : 'lucideHash'"
                  />
                  <span rowNote>{{ only.name }}{{ only.default ? ', default' : '' }}</span>
                </a>
              } @else {
                <div app-row stacked [heading]="name" [off]="group.id === 'closed'">
                  <app-tile
                    rowLead
                    [icon]="channel.kind === 'PRIVATE' ? 'lucideLock' : 'lucideHash'"
                    [off]="group.id === 'closed'"
                  />
                  <span rowNote class="whitespace-normal!">
                    @if (state.note && channel.triggers.length) {
                      <span data-testid="channel-note">{{ state.note }}</span>, though set on
                    }
                    @for (trigger of channel.triggers; track trigger.triggerId) {
                      <a
                        class="text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                        data-testid="channel-trigger"
                        [routerLink]="['/c', companyId(), 'triggers', trigger.triggerId]"
                        >{{ trigger.name }}</a>{{ trigger.default ? ' (default)' : ''
                      }}{{ $last ? '' : ', ' }}
                    } @empty {
                      <span data-testid="channel-note">{{
                        state.note ??
                          (channel.hasDefault
                            ? 'Has a default trigger you do not see'
                            : 'No trigger: a mention gets a hint')
                      }}</span>
                    }
                  </span>
                </div>
              }
            </li>
          }
        </app-row-group>
      }
      <p class="text-muted-foreground border-t px-4 py-3 text-xs text-pretty @2xl:px-4.5">
        A trigger answers mentions of the bot in its channels. Invite the bot to a channel in
        {{ platform() }} to add it here.
      </p>
    }
  `,
})
export class ChatChannels {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** How many channels the bot is in, once read without a query: the page's tab shows it. */
  readonly count = output<number>();

  protected readonly platform = computed(() => chatPlatform(this.system().kind));
  protected readonly query = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Read only once the system has a bot: the server reads Slack's list at most once a minute per
   * system, so a read before the bot would leave the list empty for that minute after it is set.
   */
  protected readonly channels = resource({
    params: () =>
      this.system().chat?.botSet
        ? {
            companyId: this.companyId(),
            systemId: this.system().id,
            query: this.query().trim() || undefined,
          }
        : undefined,
    loader: ({ params }) =>
      this.api.invoke(listChatChannels, {
        companyId: params.companyId,
        systemId: params.systemId,
        query: params.query,
      }),
  });
  protected readonly items = computed(() =>
    this.channels.hasValue() ? this.channels.value().items : [],
  );

  protected readonly groups = computed<readonly Group[]>(() => {
    const closed = (c: ChatChannel) => !!channelState(c).note;
    const answered = (c: ChatChannel) => !closed(c) && (c.triggers.length > 0 || c.hasDefault);
    const items = this.items();
    const groups: Group[] = [
      { id: 'answered', heading: 'A trigger answers here', channels: items.filter(answered) },
      {
        id: 'silent',
        heading: 'The bot is here, no trigger',
        channels: items.filter((c) => !answered(c) && !closed(c)),
      },
      { id: 'closed', heading: 'No trigger may answer here', channels: items.filter(closed) },
    ];
    return groups.filter((group) => group.channels.length > 0);
  });

  constructor() {
    effect(() => {
      if (!this.channels.hasValue() || this.query().trim()) return;
      const count = this.items().length;
      untracked(() => this.count.emit(count));
    });
  }

  protected stateOf(channel: ChatChannel) {
    return channelState(channel);
  }

  /** The platform is asked on every read, so the query waits for the typing to pause. */
  protected onQuery(value: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.query.set(value), 300);
  }
}
