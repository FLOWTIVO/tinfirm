import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { describe, expect, it } from 'vitest';
import { Field } from './field';

@Component({
  imports: [Field, HlmTextarea],
  template: `
    <app-field for="why" label="Why" hint="Kept in the audit log." [error]="error()">
      <textarea hlmTextarea id="why"></textarea>
    </app-field>
  `,
})
class Host {
  readonly error = signal<string | null>(null);
}

describe('Field', () => {
  it('reads its hint, and what is wrong, with the control', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const control = el.querySelector('textarea')!;
    const described = () =>
      (control.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => el.querySelector(`[id="${id}"]`)?.textContent?.trim())
        .filter(Boolean);
    expect(el.querySelector('label')?.getAttribute('for')).toBe('why');
    expect(described()).toEqual(['Kept in the audit log.']);
    expect(control.getAttribute('aria-invalid')).not.toBe('true');

    fixture.componentInstance.error.set('Say why.');
    await fixture.whenStable();
    expect(described()).toContain('Say why.');
    expect(control.getAttribute('aria-invalid')).toBe('true');
  });
});
