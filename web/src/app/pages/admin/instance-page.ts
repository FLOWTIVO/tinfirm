import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, contentChild, Directive, input } from '@angular/core';
import { mediaQuery, PHONE_SCREEN } from '../../core/media-query';
import { PlacePage } from '../../shared/place/place-page';
import { THING } from '../../shared/place/thing-page';

/** Marks the row of an `app-instance-page` above what it lists: the search. */
// A slot's name, as an attribute.
// eslint-disable-next-line @angular-eslint/directive-selector
@Directive({ selector: '[instanceBar]' })
export class InstanceBar {}

/** Marks the main action of an `app-instance-page`, which a phone keeps at its foot. */
// eslint-disable-next-line @angular-eslint/directive-selector
@Directive({ selector: '[instanceFoot]' })
export class InstanceFoot {}

/**
 * A page of the instance (ADR-0146): on a computer a tab of the place "Instance"; on a phone a
 * screen of its own, which leads back to the list of these pages (`InstanceHome`). Its actions come
 * as `instanceActions`, the row of its search as `instanceBar`, its main action as `instanceFoot`.
 */
@Component({
  selector: 'app-instance-page',
  imports: [NgTemplateOutlet, PlacePage, THING],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <ng-template #actions><ng-content select="[instanceActions]" /></ng-template>
    <ng-template #row><ng-content select="[instanceBar]" /></ng-template>
    <ng-template #main><ng-content select="[instanceFoot]" /></ng-template>
    <ng-template #body><ng-content /></ng-template>
    @if (phone()) {
      <app-thing-page backLabel="Instance" [back]="['/admin']" [heading]="heading()">
        <span thingState class="truncate">{{ note() }}</span>
        <ng-container thingActions [ngTemplateOutlet]="actions" />
        @if (bar()) {
          <div class="bg-card sticky top-0 z-1 border-b px-4 py-2.5">
            <ng-container [ngTemplateOutlet]="row" />
          </div>
        }
        <ng-container [ngTemplateOutlet]="body" />
        @if (foot()) {
          <div thingFoot class="contents"><ng-container [ngTemplateOutlet]="main" /></div>
        }
      </app-thing-page>
    } @else {
      <app-place-page id="instance">
        <ng-container pageActions [ngTemplateOutlet]="actions" />
        @if (foot()) {
          <div pageActions class="contents"><ng-container [ngTemplateOutlet]="main" /></div>
        }
        @if (bar()) {
          <div pageBar class="flex min-w-0 flex-1 items-center gap-2.5">
            <ng-container [ngTemplateOutlet]="row" />
            <p class="text-muted-foreground ms-auto text-sm">{{ note() }}</p>
          </div>
        }
        <ng-container [ngTemplateOutlet]="body" />
      </app-place-page>
    }
  `,
})
export class InstancePage {
  readonly heading = input.required<string>();
  /** What matters of it in a few words: under its name on a phone, beside its search elsewhere. */
  readonly note = input('');

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly bar = contentChild(InstanceBar);
  protected readonly foot = contentChild(InstanceFoot);
}

export const INSTANCE = [InstancePage, InstanceBar, InstanceFoot] as const;
