import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCode, lucideTextCursorInput } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { THING } from '../../../shared/place/thing-page';
import type { SkillUpload } from './skill-upload';
import { SkillUploadForm } from './skill-upload-form';

const FORM = 'skill-upload';

/**
 * The screen of an upload, of a new skill and of a new version: the form, what sends it, and the way
 * to the whole SKILL.md (`?write=file`), a screen of its own on a phone that leads back to the fields.
 */
@Component({
  selector: 'app-skill-upload-page',
  imports: [HlmButton, HlmSpinner, NgIcon, RouterLink, SkillUploadForm, ...THING],
  providers: [provideIcons({ lucideCode, lucideTextCursorInput })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      [heading]="whole() ? 'SKILL.md' : heading()"
      [back]="whole() && !beside() ? here() : back()"
      [backLabel]="whole() && !beside() ? 'the fields' : backLabel()"
      [backQuery]="{ write: null }"
      [beside]="beside()"
    >
      <span thingState class="truncate" data-testid="upload-state">{{
        whole() ? wholeState() : state()
      }}</span>
      <ng-container thingActions>
        @if (whole()) {
          <a
            hlmBtn
            variant="ghost"
            class="max-md:hidden"
            data-testid="write-fields"
            queryParamsHandling="merge"
            [routerLink]="here()"
            [queryParams]="{ write: null }"
          >
            <ng-icon name="lucideTextCursorInput" aria-hidden="true" />
            Fill in the fields
          </a>
        } @else if (upload().draft().source === 'write') {
          <a
            hlmBtn
            variant="ghost"
            class="max-md:size-11 max-md:p-0 max-md:text-xl"
            data-testid="write-file"
            aria-label="Write the whole SKILL.md"
            queryParamsHandling="merge"
            [routerLink]="here()"
            [queryParams]="{ write: 'file' }"
          >
            <ng-icon name="lucideCode" aria-hidden="true" />
            <span class="max-md:hidden">Write the whole SKILL.md</span>
          </a>
        }
      </ng-container>
      <form
        class="px-4 py-4 md:px-5"
        novalidate
        data-testid="skill-upload"
        [id]="form"
        (submit)="$event.preventDefault(); save.emit()"
      >
        <app-skill-upload-form
          [upload]="upload()"
          [whole]="whole()"
          [forVersion]="forVersion()"
          [otherFiles]="otherFiles()"
        />
      </form>
      <ng-container thingFoot>
        <a
          hlmBtn
          variant="outline"
          class="max-md:h-11.5"
          queryParamsHandling="merge"
          [routerLink]="back()"
          [queryParams]="{ write: null }"
          >Cancel</a
        >
        <button
          hlmBtn
          type="submit"
          class="max-md:h-11.5 max-md:flex-1"
          data-testid="save-skill"
          [attr.form]="form"
          [disabled]="upload().saving()"
        >
          @if (upload().saving()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ saveLabel() }}
        </button>
      </ng-container>
    </app-thing-page>
  `,
})
export class SkillUploadPage {
  readonly upload = input.required<SkillUpload>();
  readonly heading = input.required<string>();
  /** What it is, under the heading. */
  readonly state = input.required<string>();
  readonly saveLabel = input.required<string>();
  /** Its own address. */
  readonly here = input.required<readonly string[]>();
  readonly back = input.required<readonly string[]>();
  readonly backLabel = input.required<string>();
  /** `?write=`: `file` for the whole SKILL.md. */
  readonly write = input<string | undefined>(undefined);
  readonly forVersion = input(false);
  readonly otherFiles = input(0);
  readonly save = output<void>();

  protected readonly form = FORM;
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly whole = computed(
    () => this.write() === 'file' && this.upload().draft().source === 'write',
  );
  protected readonly wholeState = computed(
    () => `${this.forVersion() ? this.state() : this.heading()}, as the file it is kept in`,
  );
}
