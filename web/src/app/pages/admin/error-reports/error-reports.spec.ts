import type { ErrorReport, ErrorReporting } from '../../../api/generated/models';
import { anErrorReport, anErrorReporting } from '../../../testing/fixtures';
import { closePage, openPage, type OpenPage } from '../../../testing/open-page';
import { type Answer, Refuse } from '../../../testing/serve';
import { words } from '../../../testing/words';
import { ErrorReports } from './error-reports';

const SETTINGS = '/api/admin/error-reporting';
const REPORTS = '/api/admin/error-reports';

describe('ErrorReports', () => {
  let page: OpenPage<ErrorReports>;

  const open = async (
    reporting: Partial<ErrorReporting> = {},
    items: ErrorReport[] = [anErrorReport()],
  ) => {
    page = await openPage(ErrorReports, {
      [`GET ${SETTINGS}`]: anErrorReporting(reporting),
      [`GET ${REPORTS}`]: { items },
    });
  };
  const send = () => page.el.querySelector<HTMLElement>('#reporting-automatic')!;
  const turn = (answer: Answer) => page.click(send(), { [`PUT ${SETTINGS}`]: answer });
  const show = (answer: Answer) =>
    page.click(page.find('report')!.querySelector('button'), { [`GET ${REPORTS}/r1`]: answer });

  afterEach(() => closePage(page));

  it('lists them, and offers the download of what would be sent', async () => {
    await open({ label: 'acme-staging' });
    expect(words(page.find('report'))).toMatch(/^Issue <str> at <url> .*3 times/);
    expect(page.find('download')!.getAttribute('href')).toBe('/api/admin/error-reports/export');
    expect(words(page.find('instance-id'))).toContain('acme-staging · 0192f1e2-');
  });

  it('sends them by itself once that is turned on', async () => {
    await open();
    const [put] = await turn(anErrorReporting({ mode: 'AUTOMATIC' }));
    expect(put.request.body).toEqual({ automatic: true });
    expect(page.notify.success).toHaveBeenCalledWith(
      'Errors are sent from now on',
      'The next delivery takes them to errors.example.com.',
    );
    expect(words(page.find('sending'))).toContain('to errors.example.com');
  });

  it('puts the switch back when the change is refused, and says why', async () => {
    await open();
    await turn(new Refuse(409, 'ERROR_REPORTING_NO_DESTINATION'));
    expect(words(page.find('delivery-error'))).toMatch(/^That was not saved ./);
    expect(send().getAttribute('aria-checked')).toBe('false');
    expect(page.notify.success).not.toHaveBeenCalled();
  });

  it('cannot move the operator’s choice, and says where it is made', async () => {
    await open({ mode: 'AUTOMATIC', setBy: 'OPERATOR' });
    expect(send().getAttribute('aria-checked')).toBe('true');
    expect(send().hasAttribute('disabled')).toBe(true);
    expect(words(page.find('sending'))).toContain('TINFIRM_ERROR_REPORTS');
  });

  it('says why the last delivery failed', async () => {
    await open({ mode: 'AUTOMATIC', lastDeliveryError: 'Connection refused' });
    expect(words(page.find('delivery-error'))).toBe('The last delivery failed Connection refused');
  });

  it('says when reporting is off, and when nothing broke', async () => {
    await open({ mode: 'OFF', setBy: 'OPERATOR' }, []);
    expect(page.find('reporting-off')).not.toBeNull();
    expect(page.find('sending')).toBeNull();
    expect(page.find('no-reports')).not.toBeNull();
  });

  it('opens one with its stack trace', async () => {
    await open();
    await show({
      ...anErrorReport(),
      logMessage: 'Sync of {} failed',
      runtime: 'Java 25.0.4',
      exceptions: [
        {
          type: 'java.lang.IllegalStateException',
          frames: [
            {
              module: 'com.flowtivo.tinfirm.system.Sync',
              function: 'run',
              file: 'Sync.java',
              line: 42,
              inApp: true,
            },
            { module: 'org.springframework.Proxy', function: 'invoke', inApp: false },
          ],
        },
      ],
    });
    expect(words(page.find('error-panel'))).toContain('Runs on Java 25.0.4');
    expect(words(page.find('error-panel'))).toContain('Sync of {} failed');
    const lines = page.find('error-trace')!.querySelectorAll('span');
    expect(words(lines[1])).toBe('at com.flowtivo.tinfirm.system.Sync.run (Sync.java:42)');
    expect(lines[1].classList).not.toContain('text-muted-foreground');
    expect(lines[2].classList).toContain('text-muted-foreground');
  });

  it('deletes one', async () => {
    await open();
    await show(new Refuse(500, 'INTERNAL'));
    expect(words(page.find('error-panel'))).toContain('Couldn’t load this error');
    await page.click(page.find('delete-error'), { [`DELETE ${REPORTS}/r1`]: null });
    expect(page.find('report')).toBeNull();
    expect(page.find('error-panel')).toBeNull();
    expect(page.notify.success).toHaveBeenCalledWith(
      'Error deleted',
      'It is listed again if it happens again.',
    );
  });
});
