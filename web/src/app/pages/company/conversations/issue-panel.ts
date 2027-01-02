import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import type { ConversationSubjectInput, ExternalSystem } from '../../../api/generated/models';
import { SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { PANEL } from '../../../shared/place/panel';
import { linkedIssue } from './new-conversation-words';

/**
 * What a conversation is about (ADR-0146): an issue or a change request of a tracker or a code
 * host, by the key people know it by or by a link to it, which says the system and the key itself.
 * It emits what was written once it is whole, or null when it is taken away.
 */
@Component({
  selector: 'app-issue-panel',
  imports: [HlmButton, HlmInput, HlmLabel, HlmNativeSelectImports, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      heading="About an issue"
      testId="subject"
      width="narrow"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="subject-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); done()"
      >
        <div class="flex flex-col gap-1.5">
          <label hlmLabel for="new-subject-key">Issue or change request</label>
          <input
            #keyInput
            hlmInput
            id="new-subject-key"
            class="font-mono max-md:h-11"
            maxlength="2000"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            data-testid="subject-key"
            aria-describedby="new-subject-hint"
            placeholder="SHOP-241"
            [value]="text()"
            (input)="text.set(keyInput.value)"
          />
          <p class="text-muted-foreground text-[0.8125rem]" id="new-subject-hint">
            Its key, such as SHOP-241 or acme/shop#57, or a link to it.
          </p>
        </div>
        <div class="flex flex-col gap-1.5">
          <label hlmLabel for="new-subject-system">In</label>
          <hlm-native-select
            class="w-full"
            selectId="new-subject-system"
            [value]="system()"
            (valueChange)="picked.set($event ?? '')"
          >
            <option hlmNativeSelectOption value="">Pick its system</option>
            @for (s of systems(); track s.id) {
              <option hlmNativeSelectOption [value]="s.id" [selected]="s.id === system()">
                {{ s.name }} · {{ kindLabels[s.kind] }}
              </option>
            }
          </hlm-native-select>
        </div>
        <div class="flex flex-col gap-1.5">
          <label hlmLabel for="new-subject-title"
            >Title <span class="text-muted-foreground font-normal">(optional)</span></label
          >
          <input
            #titleInput
            hlmInput
            id="new-subject-title"
            class="max-md:h-11"
            maxlength="500"
            [value]="title()"
            (input)="title.set(titleInput.value)"
          />
        </div>
        @if (!link()) {
          <div class="flex flex-col gap-1.5">
            <label hlmLabel for="new-subject-url"
              >Link <span class="text-muted-foreground font-normal">(optional)</span></label
            >
            <input
              #urlInput
              hlmInput
              id="new-subject-url"
              class="max-md:h-11"
              type="url"
              maxlength="2000"
              placeholder="https://"
              [value]="url()"
              (input)="url.set(urlInput.value)"
            />
          </div>
        }
        @if (tried() && problem(); as message) {
          <p class="text-destructive text-sm" role="alert" data-testid="subject-error">
            {{ message }}
          </p>
        }
      </form>
      @if (value()) {
        <button
          panelFoot
          hlmBtn
          variant="outline"
          type="button"
          data-testid="subject-remove"
          (click)="changed.emit(null)"
        >
          Remove
        </button>
      }
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="subject-form"
        class="max-md:flex-1"
        data-testid="subject-done"
      >
        Done
      </button>
    </app-panel>
  `,
})
export class IssuePanel {
  readonly open = input.required<boolean>();
  /** The company's trackers and code hosts. */
  readonly systems = input.required<readonly ExternalSystem[]>();
  readonly value = input<ConversationSubjectInput | null>(null);
  readonly changed = output<ConversationSubjectInput | null>();
  readonly closed = output<void>();

  protected readonly kindLabels = SYSTEM_KIND_LABELS;
  /** Opened, the fields hold what it is about now. */
  private readonly source = () => ({ open: this.open(), value: this.value() });
  protected readonly text = linkedSignal(() => this.source().value?.key ?? '');
  protected readonly title = linkedSignal(() => this.source().value?.title ?? '');
  protected readonly url = linkedSignal(() => this.source().value?.url ?? '');
  protected readonly picked = linkedSignal<string | null>(
    () => this.source().value?.systemId ?? null,
  );
  protected readonly tried = signal(false);

  protected readonly link = computed(() => linkedIssue(this.text(), this.systems()));
  /** The one picked, else the link's, else the only one there is. */
  protected readonly system = computed(() => {
    const systems = this.systems();
    return (
      this.picked() ?? this.link()?.systemId ?? (systems.length === 1 ? systems[0].id : '') ?? ''
    );
  });

  protected readonly problem = computed(() => {
    const text = this.text().trim();
    if (!text) return 'Give the key people know it by, such as SHOP-241, or a link to it.';
    if (!this.link() && /^https?:/i.test(text)) {
      return 'This link names no issue or change request. Give its key instead.';
    }
    if (!this.link() && text.length > 200) return 'A key has at most 200 characters.';
    if (!this.system()) return 'Pick the system it is in.';
    const url = this.url().trim();
    if (!this.link() && url && !/^https?:\/\/[^\s@/]+(?:\/\S*)?$/i.test(url)) {
      return 'The link starts with http:// or https://, without a user name.';
    }
    return null;
  });

  protected done(): void {
    this.tried.set(true);
    if (this.problem()) return;
    this.tried.set(false);
    const link = this.link();
    const url = link?.url ?? this.url().trim();
    const title = this.title().trim();
    this.changed.emit({
      systemId: this.system(),
      key: link?.key ?? this.text().trim(),
      ...(url ? { url } : {}),
      ...(title ? { title } : {}),
    });
  }
}
