import { booleanAttribute, ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown } from '@ng-icons/lucide';
import { Setting } from './rows';
import type { Tone } from './state-text';

let nextId = 0;

/**
 * A line that unfolds in its place (ADR-0146): its name and how it stands in a few words, and under
 * it, once opened, the rest. For what fits under one line; what needs a screen is a link
 * (`a[app-setting]`).
 */
@Component({
  selector: 'app-fold',
  imports: [NgIcon, Setting],
  providers: [provideIcons({ lucideChevronDown })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <h2>
      <button
        app-setting
        type="button"
        [name]="name()"
        [value]="value()"
        [icon]="icon()"
        [tone]="tone()"
        [wrap]="wrap()"
        [opens]="false"
        [attr.aria-expanded]="open()"
        [attr.aria-controls]="open() ? id : null"
        (click)="open.set(!open())"
      >
        <ng-content select="[foldValue]" ngProjectAs="[settingValue]" />
        <ng-icon
          settingEnd
          name="lucideChevronDown"
          class="text-muted-foreground shrink-0 text-lg transition-transform motion-reduce:transition-none"
          aria-hidden="true"
          [class.rotate-180]="open()"
        />
      </button>
    </h2>
    @if (open()) {
      <div
        class="pe-4 pb-3.5 @2xl:pe-4.5"
        [id]="id"
        [class]="icon() ? 'ps-12 @2xl:ps-12.5' : 'ps-4 @2xl:ps-4.5'"
      >
        <ng-content />
      </div>
    }
  `,
})
export class Fold {
  readonly name = input.required<string>();
  readonly value = input('');
  /** One the host provides. */
  readonly icon = input<string>();
  readonly tone = input<Tone>('muted');
  readonly wrap = input(false, { transform: booleanAttribute });
  readonly open = model(false);

  protected readonly id = `fold-${nextId++}`;
}
