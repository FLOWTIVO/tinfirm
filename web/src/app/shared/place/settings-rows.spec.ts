import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { typeInto } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { NumberRow } from './number-row';
import { SaveFoot } from './save-foot';
import { SwitchRow } from './switch-row';

/** The lines of a settings page, and its foot while something is not saved. */
@Component({
  imports: [NumberRow, SaveFoot, SwitchRow],
  template: `
    <app-switch-row
      inputId="mail"
      name="Mail"
      note="Agents read it"
      [on]="on()"
      [disabled]="locked()"
      (turned)="on.set($event)"
    />
    <app-number-row
      inputId="days"
      name="Keep for"
      note="At least 30"
      unit="days"
      [was]="was()"
      [error]="error()"
      [(value)]="days"
    />
    <app-save-foot
      [changes]="['Keep for: 90 days, was 30']"
      [blocked]="error()"
      (save)="saved()"
      (discard)="days.set('30')"
    />
  `,
})
class Host {
  readonly on = signal(false);
  readonly locked = signal(false);
  readonly days = signal('30');
  readonly was = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly saved = vi.fn();
}

describe('the lines of a settings page', () => {
  let fixture: ComponentFixture<Host>;
  let el: HTMLElement;
  let host: Host;
  const one = <E extends HTMLElement>(selector: string) => el.querySelector<E>(selector)!;
  const button = (testId: string) => one<HTMLButtonElement>(`[data-testid=${testId}]`);

  beforeEach(async () => {
    fixture = TestBed.createComponent(Host);
    el = fixture.nativeElement;
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('turn a switch by its whole line, which also describes it', async () => {
    const control = one('#mail');
    expect(words(one(`#${control.getAttribute('aria-describedby')}`))).toBe('Agents read it');
    one('label[for=mail]').click();
    await fixture.whenStable();
    expect(host.on()).toBe(true);
    host.locked.set(true);
    await fixture.whenStable();
    one('label[for=mail]').click();
    expect(host.on()).toBe(true);
  });

  it('say what a number limits, what it was, and what is wrong with it', async () => {
    const control = one<HTMLInputElement>('#days');
    const described = () => words(one(`#${control.getAttribute('aria-describedby')}`));
    expect(described()).toBe('At least 30');
    typeInto(control, '9');
    expect(host.days()).toBe('9');
    host.was.set('30');
    await fixture.whenStable();
    expect(described()).toBe('Was 30');
    host.error.set('Keep it for at least 30 days.');
    await fixture.whenStable();
    expect(described()).toBe('Keep it for at least 30 days.');
    expect(control.getAttribute('aria-invalid')).toBe('true');
  });

  it('say what is not saved yet, and save it once nothing is wrong', async () => {
    expect(words(button('unsaved-changes'))).toBe('Not saved yet: Keep for: 90 days, was 30');
    button('save-changes').click();
    expect(host.saved).toHaveBeenCalledOnce();
    host.days.set('9');
    host.error.set('Keep it for at least 30 days.');
    await fixture.whenStable();
    expect(words(button('unsaved-changes'))).toBe('Keep it for at least 30 days.');
    expect(button('save-changes').disabled).toBe(true);
    button('discard-changes').click();
    expect(host.days()).toBe('30');
  });
});
