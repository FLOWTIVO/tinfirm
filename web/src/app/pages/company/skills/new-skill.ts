import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../../../api/generated/api';
import { createSkill } from '../../../api/generated/functions';
import { CurrentCompany } from '../../../core/current-company';
import { ListChanges } from '../../../core/list-changes';
import { Notify } from '../../../core/notify';
import { SkillUpload } from './skill-upload';
import { SkillUploadPage } from './skill-upload-page';

/**
 * A new skill of the library (the skills contract §4.2, §6), `skills/new`: written here, or a zip of
 * its folder, and a note. Every member creates skills and owns those they create; version 1 is
 * private to its owner until shared. The server checks the format, the paths and the sizes and scans
 * for credentials; what it refuses is said in the form.
 */
@Component({
  selector: 'app-new-skill',
  imports: [SkillUploadPage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-skill-upload-page
      heading="New skill"
      state="Private to you until you share it"
      saveLabel="Create skill"
      backLabel="skills"
      [upload]="upload"
      [write]="write()"
      [here]="here()"
      [back]="list()"
      (save)="save()"
    />
  `,
})
export class NewSkill {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly changes = inject(ListChanges);
  private readonly current = inject(CurrentCompany);

  /** `?write=file` writes the whole SKILL.md. */
  readonly write = input<string | undefined>(undefined);

  protected readonly upload = new SkillUpload();
  protected readonly list = computed(() => ['/c', this.current.id() ?? '', 'skills']);
  protected readonly here = computed(() => [...this.list(), 'new']);

  protected async save(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    const skill = await this.upload.send((body) =>
      this.api.invoke(createSkill, { companyId, body }),
    );
    if (!skill) return;
    this.changes.changed('skills');
    this.notify.success(`${skill.name} created`, 'Version 1, private to you until you share it.');
    void this.router.navigate([...this.list(), skill.id], {
      queryParams: { write: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
