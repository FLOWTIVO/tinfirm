import {
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { CopyButton } from '../copy-button';

/**
 * A control of a form under its name, with one muted line of help and what is wrong with it. It
 * describes the control whose id is `for`: the label names it, the help and the problem are read
 * with it, and a problem marks it (`aria-invalid`).
 */
@Component({
  selector: 'app-field',
  imports: [NgIcon],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5 [&>hlm-native-select]:w-full' },
  template: `
    @if (group()) {
      <span class="text-[0.8125rem] leading-[1.125rem] font-semibold" [id]="for() + '-label'">{{
        label()
      }}</span>
    } @else {
      <label
        class="text-[0.8125rem] leading-[1.125rem] font-semibold"
        [for]="for()"
        [id]="for() + '-label'"
        >{{ label() }}</label
      >
    }
    <ng-content />
    @if (error(); as text) {
      <p
        class="text-destructive flex items-start gap-1.5 text-[0.8125rem] leading-[1.125rem] font-medium"
        role="alert"
        [id]="for() + '-error'"
      >
        <ng-icon name="lucideCircleAlert" class="mt-0.5 shrink-0" size="14" aria-hidden="true" />{{
          text
        }}
      </p>
    }
    <p
      class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty empty:hidden"
      [id]="for() + '-help'"
    >
      {{ hint() }}<ng-content select="[fieldHint]" />
    </p>
  `,
})
export class Field {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The control's id; of a group of controls, what its parts' ids start with. */
  readonly for = input.required<string>();
  readonly label = input.required<string>();
  readonly hint = input<string | null>('');
  readonly error = input<string | null | undefined>();
  /** Several controls under one name: the group takes `aria-labelledby="{for}-label"` itself. */
  readonly group = input(false, { transform: booleanAttribute });

  constructor() {
    afterRenderEffect(() => {
      const id = this.for();
      const wrong = !!this.error();
      const control = this.host.nativeElement.querySelector(`[id="${id}"]`);
      if (!control) return;
      control.setAttribute('aria-describedby', wrong ? `${id}-error ${id}-help` : `${id}-help`);
      // The second is what turns the border of an input red.
      for (const mark of ['aria-invalid', 'data-matches-spartan-invalid']) {
        if (wrong) control.setAttribute(mark, 'true');
        else control.removeAttribute(mark);
      }
    });
  }
}

/** A value to take away: shown in a field of its own, with the button that copies it. */
@Component({
  selector: 'app-copy-field',
  imports: [CopyButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5' },
  template: `
    <span class="text-[0.8125rem] leading-[1.125rem] font-semibold">{{ label() }}</span>
    <div class="bg-muted flex min-h-11 items-center gap-1 rounded-lg border ps-3 pe-1 md:min-h-9">
      <code
        class="min-w-0 flex-1 py-1 font-mono text-[0.8125rem]"
        [class]="wrap() ? 'break-all' : 'truncate'"
        [attr.data-testid]="testId()"
        >{{ value() }}</code
      >
      <app-copy-button [value]="value()" [ariaLabel]="copyLabel()" />
    </div>
    @if (hint(); as text) {
      <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
        {{ text }}
      </p>
    }
  `,
})
export class CopyField {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly hint = input('');
  readonly testId = input<string>();
  /** The whole value shows, over the lines it needs: one that is shown once. */
  readonly wrap = input(false, { transform: booleanAttribute });
  protected readonly copyLabel = computed(
    () => `Copy ${this.label().charAt(0).toLowerCase()}${this.label().slice(1)}`,
  );
}
