import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { settle } from '../testing/test-helpers';
import { ConfirmDialog } from './confirm-dialog';

@Component({
  imports: [ConfirmDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-confirm-dialog
      [open]="open()"
      heading="Remove {{ name() }}?"
      confirmLabel="Remove it"
      [busy]="busy()"
      [blocked]="blocked()"
      [error]="error()"
      testId="ask"
      confirmTestId="go"
      errorTestId="refused"
      (confirm)="confirmed()"
      (closed)="open.set(false)"
    >
      It stops at once.
      <span confirmDetails class="details">And its runs</span>
    </app-confirm-dialog>
  `,
})
class Host {
  readonly open = signal(false);
  readonly name = signal('Atlas');
  readonly busy = signal(false);
  readonly blocked = signal(false);
  readonly error = signal<string | null>(null);
  readonly confirmed = vi.fn();
}

describe('ConfirmDialog', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    await settle();
    return fixture.componentInstance;
  }

  const dialog = () => document.querySelector<HTMLElement>('[data-testid=ask]');
  const go = () => document.querySelector<HTMLButtonElement>('[data-testid=go]')!;
  const cancel = () =>
    [...dialog()!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!;

  it('names the step, what it does and what else the choice needs', async () => {
    const host = await render();
    expect(dialog()).toBeNull();

    host.open.set(true);
    await settle();

    expect(dialog()!.querySelector('h2')!.textContent).toBe('Remove Atlas?');
    expect(dialog()!.querySelector('p')!.textContent!.trim()).toBe('It stops at once.');
    expect(dialog()!.querySelector('.details')!.textContent).toBe('And its runs');
    expect(go().textContent!.trim()).toBe('Remove it');

    go().click();
    expect(host.confirmed).toHaveBeenCalledTimes(1);
  });

  it('waits while the step runs, and stays open with the refusal', async () => {
    const host = await render();
    host.open.set(true);
    host.busy.set(true);
    await settle();
    expect(go().disabled).toBe(true);
    expect(cancel().disabled).toBe(true);

    host.busy.set(false);
    host.error.set('A run uses it.');
    await settle();
    expect(document.querySelector('[data-testid=refused]')!.textContent).toContain(
      'A run uses it.',
    );
    expect(go().disabled).toBe(false);
  });

  it('can still be cancelled when the step cannot be taken', async () => {
    const host = await render();
    host.open.set(true);
    host.blocked.set(true);
    await settle();
    expect(go().disabled).toBe(true);
    expect(cancel().disabled).toBe(false);

    cancel().click();
    await settle();
    expect(host.open()).toBe(false);
    expect(host.confirmed).not.toHaveBeenCalled();
  });
});
