import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';

/** One thing the list narrows by: its query parameter, and what there is to pick. */
export interface FilterField {
  readonly param: string;
  readonly label: string;
  /** What no pick means. */
  readonly any: string;
  readonly value: string | undefined;
  readonly options: readonly { readonly id: string; readonly name: string }[];
}

const GROUPS: readonly SegmentedOption[] = [
  { value: '', label: 'None' },
  { value: 'subjects', label: 'By issue' },
];

const WHOSE: readonly SegmentedOption[] = [
  { value: '', label: 'Mine' },
  { value: 'everyone', label: 'Everyone’s' },
];

/**
 * The filter of the conversations list (ADR-0145): a sheet from the bottom of a phone, from the side
 * of a wider screen. It narrows the list as the reader picks, so that they see it behind; the
 * button only closes it.
 */
@Component({
  selector: 'app-conversation-filter',
  imports: [HlmButton, HlmNativeSelectImports, HlmSheetImports, Segmented],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-sheet
      [side]="phone() ? 'bottom' : 'right'"
      [state]="open() ? 'open' : 'closed'"
      (closed)="closed.emit()"
    >
      <hlm-sheet-content
        *hlmSheetPortal="let ctx"
        class="max-h-[92dvh] gap-0 overflow-y-auto px-4 pb-4 max-md:rounded-t-[20px] md:max-h-none"
        data-testid="conversation-filters"
      >
        <h2 hlmSheetTitle class="py-3.5 text-lg font-bold">Filter</h2>
        @for (field of fields(); track field.param) {
          <div [class]="row">
            <label class="shrink-0 font-semibold" [for]="'filter-' + field.param">{{
              field.label
            }}</label>
            <hlm-native-select
              class="min-w-0"
              selectClass="h-11 max-w-full border-0 bg-transparent text-end text-[0.9375rem] shadow-none"
              [selectId]="'filter-' + field.param"
              [value]="field.value ?? ''"
              (valueChange)="change(field.param, $event)"
            >
              <option value="">{{ field.any }}</option>
              @for (o of field.options; track o.id) {
                <option [value]="o.id" [selected]="o.id === field.value">{{ o.name }}</option>
              }
            </hlm-native-select>
          </div>
        }
        <div [class]="row">
          <span class="font-semibold">Group</span>
          <app-segmented
            class="w-auto!"
            inputId="conversations-view"
            label="Group the conversations"
            data-testid="view"
            [options]="groups"
            [value]="bySubject() ? 'subjects' : ''"
            (valueChange)="changed.emit({ view: $event || null })"
          />
        </div>
        @if (owner()) {
          <div [class]="row">
            <span class="font-semibold">Whose</span>
            <app-segmented
              class="w-auto!"
              inputId="conversations-whose"
              label="Whose conversations"
              data-testid="whose"
              [options]="whose"
              [value]="everyone() ? 'everyone' : ''"
              (valueChange)="changed.emit({ who: $event || null, personId: null })"
            />
          </div>
        }
        <div class="flex gap-2.5 border-t pt-3.5">
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="h-11 px-5"
            data-testid="filter-clear"
            (click)="cleared.emit()"
          >
            Clear
          </button>
          <button hlmBtn type="button" class="h-11 flex-1" hlmSheetClose>Show conversations</button>
        </div>
      </hlm-sheet-content>
    </hlm-sheet>
  `,
})
export class ConversationFilter {
  readonly open = input(false);
  readonly fields = input.required<readonly FilterField[]>();
  readonly bySubject = input(false);
  /** The reader is an Owner, who may list everyone's. */
  readonly owner = input(false);
  readonly everyone = input(false);
  /** The query parameters to set; null takes one away. */
  readonly changed = output<Record<string, string | null>>();
  readonly cleared = output<void>();
  readonly closed = output<void>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly groups = GROUPS;
  protected readonly whose = WHOSE;
  protected readonly row =
    'flex min-h-[54px] items-center justify-between gap-4 border-t text-[0.9375rem]';

  protected change(param: string, value: string | null | undefined): void {
    this.changed.emit({ [param]: value || null });
  }
}
