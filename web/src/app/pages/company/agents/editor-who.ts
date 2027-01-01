import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Field } from '../../../shared/place/fields';
import { AgentEditing } from './agent-editing';

/** The editor's first section: how people find the agent and mention it. */
@Component({
  selector: 'app-editor-who',
  imports: [Field, HlmInput, HlmTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4 px-4 py-4 lg:px-0 lg:py-0' },
  template: `
    @let d = editing.draft();
    @let errors = editing.errors();
    <app-field name="Name" for="agent-name" data-field="name" [error]="errors.name">
      <input
        hlmInput
        id="agent-name"
        autocomplete="off"
        placeholder="Business analyst"
        maxlength="100"
        [value]="d.name"
        [forceInvalid]="!!errors.name"
        [attr.aria-invalid]="!!errors.name || null"
        (input)="editing.patch({ name: $any($event.target).value }, 'name')"
      />
    </app-field>
    <app-field
      name="Handle"
      for="agent-handle"
      data-field="handle"
      hint="How people mention it. Leave it empty to make it from the name."
      hintId="agent-handle-hint"
      [error]="errors.handle"
    >
      <div class="relative">
        <span
          class="text-muted-foreground pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
          aria-hidden="true"
          >&#64;</span
        >
        <input
          hlmInput
          id="agent-handle"
          class="w-full ps-7.5"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          maxlength="50"
          aria-describedby="agent-handle-hint"
          [placeholder]="fromName()"
          [value]="d.handle"
          [forceInvalid]="!!errors.handle"
          [attr.aria-invalid]="!!errors.handle || null"
          (input)="editing.patch({ handle: $any($event.target).value }, 'handle')"
        />
      </div>
    </app-field>
    <app-field
      name="Description (optional)"
      for="agent-description"
      data-field="description"
      hint="The line people read in the list of agents."
      [error]="errors.description"
    >
      <textarea
        hlmTextarea
        id="agent-description"
        rows="3"
        maxlength="1000"
        class="[field-sizing:content] min-h-24 lg:min-h-16"
        placeholder="Prepares tickets: reads the code and writes the brief."
        [value]="d.description"
        [attr.aria-invalid]="!!errors.description || null"
        (input)="editing.patch({ description: $any($event.target).value }, 'description')"
      ></textarea>
    </app-field>
  `,
})
export class EditorWho {
  protected readonly editing = inject(AgentEditing);
  /** What an empty handle becomes. */
  protected readonly fromName = computed(() =>
    this.editing.draft().handle.trim() ? '' : this.editing.handle() || 'business-analyst',
  );
}
