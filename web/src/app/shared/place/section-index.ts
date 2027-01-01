import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';
import { type Tone, TONE_TEXT } from './state-text';

/** A section of an editor or of the settings: its name, and how it stands in a few words. */
export interface IndexItem {
  readonly id: string;
  readonly name: string;
  readonly value?: string;
  readonly tone?: Tone;
  /** What stands before the value, in its own tone: "Changed". */
  readonly state?: { readonly text: string; readonly tone: Tone };
  /** One the host provides. */
  readonly icon?: string;
  /** A section with an address of its own; otherwise `picked` says which one to open. */
  readonly link?: readonly unknown[];
}

/**
 * The index of an editor's or the settings' sections (ADR-0146). From `lg` a column at the left of
 * the open section, which it marks. Below it the index is the page's first screen: a row for each
 * section with its value, so that a phone shows how everything stands without opening anything. What
 * belongs to the whole, such as its name, stands over the sections (the content).
 */
@Component({
  selector: 'app-section-index',
  imports: [NgIcon, NgTemplateOutlet, RouterLink],
  providers: [provideIcons({ lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block lg:w-58 lg:shrink-0 lg:overflow-y-auto lg:border-e lg:px-2.5 lg:py-3' },
  template: `
    <ng-template #inside let-item>
      @if (item.icon) {
        <ng-icon
          class="text-muted-foreground shrink-0 text-lg lg:hidden!"
          aria-hidden="true"
          [name]="item.icon"
        />
      }
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="text-[0.9375rem] leading-5 font-semibold lg:text-sm lg:leading-5">{{
          item.name
        }}</span>
        @if (item.value || item.state) {
          <span
            class="truncate text-[0.8125rem] leading-[1.125rem] lg:text-xs"
            [class]="inkOf(item)"
          >
            @if (item.state; as state) {
              <span class="font-semibold" [class]="inkOf(state)" data-state>{{
                state.text
              }}</span>
              @if (item.value) {
                ·
              }
            }
            {{ item.value }}
          </span>
        }
      </span>
      <ng-icon
        name="lucideChevronRight"
        class="text-muted-foreground shrink-0 text-lg lg:hidden!"
        aria-hidden="true"
      />
    </ng-template>
    <ng-content />
    <nav [attr.aria-label]="label()">
      <ul class="max-lg:divide-y lg:flex lg:flex-col lg:gap-0.5">
        @for (item of items(); track item.id) {
          <li>
            @if (item.link; as link) {
              <a
                [class]="row"
                [attr.aria-current]="current() === item.id ? 'page' : null"
                [attr.data-section]="item.id"
                [routerLink]="link"
              >
                <ng-container
                  [ngTemplateOutlet]="inside"
                  [ngTemplateOutletContext]="{ $implicit: item }"
                />
              </a>
            } @else {
              <button
                type="button"
                [class]="row"
                [attr.aria-current]="current() === item.id ? 'true' : null"
                [attr.data-section]="item.id"
                (click)="picked.emit(item.id)"
              >
                <ng-container
                  [ngTemplateOutlet]="inside"
                  [ngTemplateOutletContext]="{ $implicit: item }"
                />
              </button>
            }
          </li>
        }
      </ul>
    </nav>
  `,
})
export class SectionIndex {
  readonly items = input.required<readonly IndexItem[]>();
  readonly current = input<string | null>(null);
  readonly label = input('Sections');
  readonly picked = output<string>();

  protected inkOf(item: { readonly tone?: Tone }): string {
    return TONE_TEXT[item.tone ?? 'muted'];
  }

  protected readonly row =
    'hover:bg-accent/60 focus-visible:ring-ring/50 flex w-full min-h-14 items-center gap-3.5 px-4 py-2 text-start outline-none focus-visible:ring-3 focus-visible:ring-inset lg:min-h-0 lg:rounded-[10px] lg:px-2.5 lg:py-1.5 lg:aria-[current]:bg-accent';
}
