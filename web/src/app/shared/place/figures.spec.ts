import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { settle } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { Choice, Tick } from './choice';
import { type Column, Columns } from './columns';
import { CopyField, Field } from './field';
import { Measure } from './measure';

/** The parts that compare amounts and take input, as the pages put them together. */
@Component({
  imports: [Choice, Columns, CopyField, Field, Measure, Tick],
  template: `
    <app-columns label="$40 in 4 days" [columns]="columns()" />
    <a app-measure heading="gpt-5" amount="$3" [share]="0.3" [figures]="['10', '20']"></a>
    <div
      app-measure
      heading="Alice"
      kind="Service account"
      note="this month"
      amount="$60"
      of="$50"
      meter="Alice’s budget"
      tone="fail"
      [share]="1.2"
    ></div>
    <app-field for="cap" label="Cap" hint="In US dollars" [error]="error()">
      <input id="cap" />
    </app-field>
    <label app-choice heading="Everyone" note="All members"><input type="radio" /></label>
    <label app-tick name="gpt-5" [count]="2"><input type="checkbox" /></label>
    <app-copy-field label="Base URL" value="https://acme.example.com/scim" testId="base" />
  `,
})
class Host {
  readonly error = signal('');
  readonly columns = signal<Column[]>([
    { label: '1 Dec', value: 0, text: '$0' },
    { label: '2 Dec', value: 30, text: '$30' },
    { label: '3 Dec', value: 0.1, text: '$0.10' },
    { label: '4 Dec', value: 9.9, text: '$9.90' },
  ]);
}

describe('The parts that show amounts and take input', () => {
  async function render() {
    TestBed.configureTestingModule({ imports: [Host] });
    const fixture = TestBed.createComponent(Host);
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    return {
      host: fixture.componentInstance,
      one: (selector: string) => el.querySelector<HTMLElement>(selector)!,
      all: (selector: string) => [...el.querySelectorAll<HTMLElement>(selector)],
    };
  }

  it('draws columns against the highest, and marks the first, the middle and the last', async () => {
    const { all, one, host } = await render();
    const heights = () =>
      all('app-columns [class*="rounded-t"]').map((c) => Math.round(parseFloat(c.style.height)));
    // The highest leaves room for its name; the lowest still shows.
    expect(heights()).toEqual([0, 78, 2, 26]);
    expect(all('app-columns > div:last-child span').map((s) => words(s))).toEqual([
      '1 Dec',
      '2 Dec',
      '4 Dec',
    ]);
    expect(one('app-columns').getAttribute('aria-label')).toBe('$40 in 4 days');
    host.columns.update((columns) => columns.map((c) => ({ ...c, value: 0 })));
    await settle();
    expect(heights()).toEqual([0, 0, 0, 0]);
  });

  it('reads a bar as a meter only where it measures a limit', async () => {
    const { one } = await render();
    const share = one('a[app-measure] app-bar');
    expect(share.getAttribute('aria-hidden')).toBe('true');
    expect(share.getAttribute('role')).toBeNull();
    const meter = one('div[app-measure] [role=meter]');
    expect(meter.getAttribute('aria-label')).toBe('Alice’s budget');
    expect(meter.getAttribute('aria-valuetext')).toBe('$60 of $50');
    // Over the limit the bar is full, no more.
    expect(meter.getAttribute('aria-valuenow')).toBe('100');
    expect(words(one('div[app-measure]'))).toBe('Alice $60 of $50 Service account · this month');
  });

  it('reads a field’s help and its problem with its control', async () => {
    const { one, host } = await render();
    const input = one('#cap');
    expect(one('app-field label').getAttribute('for')).toBe('cap');
    expect(input.getAttribute('aria-describedby')).toBe('cap-help');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    host.error.set('Enter an amount.');
    await settle();
    expect(input.getAttribute('aria-describedby')).toBe('cap-error cap-help');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(words(one('#cap-error'))).toBe('Enter an amount.');
  });

  it('labels a choice, a line to tick and a value to copy', async () => {
    const { one } = await render();
    expect(words(one('label[app-choice]'))).toBe('Everyone All members');
    expect(words(one('label[app-tick]'))).toBe('gpt-5 2');
    expect(words(one('[data-testid=base]'))).toBe('https://acme.example.com/scim');
    expect(one('app-copy-field button').getAttribute('aria-label')).toBe('Copy base URL');
  });
});
