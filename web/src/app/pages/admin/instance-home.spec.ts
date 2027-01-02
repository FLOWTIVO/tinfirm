import { aLicence, anErrorReport, anInstanceEvent, aUser } from '../../testing/fixtures';
import { closePage, openPage, type OpenPage } from '../../testing/open-page';
import { type Answer, Refuse } from '../../testing/serve';
import { words } from '../../testing/words';
import { InstanceHome } from './instance-home';

const READS: Record<string, Answer> = {
  'GET /api/system/info': { version: '1.1.0' },
  'GET /api/admin/users': { items: [aUser('Alice Analyst', { instanceAdmin: true })] },
  'GET /api/companies': { items: [{ id: 'c1', name: 'Acme', createdAt: '2026-01-01T00:00:00Z' }] },
  'GET /api/admin/audit-events': { items: [anInstanceEvent()], nextCursor: 'next' },
  'GET /api/admin/error-reports': { items: [anErrorReport()] },
};

describe('InstanceHome', () => {
  let page: OpenPage<InstanceHome>;

  const open = async (routes: Record<string, Answer> = {}, licence = aLicence()) => {
    page = await openPage(InstanceHome, { ...READS, ...routes }, { licence });
  };
  const row = (id: string) => page.find(`to-${id}`)!;

  afterEach(() => closePage(page));

  it('lists the pages of the instance, each with how it stands', async () => {
    await open();
    expect(
      [...page.el.querySelectorAll('[data-testid^=to-]')].map((a) => a.getAttribute('href')),
    ).toEqual([
      '/admin/users',
      '/admin/companies',
      '/admin/audit',
      '/admin/errors',
      '/admin/licence',
    ]);
    expect(words(row('users'))).toBe('Users 1 person, 1 instance admin');
    expect(words(row('companies'))).toBe('Companies Acme');
    expect(words(row('audit'))).toContain('Newest: Alice Analyst signed in');
    expect(words(row('errors'))).toContain('The newest was seen');
    expect(words(row('licence'))).toBe('Licence Pro until 31 March 2027');
    expect(words(page.find('instance-version'))).toContain('Version 1.1.0');
  });

  it('asks for a new key once the licence ended', async () => {
    await open({}, aLicence({ state: 'GRACE', endsAt: '2026-10-10' }));
    expect(words(row('licence'))).toContain('enter a new key');
    expect(row('licence').querySelector('.text-human')).not.toBeNull();
  });

  it('keeps a row whose read fails, without its words', async () => {
    await open({ 'GET /api/admin/users': new Refuse(500, 'INTERNAL') });
    expect(words(row('users'))).toBe('Users');
    expect(words(row('companies'))).toBe('Companies Acme');
  });
});
