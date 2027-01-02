import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import type { AuditEvent } from '../api/generated/models';
import {
  actorView,
  GENESIS_HASH,
  longTime,
  type PrincipalKind,
  targetNoun,
  targetView,
} from './audit-event-view';
import { allowedWords, auditSentence } from './audit-words';
import { CopyButton } from './copy-button';
import { CopyField } from './place/field';
import { Folded } from './place/folded';
import { PANEL } from './place/panel';
import { Fact } from './place/rows';
import type { CompanyAuditQuery } from './audit-log';

/** A filter one entry offers: its person, its target, whom it is about, its conversation. */
export type AuditQuickFilter = Pick<
  CompanyAuditQuery,
  'actorType' | 'actorId' | 'targetType' | 'targetId' | 'conversationId' | 'principalId'
>;

interface Quick {
  readonly label: string;
  readonly filter: AuditQuickFilter;
}

/**
 * The filters an entry offers: its person, its target, everything about its principal (what they
 * did, what was done to them, what names them), its conversation. Those of its run have a button of
 * their own.
 */
export function quickFilters(event: AuditEvent, instance = false): Quick[] {
  const quick: Quick[] = [];
  if (event.actor.type === 'USER' && event.actor.id) {
    const actor = actorView(event.actor);
    quick.push({
      label: actor.muted ? 'By this person' : `By ${actor.name}`,
      filter: { actorType: 'USER', actorId: event.actor.id },
    });
  }
  if (event.targetType && event.targetType !== 'run') {
    quick.push({
      label: `On this ${targetNoun(event.targetType, instance).toLowerCase()}`,
      filter: { targetType: event.targetType, targetId: event.targetId ?? undefined },
    });
  }
  if (
    (event.targetType === 'principal' || event.targetType === 'principal_model_key') &&
    event.targetId
  ) {
    quick.push({
      label: event.targetName ? `About ${event.targetName}` : 'About them',
      filter: { principalId: event.targetId },
    });
  }
  const conversationId = event.details?.['conversationId'];
  if (typeof conversationId === 'string' && conversationId) {
    quick.push({ label: 'In this conversation', filter: { conversationId } });
  }
  return quick;
}

/**
 * One entry of the audit log, in a panel: when, who, what and on what, in words and by their ids;
 * the entry as it is stored; the hashes that chain it to the one before, with Copy; and, where the
 * log can be filtered, what to show only.
 */
@Component({
  selector: 'app-audit-entry',
  imports: [HlmButton, CopyButton, CopyField, Fact, Folded, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="audit-entry"
      [open]="event() !== null"
      [heading]="view()?.sentence ?? ''"
      (closed)="closed.emit()"
    >
      @if (view(); as v) {
        <div class="flex flex-col gap-4.5">
          <dl>
            <div app-fact name="When">{{ v.when }}</div>
            <div app-fact name="Who">
              {{ v.actor.name }}, {{ v.actor.noun }}
              @if (v.event.actor.id) {
                <span [class]="id">{{ v.event.actor.id }}</span>
              }
            </div>
            <div app-fact name="What">
              <span class="font-mono text-[0.8125rem]" data-testid="entry-action">{{
                v.event.action
              }}</span>
            </div>
            @if (v.target; as target) {
              <div app-fact name="On">
                {{ target.noun }}{{ target.name ? ' ' + target.name : '' }}
                @if (target.id) {
                  <span [class]="id">{{ target.id }}</span>
                }
              </div>
            }
            @if (v.allowed; as allowed) {
              <div app-fact name="Allowed" data-testid="entry-allowed">{{ allowed }}</div>
            }
            <div app-fact name="Entry">
              <span class="font-mono text-[0.8125rem]">{{ v.event.seq }}</span>
            </div>
          </dl>

          <section class="flex flex-col gap-2" aria-labelledby="entry-stored-title">
            <div class="flex items-center justify-between gap-3">
              <h3 id="entry-stored-title" [class]="title">As it is stored</h3>
              <app-copy-button
                label="Copy"
                ariaLabel="Copy the entry as it is stored"
                [value]="v.stored"
              />
            </div>
            <pre
              class="bg-code focus-visible:ring-ring/50 max-h-72 overflow-auto rounded-[10px] border px-3.5 py-3 font-mono text-xs leading-[1.65] outline-none focus-visible:ring-3 focus-visible:ring-inset"
              tabindex="0"
              aria-label="The entry as it is stored"
              data-testid="entry-stored"
              >{{ v.stored }}</pre>
          </section>

          @if (filterable() && v.quick.length > 0) {
            <section class="flex flex-col gap-2" aria-labelledby="entry-only-title">
              <h3 id="entry-only-title" [class]="title">Show only</h3>
              <ul class="flex flex-wrap gap-2">
                @for (quick of v.quick; track quick.label) {
                  <li>
                    <button
                      hlmBtn
                      variant="outline"
                      size="sm"
                      type="button"
                      class="max-md:h-11"
                      data-testid="quick-filter"
                      (click)="filterBy.emit(quick.filter)"
                    >
                      {{ quick.label }}
                    </button>
                  </li>
                }
              </ul>
            </section>
          }

          <app-folded heading="How it is chained" data-testid="entry-chain">
            <div class="flex flex-col gap-3.5 pt-1.5">
              <app-copy-field
                wrap
                label="Hash"
                testId="entry-hash"
                [value]="v.event.hash"
                hint="Made from what is stored above and the hash of the entry before."
              />
              <app-copy-field
                wrap
                label="Hash of the entry before"
                testId="entry-previous-hash"
                [value]="v.event.prevHash"
                [hint]="v.first ? 'This is the first entry: none comes before it.' : ''"
              />
            </div>
          </app-folded>
        </div>
      }
      @if (runId(); as run) {
        <button
          panelFoot
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          data-testid="entry-run"
          (click)="filterBy.emit({ targetType: 'run', targetId: run })"
        >
          Everything in this run
        </button>
      }
    </app-panel>
  `,
})
export class AuditEntry {
  /** The entry to show; null closes the panel. */
  readonly event = input.required<AuditEvent | null>();
  /** Which principals are members and which service accounts, where the page knows it. */
  readonly principalKinds = input<ReadonlyMap<string, PrincipalKind>>(new Map());
  /** Of the instance's own log, whose users are users. */
  readonly instance = input(false, { transform: booleanAttribute });
  /** Whether the log can be filtered: it offers what to show only. */
  readonly filterable = input(false, { transform: booleanAttribute });
  readonly filterBy = output<AuditQuickFilter>();
  readonly closed = output<void>();

  protected readonly id =
    'text-muted-foreground block font-mono text-xs leading-[1.125rem] break-all';
  protected readonly title =
    'text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold';

  /** The last one stays while the panel closes. */
  private readonly shown = linkedSignal<AuditEvent | null, AuditEvent | null>({
    source: this.event,
    computation: (event, previous) => event ?? previous?.value ?? null,
  });

  protected readonly view = computed(() => {
    const event = this.shown();
    if (!event) return null;
    const target = targetView(event, this.principalKinds(), this.instance());
    const { id, seq, occurredAt, actor, action, targetType, targetId, details } = event;
    return {
      event,
      sentence: auditSentence(event, target),
      when: longTime(occurredAt),
      actor: actorView(actor),
      target,
      allowed: allowedWords(event),
      // As stored: the target's name is read now, and the hashes have a place of their own.
      stored: JSON.stringify(
        { id, seq, occurredAt, actor, action, targetType, targetId, details },
        null,
        2,
      ),
      first: event.prevHash === GENESIS_HASH,
      quick: quickFilters(event, this.instance()),
    };
  });

  protected readonly runId = computed(() => {
    const event = this.shown();
    return this.filterable() && event?.targetType === 'run' ? (event.targetId ?? null) : null;
  });
}
