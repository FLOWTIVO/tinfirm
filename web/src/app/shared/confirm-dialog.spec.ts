import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { problem, settle } from '../testing/test-helpers';
import { Confirmation, ConfirmDialog } from './confirm-dialog';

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

describe('Confirmation', () => {
  const gone = new HttpErrorResponse({ status: 404, error: problem(404) });

  it('takes the step once, and closes with what it was about', async () => {
    const removing = new Confirmation<{ name: string }>();
    const atlas = { name: 'Atlas' };
    expect(await removing.run(() => Promise.resolve())).toBeNull();

    removing.ask(atlas);
    expect(removing.open()).toBe(true);

    let finish!: () => void;
    const step = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const done = removing.run(step);
    expect(removing.busy()).toBe(true);
    expect(await removing.run(step)).toBeNull();

    finish();
    expect(await done).toBe(atlas);
    expect(step).toHaveBeenCalledExactlyOnceWith(atlas);
    expect(removing.busy()).toBe(false);
    expect(removing.open()).toBe(false);
    expect(removing.subject()).toBe(atlas);
  });

  it('stays open and says why when refused, until asked again', async () => {
    const removing = new Confirmation<string>();
    removing.ask('Atlas');

    expect(await removing.run(() => Promise.reject(gone), { 'status:404': 'Gone.' })).toBeNull();
    expect(removing.error()).toBe('Gone.');
    expect(removing.open()).toBe(true);

    await removing.run(
      () => Promise.reject(gone),
      (_, name) => `${name} is gone.`,
    );
    expect(removing.error()).toBe('Atlas is gone.');

    removing.ask('Boreas');
    expect(removing.error()).toBeNull();
  });
});
