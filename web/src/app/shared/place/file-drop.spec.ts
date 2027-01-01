import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { settle } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { FileDrop } from './file-drop';

describe('FileDrop', () => {
  let fixture: ComponentFixture<FileDrop>;
  let el: HTMLElement;
  let picked: string[];

  beforeEach(async () => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: media.includes('fine'),
      media,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    fixture = TestBed.createComponent(FileDrop);
    fixture.componentRef.setInput('hint', 'an .agent.md');
    picked = [];
    fixture.componentInstance.picked.subscribe((file) => picked.push(file.name));
    el = fixture.nativeElement;
    await settle();
  });

  afterEach(() => vi.unstubAllGlobals());

  const choose = () => el.querySelector<HTMLElement>('[data-testid=file-choose]')!;
  const file = new File(['---'], 'triager.agent.md');

  it('takes the file one picks, and again the same one', async () => {
    const field = el.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(field, 'files', { value: [file], configurable: true });
    field.dispatchEvent(new Event('change'));
    field.dispatchEvent(new Event('change'));
    expect(picked).toEqual(['triager.agent.md', 'triager.agent.md']);
  });

  it('takes a file dropped on it, and says so where one can be dragged', async () => {
    expect(choose().textContent).toContain('or drop it here, an .agent.md');
    const over = new Event('dragover', { cancelable: true });
    choose().dispatchEvent(over);
    await settle();
    expect(over.defaultPrevented).toBe(true);
    const drop = Object.assign(new Event('drop', { cancelable: true }), {
      dataTransfer: { files: [file] },
    });
    choose().dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(picked).toEqual(['triager.agent.md']);
  });

  it('shows the file its host has, and how to take it away', async () => {
    const removed = vi.fn();
    fixture.componentInstance.removed.subscribe(removed);
    fixture.componentRef.setInput('chosen', { name: 'skill.zip', note: '38 KB' });
    await settle();
    expect(words(el.querySelector('[data-testid=file-chosen]'))).toBe('skill.zip 38 KB');
    expect(choose()).toBeNull();
    el.querySelector<HTMLButtonElement>('[aria-label="Remove skill.zip"]')!.click();
    expect(removed).toHaveBeenCalled();
  });
});
