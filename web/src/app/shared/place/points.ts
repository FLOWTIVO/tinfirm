import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon } from '@ng-icons/core';

/** One thing that a step does, led by an icon of what it touches. */
export interface Point {
  /** One the host provides. */
  readonly icon: string;
  readonly text: string;
  /** Said before the text to a screen reader, where the icon alone carries it: "Loses". */
  readonly said?: string;
}

/** What a step does, one short line each: in a panel that asks before it. */
@Component({
  selector: 'app-points',
  imports: [NgIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ul class="flex flex-col gap-2.5">
      @for (point of points(); track point.text) {
        <li class="flex items-start gap-3 text-[0.9375rem] leading-[1.375rem] text-pretty">
          <ng-icon
            class="text-muted-foreground mt-0.5 shrink-0 text-lg"
            aria-hidden="true"
            [name]="point.icon"
          />
          <span>
            @if (point.said) {
              <span class="sr-only">{{ point.said }}: </span>
            }
            {{ point.text }}</span
          >
        </li>
      }
    </ul>
  `,
})
export class Points {
  readonly points = input.required<readonly Point[]>();
}
