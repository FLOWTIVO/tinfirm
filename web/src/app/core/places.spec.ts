import type { Role } from '../api/generated/models';
import type { CompanyAccess } from './permissions';
import { menuOf, pagesOf, placeById, placeLink, placeOf } from './places';

const as = (role: Role | null, instanceAdmin = false): CompanyAccess => ({ role, instanceAdmin });
const menu = (access: CompanyAccess) =>
  menuOf(access).map((group) => [group.label, group.places.map(({ place }) => place.label)]);
const tabs = (id: Parameters<typeof placeById>[0], access: CompanyAccess, inCompany = true) =>
  pagesOf(placeById(id), access, inCompany).map((page) => page.label);

const WORK = ['Work', ['Inbox', 'Conversations', 'Agents', 'Triggers']];
const COMPANY = ['Company', ['Systems', 'Models and spend', 'People', 'Security', 'Settings']];

describe('the places of the app (ADR-0146)', () => {
  it.each(['MEMBER', 'VIEWER'] as const)('shows a %s the four places of the work', (role) => {
    expect(menu(as(role))).toEqual([WORK]);
  });

  it.each([as('OWNER'), as('ADMIN'), as(null, true)])('adds the company’s setup for %o', (who) => {
    expect(menu(who)).toEqual([WORK, COMPANY]);
  });

  it('gives who never works no accounts and no templates (ADR-0077)', () => {
    expect(tabs('you', as('MEMBER'))).toEqual(['Accounts', 'Notifications', 'Profile']);
    expect(tabs('you', as('VIEWER'))).toEqual(['Notifications', 'Profile']);
    expect(tabs('you', as(null, true), false)).toEqual(['Profile']);
    expect(tabs('agents', as('VIEWER'))).toEqual(['Agents', 'Skills']);
  });

  it('says where a URL is', () => {
    const at = (url: string) => {
      const found = placeOf(url);
      return found && [found.place.id, found.page?.path];
    };
    expect(at('/c/c1/agents/a1/settings?tab=x')).toEqual(['agents', 'agents']);
    expect(at('/c/c1/agents/templates')).toEqual(['agents', 'agents/templates']);
    expect(at('/c/c1/skills/s1')).toEqual(['agents', 'skills']);
    expect(at('/c/c1/drafts/d1')).toEqual(['inbox', undefined]);
    expect(at('/c/c1/service-identities')).toEqual(['systems', 'service-identities']);
    expect(at('/me')).toEqual(['you', '/me']);
    expect(at('/admin/users')).toEqual(['instance', '/admin/users']);
    expect(at('/admin')).toEqual(['instance', undefined]);
    expect(at('/c/c1/settings/retention')).toEqual(['settings', 'settings']);
    expect(at('/c/c1/nowhere')).toBeUndefined();
  });

  it('links a page of the company, or one from the root', () => {
    expect(placeLink('agents/templates', 'c1')).toEqual(['/c', 'c1', 'agents', 'templates']);
    expect(placeLink('/me', 'c1')).toEqual(['/me']);
  });
});
