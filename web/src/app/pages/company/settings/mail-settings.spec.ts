import type { Licence } from '../../../api/generated/models';
import { aCommunityLicence } from '../../../testing/fixtures';
import { closePage, type OpenPage } from '../../../testing/open-page';
import { Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { words } from '../../../testing/words';
import { MailSettings } from './mail-settings';

const MANIFEST = 'GET /api/companies/c1/outlook/manifest';
const DEPLOYMENT = 'GET /api/companies/c1/gmail/deployment';
const GMAIL = {
  fileName: 'tinfirm-gmail-deployment.json',
  deployment: '{"oauthScopes":[]}\n',
  configured: true,
};

describe('MailSettings', () => {
  let page: OpenPage<MailSettings>;

  const open = async (gmail: unknown = GMAIL, licence?: Licence) => {
    page = await openSection(MailSettings, 'mail', { [DEPLOYMENT]: gmail }, { licence });
  };
  /** What the page saves as a file while `act` runs. */
  const saved = async (act: () => Promise<unknown>) => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
    const clicked = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await act();
    expect(clicked).toHaveBeenCalled();
    return created.mock.calls[0][0] as Blob;
  };

  afterEach(() => {
    closePage(page);
    vi.restoreAllMocks();
  });

  it('downloads the company’s manifest for Outlook as an XML file', async () => {
    await open();
    const file = await saved(() =>
      page.click(page.find('outlook-manifest'), {
        [MANIFEST]: {
          fileName: 'tinfirm-outlook-manifest.xml',
          addInId: '6b1c8f1e-3d0a-3c1b-9a52-2f0f6a1d7e10',
          taskPaneUrl: 'https://tinfirm.example/outlook/c1',
          manifest: '<OfficeApp/>',
        },
      }),
    );
    expect(file.type).toBe('application/xml');
    expect(await file.text()).toBe('<OfficeApp/>');
  });

  it('says when it cannot download it', async () => {
    await open();
    await page.click(page.find('outlook-manifest'), { [MANIFEST]: new Refuse(404, 'NOT_FOUND') });
    expect(page.notify.error).toHaveBeenCalledWith(
      'Couldn’t download the manifest',
      expect.anything(),
    );
  });

  it('downloads the company’s deployment for Gmail as a JSON file', async () => {
    await open();
    expect(words(page.find('gmail'))).toContain('In Gmail’s side panel');
    const file = await saved(() => page.click(page.find('gmail-deployment')));
    expect(file.type).toBe('application/json');
    expect(await file.text()).toBe('{"oauthScopes":[]}\n');
  });

  it('says what Gmail still needs while its Google Cloud project is not set', async () => {
    await open({ ...GMAIL, configured: false });
    expect(words(page.find('gmail-not-configured'))).toBe('Not set up yet');
    expect(page.el.textContent).toContain('What Gmail still needs');
    expect(page.el.textContent).toContain('TINFIRM_GMAIL_SERVICE_ACCOUNT');
  });

  it('says when it cannot load Gmail’s file, and reads it again', async () => {
    await open(new Refuse(404, 'NOT_FOUND'));
    expect(words(page.find('gmail-error'))).toBe('Couldn’t load its file');
    expect(page.find('gmail-deployment')).toBeNull();
    await page.click(page.button('Try again'), { [DEPLOYMENT]: GMAIL });
    expect(page.find('gmail-deployment')).not.toBeNull();
  });

  it('offers no file without a Pro licence, asks for none, and says why (ADR-0077)', async () => {
    await open(GMAIL, aCommunityLicence());
    expect(page.asked).toEqual([]);
    expect(words(page.find('outlook'))).toBe('Outlook Needs Pro');
    expect(words(page.find('gmail'))).toBe('Gmail Needs Pro');
    expect(page.find('outlook-manifest')).toBeNull();
    expect(page.find('gmail-deployment')).toBeNull();
    expect(page.find('mail-edition')!.querySelector('a')!.getAttribute('href')).toBe(
      '/c/c1/settings/licence',
    );
  });
});
