import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucidePause, lucideTrash2 } from '@ng-icons/lucide';
import { fakeCurrentCompany, fakeScreen, settle } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { ActionsMenu, type MenuAction } from './actions-menu';
import { PANEL } from './panel';
import { PlacePage } from './place-page';
import { ROWS } from './rows';
import { SectionIndex } from './section-index';
import { THING } from './thing-page';

/** One screen with every part of ADR-0146, as a page of the app puts them together. */
@Component({
  imports: [RouterLink, ActionsMenu, PANEL, PlacePage, ROWS, SectionIndex, THING],
  providers: [provideIcons({ lucidePause, lucideTrash2 })],
  template: `
    <app-place-page id="systems" [beside]="beside()" [needs]="{ 'runner-hosts': 2 }">
      <button pageActions type="button">Add</button>
      <app-sheet>
        <app-row-group heading="Works" [count]="1">
          <li>
            <a
              app-row
              heading="GitHub"
              routerLink="s1"
              time="2026-12-15T09:00:00Z"
              [selected]="true"
            >
              <app-tile rowLead agent="Code reviewer" />
              <ng-container rowOver>MCP server</ng-container>
              <ng-container rowNote><app-state tone="good">Works</app-state> 12 tools</ng-container>
            </a>
          </li>
        </app-row-group>
      </app-sheet>
    </app-place-page>
    <app-thing-page
      heading="GitHub"
      backLabel="systems"
      [back]="['/c/c1/systems']"
      [tabs]="tabs"
      [(tab)]="tab"
      [beside]="thingBeside()"
      [leaves]="leaves()"
    >
      <app-actions-menu thingActions [actions]="actions" (picked)="picked.set($event)" />
      <p>{{ tab() }}</p>
      <app-section-index
        current="who"
        [items]="[
          { id: 'name', name: 'Name', value: 'GitHub' },
          { id: 'who', name: 'Who may use it', value: 'Nobody', tone: 'warn' },
        ]"
        (picked)="section.set($event)"
      />
      <button thingFoot type="button">Save</button>
    </app-thing-page>
    <app-panel heading="Rename" testId="rename" [open]="open()" (closed)="open.set(false)">
      <input aria-label="Name" />
      <button panelFoot type="button">Save name</button>
    </app-panel>
  `,
})
class Host {
  readonly beside = signal(false);
  readonly thingBeside = signal(false);
  readonly leaves = signal<'close' | 'none' | 'back'>('close');
  readonly tab = signal('tools');
  readonly open = signal(false);
  readonly picked = signal<string | null>(null);
  readonly section = signal<string | null>(null);
  readonly tabs = [
    { id: 'tools', label: 'Tools', count: 12 },
    { id: 'who', label: 'Who', count: 0 },
  ];
  readonly actions: MenuAction[] = [
    { id: 'pause', label: 'Pause', icon: 'lucidePause', note: 'Agents cannot use it' },
    { id: 'delete', label: 'Delete', icon: 'lucideTrash2', danger: true },
  ];
}

describe('The parts of a place’s pages', () => {
  async function render(phone = false) {
    fakeScreen(phone ? 24 : 64);
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        fakeCurrentCompany('ADMIN').provider,
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/c/c1/systems');
    const fixture = TestBed.createComponent(Host);
    await settle();
    return { el: fixture.nativeElement as HTMLElement, host: fixture.componentInstance };
  }

  const one = (el: ParentNode, selector: string) => el.querySelector<HTMLElement>(selector)!;

  afterEach(() => vi.unstubAllGlobals());

  it('names the place, and shows its tabs unless the list is beside an open page', async () => {
    const { el, host } = await render();
    expect(one(el, 'app-place-page h1').textContent?.trim()).toBe('Systems');
    const tabs = () => [...el.querySelectorAll('[data-testid=place-tabs] a')].map((a) => words(a));
    expect(tabs()).toEqual(['Systems', 'Service accounts', 'Runner hosts 2, needs someone']);
    expect(one(el, '[data-testid=place-tabs] [aria-current]').dataset['page']).toBe('systems');
    host.beside.set(true);
    await settle();
    expect(tabs()).toEqual([]);
  });

  it('reads a row as one link, and marks the one that is open', async () => {
    const { el } = await render();
    const row = one(el, 'a[app-row]');
    expect(words(row)).toMatch(/^CR MCP server .* GitHub Works 12 tools$/);
    expect(row.getAttribute('aria-current')).toBe('page');
    expect(one(el, 'app-row-group ul').getAttribute('aria-label')).toBe('Works');
  });

  it('leads back from a thing, closes it beside its list, or keeps it there', async () => {
    const { el, host } = await render();
    const way = () => el.querySelector('[data-testid=page-back]')?.getAttribute('aria-label');
    expect(way()).toBe('Back to systems');
    host.thingBeside.set(true);
    for (const [leaves, label] of [
      ['close', 'Close'],
      ['back', 'Back to systems'],
      ['none', undefined],
    ] as const) {
      host.leaves.set(leaves);
      await settle();
      expect(way(), leaves).toBe(label);
    }
  });

  it('moves between the tabs of a thing with the arrow keys', async () => {
    const { el, host } = await render();
    const tab = (id: string) => one(el, `[data-testid=tab-${id}]`);
    expect(words(tab('tools'))).toBe('Tools 12');
    expect(words(tab('who'))).toBe('Who');
    tab('tools').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await settle();
    expect(host.tab()).toBe('who');
    expect(document.activeElement).toBe(tab('who'));
    expect(one(el, '[role=tabpanel]').getAttribute('aria-labelledby')).toBe('page-tab-who');
    expect(words(one(el, '[data-testid=page-foot]'))).toBe('Save');
  });

  it('opens a section from the index', async () => {
    const { el, host } = await render();
    expect(one(el, 'app-section-index [aria-current]').dataset['section']).toBe('who');
    one(el, '[data-section=name]').click();
    expect(host.section()).toBe('name');
  });

  it.each([true, false])('picks a rare action from its menu, on a phone: %s', async (phone) => {
    const { el, host } = await render(phone);
    one(el, '[data-testid=actions-menu]').click();
    await settle();
    expect(words(one(document, '[data-testid=pause]'))).toBe('Pause Agents cannot use it');
    one(document, '[data-testid=delete]').click();
    await vi.waitFor(() => expect(host.picked()).toBe('delete'));
  });

  it.each([true, false])(
    'opens a panel with its foot, and closes it, on a phone: %s',
    async (phone) => {
      const { host } = await render(phone);
      host.open.set(true);
      await settle();
      const panel = one(document, '[data-testid=rename]');
      expect(panel.tagName.toLowerCase()).toBe(phone ? 'hlm-sheet-content' : 'hlm-dialog-content');
      expect(one(panel, 'input').getAttribute('aria-label')).toBe('Name');
      expect(words(panel)).toContain('Save name');
      [...panel.querySelectorAll('button')].find((b) => words(b) === 'Close')!.click();
      await settle();
      expect(host.open()).toBe(false);
    },
  );
});
