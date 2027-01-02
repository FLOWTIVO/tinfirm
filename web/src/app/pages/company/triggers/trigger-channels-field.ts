import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  resource,
} from '@angular/core';
import { Api } from '../../../api/generated/api';
import { listChatChannels } from '../../../api/generated/functions';
import type { ChatChannel } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Option } from '../../../shared/place/fields';
import { type DraftChannel, MAX_CHANNELS } from './trigger-draft';

const KIND_LABELS: Record<ChatChannel['kind'], string> = {
  PUBLIC: 'Public channel',
  PRIVATE: 'Private channel',
  SHARED: 'Shared with another organisation',
};

/**
 * A channel trigger's channels (package 5b, CONVENTIONS §15.17): the channels the chat's bot is in
 * (`listChatChannels`, private ones only to their members), each picked or not, and which of the
 * picked ones it answers by default, when a mention names no agent's handle. A channel the bot
 * cannot use, or whose default another trigger already is, says so and offers nothing.
 */
@Component({
  selector: 'app-trigger-channels-field',
  imports: [ListSkeleton, Option],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5', 'data-testid': 'trigger-channels' },
  template: `
    <span class="text-[0.8125rem] font-semibold" id="trigger-channels-label">Channels</span>
    @if (channels.isLoading() && !channels.hasValue()) {
      <app-list-skeleton [rows]="2" />
    } @else if (channels.error()) {
      <p class="text-destructive text-sm" role="alert">{{ error() }}</p>
    } @else if (list().length === 0) {
      <p class="text-muted-foreground text-sm" data-testid="no-channels">
        The bot is in no channel you can see. Invite it to a channel first.
      </p>
    } @else {
      <ul
        class="flex flex-col divide-y rounded-[14px] border"
        aria-labelledby="trigger-channels-label"
      >
        @for (c of list(); track c.channelId) {
          @let picked = pickedOf(c.channelId);
          <li class="px-3.5 py-1" [attr.data-channel]="c.channelId">
            <app-option
              many
              [heading]="'#' + (c.name ?? c.channelId)"
              [note]="noteOf(c)"
              [checked]="!!picked"
              [disabled]="!c.available && !picked"
              (picked)="toggle(c, $event)"
            >
              @if (picked) {
                <app-option
                  many
                  class="ms-7.5"
                  heading="Its default: any mention of the bot starts it"
                  [checked]="picked.default"
                  [disabled]="c.hasDefault && !picked.default"
                  (picked)="setDefault(c.channelId, $event)"
                />
              }
            </app-option>
          </li>
        }
      </ul>
      <p class="text-muted-foreground text-xs text-pretty">
        @if (draft().length >= max) {
          At most {{ max }} channels.
        }
        A mention of the agent’s handle starts it, and it answers in the thread. A channel is
        missing? You must be in it, and the bot too: invite it first.
      </p>
    }
  `,
})
export class TriggerChannelsField {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly systemId = input.required<string>();
  /** An admin edits for the author: the channels the author sees. */
  readonly authorPrincipalId = input<string | null>(null);
  readonly draft = model.required<readonly DraftChannel[]>();

  protected readonly max = MAX_CHANNELS;

  protected readonly channels = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId
        ? {
            companyId,
            systemId: this.systemId(),
            authorPrincipalId: this.authorPrincipalId() ?? undefined,
          }
        : undefined;
    },
    loader: ({ params }) => this.api.invoke(listChatChannels, params),
  });
  protected readonly list = computed(() =>
    this.channels.hasValue() ? (this.channels.value()?.items ?? []) : [],
  );
  protected readonly error = computed(() => problemMessage(this.channels.error()));

  /** "Public channel · its default is Sort incoming bugs". */
  protected noteOf(c: ChatChannel): string {
    return [
      KIND_LABELS[c.kind],
      ...(c.available ? [] : [`the bot cannot use it${c.archived ? ': archived' : ''}`]),
      ...c.triggers.map((t) => (t.default ? `its default is ${t.name}` : t.name)),
    ].join(' · ');
  }

  protected pickedOf(channelId: string): DraftChannel | undefined {
    return this.draft().find((c) => c.channelId === channelId);
  }

  protected toggle(channel: ChatChannel, on: boolean): void {
    this.draft.update((list) =>
      on
        ? list.length >= MAX_CHANNELS
          ? list
          : [...list, { channelId: channel.channelId, name: channel.name ?? null, default: false }]
        : list.filter((c) => c.channelId !== channel.channelId),
    );
  }

  protected setDefault(channelId: string, on: boolean): void {
    this.draft.update((list) =>
      list.map((c) => (c.channelId === channelId ? { ...c, default: on } : c)),
    );
  }
}
