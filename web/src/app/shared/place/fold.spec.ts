import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { settle } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { ChoicePill } from './choice-pill';
import { FIND } from './find';
import { Fold } from './fold';

@Component({
  imports: [ChoicePill, FIND, Fold],
  template: `
    <app-find-button label="Search agents" [(open)]="finding" [(q)]="q" />
    <app-find label="Search agents" [open]="finding()" [(q)]="q" />
    <app-fold name="Instructions" value="27 lines" [(open)]="open"><p>Read first.</p></app-fold>
    <app-choice-pill
      inputId="merge"
      label="Merge on GitHub"
      [options]="[
        { value: '', label: 'Allowed' },
        { value: 'ASK', label: 'Asks first' },
      ]"
      [disabled]="disabled()"
      [(value)]="choice"
    />
  `,
})
class Host {
  readonly finding = signal(false);
  readonly q = signal('');
  readonly open = signal(false);
  readonly choice = signal('');
  readonly disabled = signal(false);
}

describe('the small parts of a page (ADR-0146)', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let el: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [Host] });
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    await settle();
  });

  it('folds what a row tells in short, and opens it under the row', async () => {
    const row = el.querySelector<HTMLButtonElement>('app-fold button')!;
    expect(words(row)).toBe('Instructions 27 lines');
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('app-fold p')).toBeNull();
    row.click();
    await settle();
    expect(host.open()).toBe(true);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector(`#${row.getAttribute('aria-controls')} p`)?.textContent).toBe(
      'Read first.',
    );
  });

  it('opens the search, and clears it when it closes', async () => {
    expect(el.querySelector('app-find')?.classList).toContain('hidden');
    const button = el.querySelector<HTMLButtonElement>('app-find-button button')!;
    expect(button.getAttribute('aria-label')).toBe('Search agents');
    button.click();
    await settle();
    const input = el.querySelector<HTMLInputElement>('app-find input')!;
    input.value = 'release';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(host.q()).toBe('release');
    expect(el.querySelector('app-find')?.classList).not.toContain('hidden');
    button.click();
    await settle();
    expect(host.q()).toBe('');
    expect(el.querySelector('app-find')?.classList).toContain('hidden');
  });

  it('is one control for a choice, named by what it is the choice of', async () => {
    const select = el.querySelector<HTMLSelectElement>('#merge')!;
    expect(el.querySelector('label[for=merge]')?.textContent).toBe('Merge on GitHub');
    select.value = 'ASK';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(host.choice()).toBe('ASK');
    host.disabled.set(true);
    await settle();
    expect(select.disabled).toBe(true);
  });
});
