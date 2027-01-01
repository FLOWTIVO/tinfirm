import { signal, type WritableSignal } from '@angular/core';
import type { SkillUpload as SkillUploadBody } from '../../../api/generated/models';
import {
  emptyUpload,
  type SkillUploadDraft,
  uploadBody,
  uploadDraftProblem,
  type UploadFailure,
  uploadFailure,
  type UploadProblem,
} from './skill-labels';
import { readSkillText } from './skill-text';

/** An upload of a skill as it is written, checked and sent: a new skill's, or a new version's. */
export class SkillUpload {
  readonly draft: WritableSignal<SkillUploadDraft>;
  /** What the page found wrong before sending. */
  readonly problem = signal<UploadProblem | null>(null);
  /** What the server refused. */
  readonly failure = signal<UploadFailure | null>(null);
  readonly saving = signal(false);

  /** From a SKILL.md, or from the empty fields of a new one. */
  constructor(skillMd?: string) {
    this.draft = signal(emptyUpload(skillMd));
  }

  change(change: Partial<SkillUploadDraft>): void {
    this.draft.update((draft) => ({ ...draft, ...change }));
    this.problem.set(null);
    this.failure.set(null);
  }

  /**
   * Sends it, never twice at once, and gives what the server answers; null when something is wrong,
   * which the form then says. A new version keeps `keeps`, the skill's name.
   */
  async send<T>(
    step: (body: SkillUploadBody) => Promise<T>,
    keeps: string | null = null,
  ): Promise<T | null> {
    if (this.saving()) return null;
    const draft = this.draft();
    this.problem.set(uploadDraftProblem(draft, keeps));
    this.failure.set(null);
    if (this.problem()) return null;
    this.saving.set(true);
    try {
      return await step(uploadBody(draft));
    } catch (error) {
      const name = draft.source === 'write' ? (readSkillText(draft.skillMd)?.name ?? null) : null;
      this.failure.set(uploadFailure(error, keeps ?? (name || null)));
      return null;
    } finally {
      this.saving.set(false);
    }
  }
}
