import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Skill } from '../../../api/generated/models';
import { fileSize } from '../../../shared/files/file-labels';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { skillVersionUrl, zipName } from './skill-labels';

/** A skill's versions, newest first: each opens to be read, and downloads as its zip. */
@Component({
  selector: 'app-skill-versions',
  imports: [HlmButton, NgIcon, RouterLink, ...ROWS, Time],
  providers: [provideIcons({ lucideDownload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let s = skill();
    <app-row-group
      label="Versions"
      data-testid="skill-versions"
      [heading]="aside() ? 'Versions' : ''"
      [count]="aside() ? s.versions.length : undefined"
    >
      @for (v of s.versions; track v.version) {
        <li
          class="has-[[aria-current=page]]:bg-accent flex items-center"
          [attr.data-version]="v.version"
        >
          <a
            app-row
            stacked
            data-testid="view-version"
            queryParamsHandling="preserve"
            [heading]="v.note || 'No note'"
            [off]="!v.note"
            [selected]="v.version === viewing()"
            [routerLink]="['/c', companyId(), 'skills', s.id, 'versions', v.version]"
          >
            <span
              rowLead
              class="text-muted-foreground block w-6 self-start text-[0.8125rem] leading-5"
              ><span class="sr-only">Version </span><span aria-hidden="true">v</span
              >{{ v.version }}</span
            >
            <span rowNote
              >{{ v.createdByName ? v.createdByName + ', ' : ''
              }}<app-time mode="day" [value]="v.createdAt" />
              @if (!aside()) {
                · {{ plural(v.fileCount, 'file') }}, {{ size(v.sizeBytes) }}
              }
            </span>
          </a>
          <a
            hlmBtn
            variant="ghost"
            size="icon"
            class="text-muted-foreground me-1.5 shrink-0"
            data-testid="download-version"
            title="Download as a zip"
            [href]="url(v.version)"
            [attr.download]="zip(v.version)"
            [attr.aria-label]="'Download version ' + v.version"
          >
            <ng-icon name="lucideDownload" aria-hidden="true" />
          </a>
        </li>
      }
    </app-row-group>
  `,
})
export class SkillVersions {
  readonly companyId = input.required<string>();
  readonly skill = input.required<Skill>();
  /** The version that is shown beside them. */
  readonly viewing = input<number | null>(null);
  /** At the side of a page: with their heading, and fewer words. */
  readonly aside = input(false, { transform: booleanAttribute });

  protected readonly plural = plural;
  protected readonly size = fileSize;

  protected url(version: number): string {
    return skillVersionUrl(this.companyId(), this.skill().id, version);
  }

  protected zip(version: number): string {
    return zipName(this.skill().name, version);
  }
}
