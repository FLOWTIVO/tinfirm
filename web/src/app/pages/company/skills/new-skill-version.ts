import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { Api } from '../../../api/generated/api';
import { addSkillVersion } from '../../../api/generated/functions';
import type { Skill } from '../../../api/generated/models';
import { Notify } from '../../../core/notify';
import { writeSkillText } from './skill-text';
import { SkillUpload } from './skill-upload';
import { SkillUploadPage } from './skill-upload-page';

/**
 * A new version of a skill (the skills contract §4.2), `skills/:skillId/new-version`: from the
 * latest version's SKILL.md, which a zip replaces with all its files. It keeps the skill's name, and
 * no agent moves to it by itself; the same files as the latest version store nothing.
 */
@Component({
  selector: 'app-new-skill-version',
  imports: [SkillUploadPage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let s = skill();
    <app-skill-upload-page
      heading="New version"
      [state]="s.name + ', version ' + next()"
      [saveLabel]="'Save version ' + next()"
      [backLabel]="s.name"
      [upload]="upload()"
      [forVersion]="true"
      [otherFiles]="otherFiles()"
      [write]="write()"
      [here]="[...link(), 'new-version']"
      [back]="link()"
      (save)="save()"
    />
  `,
})
export class NewSkillVersion {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly skill = input.required<Skill>();
  /** The latest version's SKILL.md, or null where it could not be read. */
  readonly skillMd = input.required<string | null>();
  readonly write = input<string | undefined>(undefined);
  /** The skill as the server answers it, with the new version or as it was. */
  readonly saved = output<Skill>();

  protected readonly next = computed(() => this.skill().latestVersion + 1);
  protected readonly link = computed(() => ['/c', this.companyId(), 'skills', this.skill().id]);
  protected readonly otherFiles = computed(() => {
    const s = this.skill();
    const latest = s.versions.find((v) => v.version === s.latestVersion);
    return Math.max(0, (latest?.fileCount ?? 1) - 1);
  });
  /** It starts from the latest version's text, or from what the skill says of itself. */
  protected readonly upload = computed(() => {
    const skillMd = this.skillMd();
    if (skillMd !== null) return new SkillUpload(skillMd);
    const { name, description } = this.skill();
    return new SkillUpload(writeSkillText('', { name, description }));
  });

  protected async save(): Promise<void> {
    const s = this.skill();
    const response = await this.upload().send(
      (body) =>
        this.api.invoke$Response(addSkillVersion, {
          companyId: this.companyId(),
          skillId: s.id,
          body,
        }),
      s.name,
    );
    if (!response) return;
    const skill = response.body;
    if (response.status === 200) {
      this.notify.warning(
        'Nothing new to store',
        `These are the same files as version ${skill.latestVersion}, so no version was added.`,
      );
    } else {
      this.notify.success(
        `Version ${skill.latestVersion} stored`,
        'No agent moves to it by itself: their editors see that it is there.',
      );
    }
    this.saved.emit(skill);
  }
}
