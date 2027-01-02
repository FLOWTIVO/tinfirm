import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { toProblem } from '../../../api/problem';
import { SwitchRow } from '../../../shared/place/fields';

/**
 * Why an MCP server was not taken as one that needs no account (`400 CREDENTIAL_REQUIRED`, ADR-0071):
 * its answer without a credential, and the way on where the server needs accounts after all.
 */
export function credentialRequiredMessage(error: unknown): string {
  const answer = (
    toProblem(error).detail ?? 'The server did not answer without a credential'
  ).trim();
  return `${answer.replace(/[.!?]?$/, '.')} Turn “Needs no account” off to use accounts with it.`;
}

/**
 * "Needs no account" of an MCP server (ADR-0071), at its registration and on a change (ADR-0134):
 * the server checks no credential, so nobody connects an account on it. The server is asked first,
 * without a credential, and refused when it wants one ({@link credentialRequiredMessage}).
 */
@Component({
  selector: 'app-no-account-field',
  imports: [SwitchRow],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <app-switch
      heading="Needs no account"
      [note]="
        (personal() ? 'Your agents call it without a token.' : 'Agents call it without a token.') +
        ' Tinfirm checks that it answers first, and reads its tools.'
      "
      [inputId]="fieldId()"
      [testId]="fieldId()"
      [checked]="noAccount()"
      (picked)="noAccount.set($event)"
    />
  `,
})
export class NoAccountField {
  readonly fieldId = input.required<string>();
  /** The caller's own server, which only their conversations use. */
  readonly personal = input(false);
  readonly noAccount = model(false);
}
