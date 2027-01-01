import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { fileSize } from '../../../shared/files/file-labels';
import { Field } from '../../../shared/place/fields';
import { FileDrop } from '../../../shared/place/file-drop';
import { Notice } from '../../../shared/place/notice';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { plural } from '../../../shared/words';
import {
  matchText,
  SKILL_MD_MAX_CHARS,
  SKILL_NOTE_MAX_CHARS,
  type UploadProblem,
} from './skill-labels';
import { readSkillText, type SkillTextChange, writeSkillText } from './skill-text';
import type { SkillUpload } from './skill-upload';

const SOURCES: readonly SegmentedOption[] = [
  { value: 'write', label: 'Write it' },
  { value: 'zip', label: 'Upload a zip' },
];

/** A control of the form, by what it takes. */
const controlId = (field: UploadProblem['field']) => `skill-${field}`;

/**
 * The fields of an upload (the skills contract §4.2), for a new skill and for a new version: a
 * `SKILL.md` written here (a skill of that one file), or a zip of the skill's folder, and a note
 * for the version's history. What is written is asked for as the name, when an agent should read it
 * and what it should do, from which the `SKILL.md` is made; with `whole` it is the file itself.
 */
@Component({
  selector: 'app-skill-upload-form',
  imports: [Field, FileDrop, HlmInput, HlmTextarea, Notice, Segmented],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex max-w-[40rem] min-w-0 flex-col gap-4' },
  template: `
    @let d = upload().draft();
    @if (upload().failure(); as f) {
      <app-notice
        #failed
        class="scroll-m-4"
        tone="fail"
        role="alert"
        data-testid="upload-error"
        [heading]="f.heading ?? ''"
      >
        @if (f.matches.length > 0) {
          <ul class="list-disc ps-4.5" data-testid="upload-matches">
            @for (m of f.matches; track m.name) {
              <li>{{ matchText(m) }}</li>
            }
          </ul>
        }
        <p>{{ f.message }}</p>
        @if (f.path; as path) {
          <p data-testid="upload-error-path">
            In <code class="font-mono text-[0.8125rem] break-all">{{ path }}</code>
          </p>
        }
      </app-notice>
    }
    <fieldset
      class="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
      [disabled]="upload().saving()"
      data-testid="skill-upload-form"
    >
      @if (!whole()) {
        <app-segmented
          class="sm:self-start"
          inputId="skill-source"
          label="How you make it"
          [options]="sources"
          [value]="d.source"
          (valueChange)="setSource($event)"
        />
      }
      @if (d.source === 'zip') {
        <div class="flex min-w-0 flex-col gap-2" data-field="file">
          <app-file-drop
            testId="skill-zip"
            label="Choose a zip"
            hint="the skill’s folder"
            icon="archive"
            accept=".zip,application/zip"
            [chosen]="zip()"
            (picked)="upload().change({ file: $event })"
            (removed)="upload().change({ file: null })"
          />
          <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
            A folder with SKILL.md and its scripts, references or templates. At most 200 files and 5
            MiB.
          </p>
          @if (problemOf('file'); as text) {
            <p class="text-destructive text-xs" role="alert">{{ text }}</p>
          }
        </div>
      } @else {
        @if (otherFiles() > 0) {
          <app-notice tone="warn" data-testid="drops-files">
            Writing keeps only the text. Upload a zip to keep its
            {{ plural(otherFiles(), 'other file') }}.
          </app-notice>
        }
        @if (whole()) {
          <app-field
            name="SKILL.md"
            for="skill-skillMd"
            hintId="skill-skillMd-hint"
            data-field="skillMd"
            hint="Its name, a line on when to read it, then the instructions."
            [error]="anyProblem()"
          >
            <textarea
              hlmTextarea
              id="skill-skillMd"
              class="min-h-80 font-mono text-[0.8125rem] leading-relaxed [field-sizing:content]"
              aria-describedby="skill-skillMd-hint"
              spellcheck="false"
              autocomplete="off"
              [attr.maxlength]="maxChars"
              [value]="d.skillMd"
              (input)="upload().change({ skillMd: $any($event.target).value })"
            ></textarea>
          </app-field>
        } @else if (text(); as t) {
          @if (!forVersion()) {
            <app-field
              name="Name"
              for="skill-name"
              hintId="skill-name-hint"
              hint="Lower-case words with hyphens."
              data-field="name"
              [error]="problemOf('name')"
            >
              <input
                hlmInput
                id="skill-name"
                class="font-mono"
                aria-describedby="skill-name-hint"
                placeholder="write-jira-ticket"
                maxlength="64"
                autocomplete="off"
                autocapitalize="none"
                spellcheck="false"
                [value]="t.name"
                (input)="edit({ name: $any($event.target).value })"
              />
            </app-field>
          }
          <app-field
            name="When an agent should read it"
            for="skill-description"
            hintId="skill-description-hint"
            hint="It reads only this until a task fits."
            data-field="description"
            [error]="problemOf('description')"
          >
            <textarea
              hlmTextarea
              id="skill-description"
              class="min-h-16 [field-sizing:content]"
              rows="2"
              aria-describedby="skill-description-hint"
              placeholder="Before writing a ticket to Jira"
              maxlength="1024"
              [value]="t.description"
              (input)="edit({ description: $any($event.target).value })"
            ></textarea>
          </app-field>
          <app-field
            name="What it should do"
            for="skill-body"
            data-field="body"
            [error]="problemOf('body') ?? problemOf('skillMd')"
          >
            <textarea
              hlmTextarea
              id="skill-body"
              class="min-h-52 [field-sizing:content]"
              placeholder="The steps, in your own words. Markdown works."
              [attr.maxlength]="maxChars"
              [value]="t.body"
              (input)="edit({ body: $any($event.target).value })"
            ></textarea>
          </app-field>
        } @else {
          <app-notice data-testid="fields-unread">
            These fields can’t show how its SKILL.md starts. Write the whole SKILL.md instead.
          </app-notice>
        }
      }
      <app-field
        for="skill-note"
        data-field="note"
        [name]="forVersion() ? 'What changed (optional)' : 'Note (optional)'"
        [error]="problemOf('note')"
      >
        <input
          hlmInput
          id="skill-note"
          autocomplete="off"
          placeholder="For those who use it"
          [attr.maxlength]="maxNote"
          [value]="d.note"
          (input)="upload().change({ note: $any($event.target).value })"
        />
      </app-field>
    </fieldset>
  `,
})
export class SkillUploadForm {
  readonly upload = input.required<SkillUpload>();
  /** The SKILL.md as one file, rather than its fields. */
  readonly whole = input(false);
  /** Whether this is a new version, which keeps the name, and whose note says what changed. */
  readonly forVersion = input(false);
  /** The latest version's files beside its SKILL.md, which a version written here leaves out. */
  readonly otherFiles = input(0);

  protected readonly sources = SOURCES;
  protected readonly maxChars = SKILL_MD_MAX_CHARS;
  protected readonly maxNote = SKILL_NOTE_MAX_CHARS;
  protected readonly plural = plural;
  protected readonly matchText = matchText;

  protected readonly text = computed(() => readSkillText(this.upload().draft().skillMd));
  protected readonly zip = computed(() => {
    const file = this.upload().draft().file;
    return file && { name: file.name, note: fileSize(file.size) };
  });
  /** In the whole file every problem of the text is one of the file. */
  protected readonly anyProblem = computed(() => {
    const problem = this.upload().problem();
    return problem && problem.field !== 'note' ? problem.message : null;
  });

  private readonly failed = viewChild<Notice, ElementRef<HTMLElement>>('failed', {
    read: ElementRef,
  });

  constructor() {
    const view = inject(DOCUMENT);
    // A refusal stands at the top, a problem at its field: either may be out of view.
    afterRenderEffect(() => {
      this.failed()?.nativeElement.scrollIntoView?.({ block: 'nearest' });
    });
    afterRenderEffect(() => {
      const problem = this.upload().problem();
      if (!problem) return;
      const id = controlId(problem.field);
      (view.getElementById(id) ?? view.getElementById(controlId('skillMd')))?.focus();
    });
  }

  protected problemOf(field: UploadProblem['field']): string | null {
    const problem = this.upload().problem();
    return problem?.field === field ? problem.message : null;
  }

  protected edit(change: SkillTextChange): void {
    this.upload().change({ skillMd: writeSkillText(this.upload().draft().skillMd, change) });
  }

  protected setSource(value: string): void {
    if (value === 'write' || value === 'zip') this.upload().change({ source: value });
  }
}
