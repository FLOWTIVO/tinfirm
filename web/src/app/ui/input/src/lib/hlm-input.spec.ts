import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { HlmTextarea } from '../../../textarea/src/lib/hlm-textarea';
import { HlmInput } from './hlm-input';

@Component({
  imports: [HlmInput, HlmTextarea],
  template: `
    <input hlmInput [aria-describedby]="hint" />
    <textarea hlmTextarea aria-describedby="written"></textarea>
  `,
})
class Host {
  readonly hint = 'bound';
}

describe('HlmInput and HlmTextarea', () => {
  it('keep the description a page gives them, for a screen reader', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('input')?.getAttribute('aria-describedby')).toBe('bound');
    expect(el.querySelector('textarea')?.getAttribute('aria-describedby')).toBe('written');
  });
});
