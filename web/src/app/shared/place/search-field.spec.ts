import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { settle, typeInto } from '../../testing/test-helpers';
import { SearchField } from './search-field';

@Component({
  imports: [SearchField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="sent.set(true)">
      <app-search-field label="Find a skill" inputId="find" [(q)]="q" />
    </form>
  `,
})
class Host {
  readonly q = signal('');
  readonly sent = signal(false);
}

describe('SearchField', () => {
  it('narrows as one types, and its Enter does not send the form around it', async () => {
    const fixture = TestBed.createComponent(Host);
    await settle();
    const field = fixture.nativeElement.querySelector('#find') as HTMLInputElement;
    expect(field.getAttribute('aria-label')).toBe('Find a skill');
    typeInto(field, 'wiki');
    await settle();
    expect(fixture.componentInstance.q()).toBe('wiki');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    field.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });
});
