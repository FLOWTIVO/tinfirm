import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MarkdownEditor } from '../../../shared/markdown-editor';
import { AgentEditing } from './agent-editing';
import { InstructionsDiff } from './instructions-diff';

/** The instructions as one writes them, or what the change does to them. */
export type InstructionsView = 'write' | 'changes';

/** The editor's section of the instructions, which takes the height there is. */
@Component({
  selector: 'app-editor-instructions',
  imports: [InstructionsDiff, MarkdownEditor],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let text = editing.draft().instructions;
    @if (view() === 'changes') {
      <div class="min-h-0 flex-1 overflow-y-auto max-lg:p-4">
        <app-instructions-diff
          class="[&>div]:max-h-none"
          [accepted]="editing.before()?.instructions ?? ''"
          [current]="text"
        />
      </div>
    } @else {
      <app-markdown-editor
        fill
        inputId="agent-instructions"
        labelId="instructions-title"
        placeholder="Read the issue and the code, then write a brief."
        [value]="text"
        (valueChange)="editing.patch({ instructions: $event }, 'instructions')"
      />
    }
    @if (editing.errors().instructions; as message) {
      <p class="text-destructive py-2 text-sm max-lg:px-4" role="alert" data-error="instructions">
        {{ message }}
      </p>
    }
  `,
})
export class EditorInstructions {
  protected readonly editing = inject(AgentEditing);
  readonly view = input<InstructionsView>('write');
}
