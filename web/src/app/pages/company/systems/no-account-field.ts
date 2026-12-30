import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { toProblem } from '../../../api/problem';

/**
 * Why an MCP server was not taken as one that needs no account (`400 CREDENTIAL_REQUIRED`, ADR-0071):
 * its answer without a credential, and the way on where the server needs accounts after all.
 */
export function credentialRequiredMessage(error: unknown): string {
  const answer = (
    toProblem(error).detail ?? 'The server did not answer without a credential'
  ).trim();
  return `${answer.replace(/[.!?]?$/, '.')} Untick “Needs no account” to use accounts with it.`;
}

/**
 * "Needs no account" of an MCP server (ADR-0071), at its registration and on a change (ADR-0134):
 * the server checks no credential, so nobody connects an account on it. The server is asked first,
 * without a credential, and refused when it wants one ({@link credentialRequiredMessage}).
 */
@Component({
  selector: 'app-no-account-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <label class="flex items-start gap-2.5" [for]="fieldId()">
      <input
        type="checkbox"
        class="accent-primary mt-1 size-4 shrink-0"
        [id]="fieldId()"
        [attr.data-testid]="fieldId()"
        [attr.aria-describedby]="fieldId() + '-hint'"
        [checked]="noAccount()"
        (change)="noAccount.set($any($event.target).checked)"
      />
      <span class="flex flex-col gap-0.5">
        <span class="text-sm font-medium">Needs no account</span>
        <span class="text-muted-foreground text-xs text-pretty" [id]="fieldId() + '-hint'">
          @if (personal()) {
            The server checks no credential, like a public one. Your conversations call it without
            one, and you connect no account.
          } @else {
            The server checks no credential, like a public one or one that only Tinfirm’s network
            reaches. Runs call it without one, and nobody connects an account or names one in a
            trigger.
          }
          Tinfirm checks that it answers first, and reads its tools.
        </span>
      </span>
    </label>
  `,
})
export class NoAccountField {
  readonly fieldId = input.required<string>();
  /** The caller's own server, which only their conversations use. */
  readonly personal = input(false);
  readonly noAccount = model(false);
}
