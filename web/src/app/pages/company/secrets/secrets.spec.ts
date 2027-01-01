import type { Role, SecretMeta } from '../../../api/generated/models';
import { closePage, type OpenPage, overlay } from '../../../testing/open-page';
import { type Answer, Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Secrets } from './secrets';

const SECRETS = '/api/companies/c1/secrets';

const GITHUB: SecretMeta = {
  id: 's1',
  name: 'GITHUB_BOT_TOKEN',
  description: 'PAT for the bot',
  version: 3,
  createdAt: '2026-09-01T10:00:00Z',
  updatedAt: '2026-09-20T10:00:00Z',
  createdBy: 'Ada Admin',
  lastAccessedAt: null,
  managed: false,
  managedBy: null,
};

const PLAINTEXT = 'ghp_super-secret-value-123';

/** One that Tinfirm keeps for the grant of a service account. */
const GRANT: SecretMeta = {
  ...GITHUB,
  id: 's2',
  name: 'SVC_READER_GITHUB',
  description: null,
  managed: true,
  managedBy: 'the account of svc-reader on GitHub',
};
const NPM: SecretMeta = { ...GITHUB, id: 's3', name: 'NPM_TOKEN', description: 'Publishing' };
const more = (count: number): SecretMeta[] =>
  Array.from({ length: count }, (_, i) => ({ ...NPM, id: `m${i}`, name: `MORE_${i}` }));

describe('Secrets', () => {
  let page: OpenPage<Secrets>;

  const open = async (answer: Answer, role: Role = 'OWNER') => {
    page = await openSection(Secrets, 'secrets', { [`GET ${SECRETS}`]: answer }, { role });
  };
  const names = () =>
    [...page.el.querySelectorAll<HTMLElement>('button[data-testid^=secret-]')].map((row) =>
      row.dataset['testid']!.replace('secret-', ''),
    );
  const search = async (text: string, routes?: Record<string, Answer>) => {
    typeInto(
      page.find('secret-search')!.querySelector('input') ?? page.find('secret-search'),
      text,
    );
    return page.answer(routes);
  };
  const field = (id: string) => overlay()!.querySelector<HTMLTextAreaElement>(`#${id}`)!;
  const store = async (name: string, value: string, routes?: Record<string, Answer>) => {
    typeInto(field('secret-name'), name);
    typeInto(field('secret-value'), value);
    submitForm(overlay()!.querySelector('#create-secret-form'));
    return page.answer(routes);
  };

  afterEach(() => closePage(page));

  it('lists the secrets by name and use, and says that no value comes out', async () => {
    await open({ items: [GITHUB, GRANT] });
    expect(page.el.textContent).toContain('Values go in and never come out');
    expect(words(page.find('secret-GITHUB_BOT_TOKEN'))).toBe(
      'GITHUB_BOT_TOKEN Never used · version 3 · Ada Admin',
    );
    expect(words(page.find('secret-SVC_READER_GITHUB'))).toBe(
      'SVC_READER_GITHUB Never used · the account of svc-reader on GitHub Managed',
    );
  });

  it('opens one that Tinfirm keeps with what it is for, to be deleted only', async () => {
    await open({ items: [GRANT] });
    await page.click(page.find('secret-SVC_READER_GITHUB'));
    expect(words(page.find('secret-managed-by'))).toBe(
      'Kept by Tinfirm: the account of svc-reader on GitHub',
    );
    expect(page.find('store-value')).toBeNull();
    await page.click(page.find('delete-secret'));
    expect(overlay()!.textContent).toContain('What Tinfirm keeps it for is disconnected.');
  });

  it('finds secrets by name or description, and filters the managed ones', async () => {
    await open({ items: [GITHUB, GRANT, NPM, ...more(3)] });
    await search('github');
    expect(names()).toEqual(['GITHUB_BOT_TOKEN', 'SVC_READER_GITHUB']);
    await search('publish');
    expect(names()).toEqual(['NPM_TOKEN', 'MORE_0', 'MORE_1', 'MORE_2']);

    await search('');
    await page.click(page.el.querySelector<HTMLElement>('#secret-filter-managed'));
    expect(names()).toEqual(['SVC_READER_GITHUB']);
    await search('npm');
    expect(names()).toEqual([]);
    expect(words(page.find('secret-no-match'))).toBe('No secret matches “npm”.');
  });

  it('loads the pages not loaded yet once a search narrows the list', async () => {
    await open({ items: [GITHUB], nextCursor: 'c2' });
    // A later page may hold one that Tinfirm keeps: the filter is offered.
    expect(page.el.querySelector('#secret-filter-all')).not.toBeNull();
    const [next] = await search('npm', { [`GET ${SECRETS}`]: { items: [NPM], nextCursor: null } });
    expect(next.request.params.get('cursor')).toBe('c2');
    expect(names()).toEqual(['NPM_TOKEN']);
  });

  it('offers no filter while the list is short', async () => {
    await open({ items: [GITHUB, GRANT] });
    expect(page.el.querySelector('#secret-filter-all')).toBeNull();
  });

  it('says what a secret is while there is none', async () => {
    await open({ items: [] }, 'ADMIN');
    expect(words(page.find('no-secrets'))).toContain('None yet. A secret is a key or a password');
    expect(page.find('new-secret')).not.toBeNull();
    expect(page.find('secret-search')).toBeNull();
  });

  it('stores a secret hidden as it is typed, and keeps the value nowhere', async () => {
    await open({ items: [] });
    await page.click(page.find('new-secret'));
    expect(field('secret-value').className).toContain('-webkit-text-security:disc');
    const [post] = await store('GITHUB_BOT_TOKEN', PLAINTEXT, {
      [`POST ${SECRETS}`]: { ...GITHUB, version: 1 },
      [`GET ${SECRETS}`]: { items: [GITHUB] },
    });
    // No description key when the field is empty.
    expect(post.request.body).toEqual({ name: 'GITHUB_BOT_TOKEN', value: PLAINTEXT });
    expect(page.find('new-secret-panel')).toBeNull();
    expect(names()).toEqual(['GITHUB_BOT_TOKEN']);
    expect(page.notify.success).toHaveBeenCalledWith(
      'Secret GITHUB_BOT_TOKEN stored',
      'The value is encrypted and write-only.',
    );
    expect(document.body.innerHTML).not.toContain(PLAINTEXT);

    await page.click(page.find('new-secret'));
    expect(field('secret-value').value).toBe('');
  });

  it('checks the name before it asks the server, and shows a name that is taken', async () => {
    await open({ items: [GITHUB] });
    await page.click(page.find('new-secret'));
    expect(await store('1-bad name', 'x')).toEqual([]);
    expect(words(page.find('new-secret-panel'))).toContain('Use letters, digits and underscores');

    await store('GITHUB_BOT_TOKEN', PLAINTEXT, {
      [`POST ${SECRETS}`]: new Refuse(409, 'DUPLICATE_SECRET_NAME'),
    });
    expect(words(page.find('new-secret-panel'))).toContain(
      'A secret with this name already exists.',
    );
  });

  it('stores a new value of a secret', async () => {
    await open({ items: [GITHUB] }, 'ADMIN');
    await page.click(page.find('secret-GITHUB_BOT_TOKEN'));
    expect(words(page.find('secret-facts'))).toContain('Last used Never');
    expect(overlay()!.querySelector<HTMLInputElement>('#secret-update-description')!.value).toBe(
      'PAT for the bot',
    );
    typeInto(field('secret-new-value'), PLAINTEXT);
    submitForm(overlay()!.querySelector('#update-secret-form'));
    const [put] = await page.answer({ [`PUT ${SECRETS}/s1`]: { ...GITHUB, version: 4 } });
    // The unchanged description is not sent again.
    expect(put.request.body).toEqual({ value: PLAINTEXT });
    expect(words(page.find('secret-GITHUB_BOT_TOKEN'))).toContain('version 4');
    expect(document.body.innerHTML).not.toContain(PLAINTEXT);
  });

  it('deletes one after a question', async () => {
    await open({ items: [GITHUB] });
    await page.click(page.find('secret-GITHUB_BOT_TOKEN'));
    expect(await page.click(page.find('delete-secret'))).toEqual([]);
    expect(overlay()!.textContent).toContain('Every version goes, and you can’t undo this.');
    await page.click(page.find('confirm-delete-secret'), { [`DELETE ${SECRETS}/s1`]: null });
    expect(page.notify.success).toHaveBeenCalledWith('Secret GITHUB_BOT_TOKEN deleted');
    expect(page.find('secret-panel')).toBeNull();
    expect(page.find('no-secrets')).not.toBeNull();
  });

  it('says who sees secrets when the server refuses the list', async () => {
    await open(new Refuse(403, 'FORBIDDEN'), 'ADMIN');
    expect(page.el.textContent).toContain('Couldn’t load the secrets');
    expect(page.el.textContent).toContain('Secrets are visible to owners and admins.');
  });
});
