import { closePage, openPage, type OpenPage, overlay } from '../../testing/open-page';
import { type Answer, Refuse } from '../../testing/serve';
import { submitForm, typeInto } from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { PasswordPanel } from './password-panel';

const CHANGE = 'PUT /api/me/password';
const OLD = 'correct horse battery staple';
const NEW = 'a much better passphrase';

describe('PasswordPanel', () => {
  let page: OpenPage<PasswordPanel>;
  const changed = vi.fn();
  const closed = vi.fn();

  beforeEach(async () => {
    page = await openPage(PasswordPanel, {}, { inputs: { open: true, email: 'me@example.com' } });
    page.fixture.componentInstance.changed.subscribe(changed);
    page.fixture.componentInstance.closed.subscribe(closed);
  });

  afterEach(() => {
    closePage(page);
    vi.clearAllMocks();
  });

  const field = (id: string) => overlay()!.querySelector<HTMLInputElement>(`#${id}`)!;
  const submit = async (values: [string, string, string], answer?: Answer) => {
    ['current-password', 'new-password', 'confirm-password'].forEach((id, i) =>
      typeInto(field(id), values[i]),
    );
    submitForm(overlay()!.querySelector('#password-form'));
    return page.answer(answer === undefined ? {} : { [CHANGE]: answer });
  };

  it('changes the password, and says what stopped', async () => {
    expect(words(page.find('password-panel'))).toContain('Your tokens and connected apps stop.');
    const [request] = await submit([OLD, NEW, NEW], null);
    expect(request.request.body).toEqual({ currentPassword: OLD, newPassword: NEW });
    expect(page.notify.success).toHaveBeenCalledWith('Password changed', expect.any(String));
    expect(changed).toHaveBeenCalled();
    expect(closed).toHaveBeenCalled();
  });

  it.each<[string, [string, string, string], string]>([
    ['no current one', ['', NEW, NEW], 'Enter your current password.'],
    ['a short one', [OLD, 'short', 'short'], 'Use at least 12 characters.'],
    ['the same one', [OLD, OLD, OLD], 'Choose a password that differs from the current one.'],
    ['another one the second time', [OLD, NEW, `${NEW}!`], 'The passwords don’t match.'],
  ])('sends nothing for %s, and says so', async (_, values, text) => {
    expect(await submit(values)).toEqual([]);
    expect(words(page.find('password-panel'))).toContain(text);
  });

  it('places WRONG_PASSWORD on the current one', async () => {
    await submit(['wrong', NEW, NEW], new Refuse(400, 'WRONG_PASSWORD'));
    expect(words(page.find('password-panel'))).toContain('The current password is incorrect.');
    expect(changed).not.toHaveBeenCalled();
  });

  it('keeps nothing typed once it closes', async () => {
    typeInto(field('current-password'), OLD);
    page.fixture.componentRef.setInput('open', false);
    await page.answer();
    page.fixture.componentRef.setInput('open', true);
    await page.answer();
    expect(field('current-password').value).toBe('');
  });
});
