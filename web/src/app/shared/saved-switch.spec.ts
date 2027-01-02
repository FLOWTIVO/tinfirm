import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { problem } from '../testing/test-helpers';
import { SavedSwitch } from './saved-switch';

describe('SavedSwitch', () => {
  const saved = signal(false);
  const refuse = (status: number) => () =>
    Promise.reject(new HttpErrorResponse({ status, error: problem(status) }));

  beforeEach(() => saved.set(false));

  it('shows what was picked while it saves, then what the server holds', async () => {
    let finish!: () => void;
    const save = vi.fn((value: boolean) =>
      new Promise<void>((resolve) => (finish = resolve)).then(() => saved.set(value)),
    );
    const line = new SavedSwitch(saved, save);
    const turning = line.turn(true);
    expect([line.on(), line.saving()]).toEqual([true, true]);
    // Not twice at once.
    await line.turn(false);
    expect(save).toHaveBeenCalledOnce();
    finish();
    await turning;
    expect([line.on(), line.saving(), line.error()]).toEqual([true, false, null]);
  });

  it('goes back when it is refused, and says why', async () => {
    const line = new SavedSwitch(saved, refuse(403));
    await line.turn(true);
    expect(line.on()).toBe(false);
    expect(line.error()).toBe('Only owners and admins change this setting.');

    const own = new SavedSwitch(saved, refuse(404), { 'status:404': 'It is gone.' });
    await own.turn(true);
    expect(own.error()).toBe('It is gone.');
  });

  it('shows what is asked about, and goes back without a yes', () => {
    const line = new SavedSwitch(saved, vi.fn());
    line.pick(true);
    expect(line.on()).toBe(true);
    line.putBack();
    expect(line.on()).toBe(false);
  });
});
