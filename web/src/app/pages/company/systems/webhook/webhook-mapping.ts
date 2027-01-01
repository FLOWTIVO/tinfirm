import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleCheck, lucideMinus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../../api/generated/api';
import { tryWebhookMapping, updateSystem } from '../../../../api/generated/functions';
import type {
  ExternalSystem,
  WebhookDelivery,
  WebhookMapped,
  WebhookMapping as Mapping,
} from '../../../../api/generated/models';
import { problemMessage, toProblem } from '../../../../api/problem';
import { Notify } from '../../../../core/notify';
import { ErrorAlert } from '../../../../shared/error-alert';
import { FIELDS } from '../../../../shared/place/fields';
import { Fold } from '../../../../shared/place/fold';
import { Notice } from '../../../../shared/place/notice';
import { PANEL } from '../../../../shared/place/panel';

export type MappingField = keyof Mapping;

/** The mapping's fields in order, what each one reads, and an example pointer. */
export const MAPPING_FIELDS: readonly {
  key: MappingField;
  label: string;
  hint: string;
  example: string;
}[] = [
  {
    key: 'event',
    label: 'Event',
    hint: 'What happened; a trigger picks deliveries by it.',
    example: '/action',
  },
  {
    key: 'subjectKey',
    label: 'What it is about',
    hint: 'A key: one conversation per trigger and key, and echoes of its own writes are recognised.',
    example: '/issue/key',
  },
  {
    key: 'subjectTitle',
    label: 'Its title',
    hint: 'Shown with the key.',
    example: '/issue/title',
  },
  {
    key: 'subjectUrl',
    label: 'Its address',
    hint: 'An http(s) link to it.',
    example: '/issue/url',
  },
  {
    key: 'actorId',
    label: 'Sender’s ID',
    hint: 'Who did it, as the sender says: never proof.',
    example: '/user/id',
  },
  { key: 'actorName', label: 'Sender’s name', hint: 'As the sender says.', example: '/user/name' },
  {
    key: 'text',
    label: 'Text',
    hint: 'The words the agent reads first.',
    example: '/comment/body',
  },
  {
    key: 'deliveryId',
    label: 'Delivery ID',
    hint: 'A secret-header sender without webhook-id: repeats are recognised by it, else by the body.',
    example: '/id',
  },
];

/** A JSON Pointer as the server takes it (RFC 6901): empty, or segments after a /, ~ only as ~0 or ~1. */
export function isPointer(value: string): boolean {
  return value === '' || /^(\/([^~/]|~[01])*)+$/.test(value);
}

/** What a pointer finds in a body, as text; null where nothing a field can take is there. */
export function readPointer(body: unknown, pointer: string): string | null {
  if (!pointer || !isPointer(pointer)) return null;
  let at: unknown = body;
  for (const segment of pointer.slice(1).split('/')) {
    const key = segment.replaceAll('~1', '/').replaceAll('~0', '~');
    at = typeof at === 'object' && at !== null ? (at as Record<string, unknown>)[key] : undefined;
  }
  return ['string', 'number', 'boolean'].includes(typeof at) && at !== '' ? String(at) : null;
}

/** The mapping a save sends: every field, a blank one as none (a mapping is replaced whole). */
export function mappingBody(model: Record<MappingField, string>): Mapping {
  const body: Mapping = {};
  for (const { key } of MAPPING_FIELDS) {
    const value = model[key].trim();
    body[key] = value ? value : null;
  }
  return body;
}

function modelOf(mapping: Mapping | undefined): Record<MappingField, string> {
  return Object.fromEntries(MAPPING_FIELDS.map(({ key }) => [key, mapping?.[key] ?? ''])) as Record<
    MappingField,
    string
  >;
}

/**
 * A webhook's mapping (package 5, §5.12): JSON Pointers into a delivery's body, one per value a
 * trigger and its conversation read, and nothing else (no expressions); beside each what it finds in
 * the last delivery, as typed. The page has its two buttons: Save (`form="mapping-form"`) and Try it
 * (`openTry`), where `POST …/webhook/map` answers what the saved mapping reads in a body and which
 * triggers would fire, storing and firing nothing.
 */
@Component({
  selector: 'app-webhook-mapping',
  imports: [
    ErrorAlert,
    Fold,
    HlmButton,
    HlmInput,
    HlmSpinner,
    HlmTextarea,
    NgIcon,
    Notice,
    ...FIELDS,
    ...PANEL,
  ],
  providers: [provideIcons({ lucideCircleCheck, lucideMinus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'webhook-mapping' },
  template: `
    <p class="text-muted-foreground px-4 py-3 text-[0.8125rem] text-pretty @2xl:px-4.5">
      Where each value is in what {{ system().name }} sends, such as
      <code class="font-mono">/issue/key</code>.
    </p>
    @if (saveError(); as message) {
      <div class="px-4 pb-3">
        <app-error-alert testId="mapping-error" [message]="message" />
      </div>
    }
    <form id="mapping-form" class="divide-y border-t" novalidate (submit)="save($event)">
      <div
        class="text-muted-foreground hidden grid-cols-[9.5rem_minmax(0,19rem)_minmax(0,1fr)] gap-4 px-4.5 py-2 text-xs font-semibold @2xl:grid"
        aria-hidden="true"
      >
        <span>Value</span><span>Where it is</span><span>In the last delivery</span>
      </div>
      @for (field of fields; track field.key) {
        <div
          class="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-2 @2xl:grid-cols-[9.5rem_minmax(0,19rem)_minmax(0,1fr)] @2xl:gap-x-4 @2xl:px-4.5"
        >
          <label class="text-sm font-semibold" [for]="'mapping-' + field.key">{{
            field.label
          }}</label>
          <input
            hlmInput
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            [id]="'mapping-' + field.key"
            [placeholder]="canManage() ? field.example : 'Nothing'"
            [value]="model()[field.key]"
            [readOnly]="!canManage()"
            [attr.aria-invalid]="!!fieldError(field.key)"
            [attr.aria-describedby]="'mapping-' + field.key + '-found'"
            (input)="set(field.key, $event)"
          />
          <p
            class="text-muted-foreground truncate text-[0.8125rem] @max-2xl:col-start-2 @max-2xl:empty:hidden"
            [id]="'mapping-' + field.key + '-found'"
            [class.text-destructive]="!!fieldError(field.key)"
            [class.whitespace-normal]="!!fieldError(field.key)"
            [attr.role]="fieldError(field.key) ? 'alert' : null"
            [attr.data-testid]="'mapping-' + field.key + '-found'"
          >
            {{ fieldError(field.key) ?? found()[field.key] }}
          </p>
        </div>
      }
    </form>
    <app-fold class="border-t" name="What each value is for" value="And what counts as empty">
      <dl class="flex flex-col gap-2 text-sm">
        @for (field of fields; track field.key) {
          <div>
            <dt class="font-semibold">{{ field.label }}</dt>
            <dd class="text-muted-foreground text-pretty">{{ field.hint }}</dd>
          </div>
        }
      </dl>
      <p class="text-muted-foreground pt-2 text-sm text-pretty">
        A text, a number or true/false is read as text; anything else, or nothing there, is empty.
      </p>
    </app-fold>

    <app-panel
      testId="mapping-try"
      heading="Try it"
      [open]="tryOpen()"
      (closed)="tryOpen.set(false)"
    >
      <div class="flex flex-col gap-4">
        @if (dirty()) {
          <app-notice data-testid="mapping-try-saved"
            >What you changed is not saved yet: a try uses the saved mapping.</app-notice
          >
        }
        <app-field
          for="mapping-sample"
          [name]="'What ' + system().name + ' would send'"
          [hint]="
            (usesLast() ? 'The last delivery. ' : 'JSON. ') + 'Nothing is stored and nothing fires.'
          "
          [error]="sampleError()"
        >
          <textarea
            hlmTextarea
            id="mapping-sample"
            class="max-h-72 min-h-32 font-mono text-xs"
            spellcheck="false"
            placeholder='{ "action": "opened", "issue": { "key": "OPS-7", "title": "Disk full" } }'
            [value]="sample()"
            (input)="setSample($event)"
          ></textarea>
        </app-field>
        <div role="status" aria-live="polite" class="flex flex-col gap-3 empty:hidden">
          @if (mapped(); as m) {
            @if (m.failure) {
              <app-notice
                tone="fail"
                heading="The mapping cannot read this body"
                data-testid="mapping-failure"
                >{{ m.failure }}</app-notice
              >
            } @else {
              <dl
                class="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-xl border px-3.5 py-2.5 text-sm"
                data-testid="mapping-result"
              >
                @for (row of readRows(m); track row.label) {
                  <dt class="text-muted-foreground">{{ row.label }}</dt>
                  <dd class="wrap-anywhere" [class.text-muted-foreground]="row.value === null">
                    {{ row.value ?? 'empty' }}
                  </dd>
                }
              </dl>
              <div data-testid="mapping-triggers" class="text-[0.9375rem]">
                @if (m.triggers.length === 0) {
                  <p>No trigger starts on it yet: a delivery like it fires nothing.</p>
                } @else {
                  <ul class="flex flex-col gap-1.5">
                    @for (t of m.triggers; track t.triggerId) {
                      <li class="flex items-start gap-2.5" [attr.data-matches]="t.matches">
                        <ng-icon
                          class="mt-0.5 shrink-0 text-lg"
                          aria-hidden="true"
                          [name]="t.matches ? 'lucideCircleCheck' : 'lucideMinus'"
                          [class]="t.matches ? 'text-success' : 'text-muted-foreground'"
                        />
                        <span class="text-pretty"
                          ><strong class="font-semibold">{{ t.name }}</strong
                          >{{ t.matches ? ' would fire' : ' would not fire' }}</span
                        >
                      </li>
                    }
                  </ul>
                }
              </div>
            }
          }
        </div>
      </div>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="tryOpen.set(false)"
      >
        Close
      </button>
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="mapping-try-run"
        [disabled]="trying() || !sample().trim()"
        (click)="tryIt()"
      >
        @if (trying()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{ mapped() ? 'Try again' : 'Try it' }}
      </button>
    </app-panel>
  `,
})
export class WebhookMapping {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** The last delivery, for what each value would be; its body is kept for a day. */
  readonly latest = input<WebhookDelivery | null>(null);
  readonly saved = output<ExternalSystem>();

  protected readonly fields = MAPPING_FIELDS;
  protected readonly model = signal<Record<MappingField, string>>(modelOf(undefined));
  private readonly savedModel = computed(() => modelOf(this.system().webhook?.mapping));
  readonly dirty = computed(() =>
    MAPPING_FIELDS.some(({ key }) => this.model()[key].trim() !== this.savedModel()[key]),
  );
  private readonly serverField = signal<{ key: string; message: string } | null>(null);
  readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  constructor() {
    // The fields follow the saved mapping, read again after a save.
    effect(() => {
      const saved = this.savedModel();
      untracked(() => this.model.set({ ...saved }));
    });
  }

  protected fieldError(key: MappingField): string | null {
    if (!isPointer(this.model()[key].trim())) {
      return 'A JSON Pointer: / and the names in the body, such as /issue/key.';
    }
    const server = this.serverField();
    return server?.key === key ? server.message : null;
  }

  protected set(key: MappingField, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.serverField.set(null);
    this.model.update((m) => ({ ...m, [key]: value }));
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving() || MAPPING_FIELDS.some(({ key }) => this.fieldError(key))) return;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const system = await this.api.invoke(updateSystem, {
        companyId: this.companyId(),
        systemId: this.system().id,
        body: { webhook: { mapping: mappingBody(this.model()) } },
      });
      this.saved.emit(system);
      this.notify.success('The mapping is saved');
    } catch (error) {
      const problem = toProblem(error);
      const field = MAPPING_FIELDS.find(({ key }) => problem.detail?.includes(`mapping.${key} `));
      if (problem.code === 'MAPPING_INVALID' && field) {
        this.serverField.set({
          key: field.key,
          message: 'Not a JSON Pointer, such as /issue/key.',
        });
      } else {
        this.saveError.set(problemMessage(error));
      }
    } finally {
      this.saving.set(false);
    }
  }

  /** What each value is in the last delivery, as the pointers are typed now. */
  protected readonly found = computed(() => {
    const body = this.latest()?.body;
    const model = this.model();
    return Object.fromEntries(
      MAPPING_FIELDS.map(({ key }) => [key, body ? readPointer(body, model[key].trim()) : null]),
    ) as Record<MappingField, string | null>;
  });

  // --- Try it ---------------------------------------------------------------------------------

  protected readonly tryOpen = signal(false);
  protected readonly sample = signal('');
  /** The sample is still the last delivery's body. */
  protected readonly usesLast = signal(false);
  protected readonly sampleError = signal<string | null>(null);
  protected readonly trying = signal(false);
  protected readonly mapped = signal<WebhookMapped | null>(null);

  /** Opens the try, with the last delivery's body to start from. */
  openTry(): void {
    const body = this.latest()?.body;
    if (body && !this.sample().trim()) {
      this.sample.set(JSON.stringify(body, null, 2));
      this.usesLast.set(true);
    }
    this.mapped.set(null);
    this.sampleError.set(null);
    this.tryOpen.set(true);
  }

  protected setSample(event: Event): void {
    this.usesLast.set(false);
    this.sample.set((event.target as HTMLTextAreaElement).value);
    this.sampleError.set(null);
  }

  protected async tryIt(): Promise<void> {
    if (this.trying()) return;
    let body: unknown;
    try {
      body = JSON.parse(this.sample());
    } catch {
      this.sampleError.set('This is not JSON.');
      return;
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      this.sampleError.set('A delivery’s body is a JSON object, between { and }.');
      return;
    }
    this.trying.set(true);
    this.mapped.set(null);
    try {
      this.mapped.set(
        await this.api.invoke(tryWebhookMapping, {
          companyId: this.companyId(),
          systemId: this.system().id,
          body: body as Record<string, unknown>,
        }),
      );
    } catch (error) {
      this.sampleError.set(problemMessage(error));
    } finally {
      this.trying.set(false);
    }
  }

  protected readRows(mapped: WebhookMapped): { label: string; value: string | null }[] {
    return MAPPING_FIELDS.map(({ key, label }) => ({ label, value: mapped[key] ?? null }));
  }
}
