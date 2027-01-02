import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideSearch, lucideWandSparkles } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import type { AgentSummary } from '../../../api/generated/models';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { PANEL } from '../../../shared/place/panel';
import { Tile } from '../../../shared/place/tile';

/** From how many agents on the list takes a search. */
const SEARCH_FROM = 8;

interface AgentGroup {
  readonly key: 'assistant' | 'recent' | 'all';
  readonly heading: string;
  readonly agents: readonly AgentSummary[];
}

/**
 * To which agent a conversation goes (ADR-0146): the Setup assistant first, because it makes what
 * is missing, then those the reader talked to last, then all they may use.
 */
@Component({
  selector: 'app-agent-picker',
  imports: [HlmButton, HlmInput, NgIcon, PANEL, RouterLink, Tile],
  providers: [provideIcons({ lucideCheck, lucideSearch, lucideWandSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel bare heading="To" testId="agent-picker" [open]="open()" (closed)="closed.emit()">
      @if (agents().length >= searchFrom) {
        <div class="relative px-4 pt-1 pb-2 md:px-5">
          <ng-icon
            name="lucideSearch"
            class="text-muted-foreground pointer-events-none absolute start-7.5 top-[calc(50%-0.125rem)] -translate-y-1/2 md:start-8.5"
            aria-hidden="true"
          />
          <input
            #find
            hlmInput
            class="w-full rounded-full ps-10 max-md:h-11"
            type="search"
            autocomplete="off"
            placeholder="Find an agent"
            aria-label="Find an agent"
            data-testid="agent-find"
            [value]="query()"
            (input)="query.set(find.value)"
          />
        </div>
      }
      <!-- On a phone the list takes the focus, so that no keyboard covers it before it is asked for. -->
      <div class="outline-none" tabindex="-1" [attr.cdkFocusInitial]="phone() ? '' : null">
        @for (group of groups(); track group.key) {
          <section [attr.data-group]="group.key" [attr.aria-label]="group.heading">
            @if (group.key !== 'assistant') {
              <h3
                class="text-muted-foreground px-4 pt-3 pb-1.5 text-[0.8125rem] leading-[1.125rem] font-semibold md:px-5"
              >
                {{ group.heading }}
              </h3>
            }
            <ul>
              @for (a of group.agents; track a.id) {
                <li class="not-first:border-t mx-4 md:mx-5">
                  <button
                    type="button"
                    class="hover:bg-accent/50 focus-visible:ring-ring/50 -mx-2 flex min-h-14 w-[calc(100%+1rem)] items-center gap-3 rounded-[10px] px-2 py-2 text-start outline-none focus-visible:ring-3"
                    data-testid="agent-option"
                    [attr.data-agent]="a.id"
                    [attr.aria-current]="a.id === chosen() ? 'true' : null"
                    (click)="picked.emit(a.id)"
                  >
                    @if (a.builtIn) {
                      <app-tile icon="lucideWandSparkles" tone="agent" />
                    } @else {
                      <app-tile [agent]="a.name" [off]="a.status === 'PAUSED'" />
                    }
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span
                        class="truncate text-[0.9375rem] leading-5 font-semibold"
                        [class.text-muted-foreground]="a.status === 'PAUSED'"
                        >{{ a.name }}</span
                      >
                      <span
                        class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]"
                        >{{ noteOf(a) }}</span
                      >
                    </span>
                    @if (a.id === chosen()) {
                      <ng-icon
                        name="lucideCheck"
                        class="text-primary shrink-0 text-lg"
                        aria-hidden="true"
                      />
                    }
                  </button>
                </li>
              }
            </ul>
          </section>
        } @empty {
          <p class="text-muted-foreground px-4 py-6 text-center text-sm md:px-5">
            No agent of that name is shared with you.
          </p>
        }
      </div>
      <div class="px-4 pt-2 pb-4 md:px-5">
        <a
          hlmBtn
          variant="ghost"
          class="text-primary hover:text-primary -ms-3"
          data-testid="agent-new"
          [routerLink]="['/c', companyId(), 'agents', 'new']"
          >Make a new agent</a
        >
      </div>
    </app-panel>
  `,
})
export class AgentPicker {
  readonly open = input.required<boolean>();
  readonly companyId = input.required<string>();
  /** Those the reader may use. */
  readonly agents = input.required<readonly AgentSummary[]>();
  readonly chosen = input<string | null>(null);
  /** The ids of those the reader talked to last, the latest first. */
  readonly recent = input<readonly string[]>([]);
  readonly picked = output<string>();
  readonly closed = output<void>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly searchFrom = SEARCH_FROM;
  protected readonly query = signal('');

  protected readonly groups = computed<AgentGroup[]>(() => {
    const words = this.query().trim().toLowerCase();
    const found = this.agents().filter(
      (a) =>
        !words ||
        [a.name, a.handle, a.description ?? ''].some((text) => text.toLowerCase().includes(words)),
    );
    const own = found.filter((a) => !a.builtIn);
    const last = this.recent().flatMap((id) => own.find((a) => a.id === id) ?? []);
    const rest = own.filter((a) => !last.includes(a));
    const groups: AgentGroup[] = [
      { key: 'assistant', heading: 'Setup assistant', agents: found.filter((a) => a.builtIn) },
      { key: 'recent', heading: 'You talked to last', agents: last },
      { key: 'all', heading: last.length > 0 ? 'All the others' : 'All agents', agents: rest },
    ];
    return groups.filter((g) => g.agents.length > 0);
  });

  constructor() {
    effect(() => {
      if (!this.open()) this.query.set('');
    });
  }

  protected noteOf(a: AgentSummary): string {
    if (a.builtIn) return 'Sets up agents, triggers and systems with you';
    if (a.status === 'PAUSED') return 'Paused: what you start waits until it is resumed';
    return a.description || `@${a.handle}`;
  }
}
