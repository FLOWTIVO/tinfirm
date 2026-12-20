import type { ModelHosting, SecurityLevel } from '../api/generated/models';

/** A system's or a conversation's security level, in the app's words (ADR-0131). */
export const SECURITY_LEVEL_LABELS: Record<SecurityLevel, string> = {
  STANDARD: 'Standard',
  CONFIDENTIAL: 'Confidential',
  RESTRICTED: 'Restricted',
};

/** What each level asks of the model that reads it. */
export const SECURITY_LEVEL_HINTS: Record<SecurityLevel, string> = {
  STANDARD: 'Any model the company’s gateway serves.',
  CONFIDENTIAL: 'Only a model an admin confirmed as private cloud or self-hosted.',
  RESTRICTED: 'Only a model an admin confirmed as self-hosted.',
};

/** Where a model runs, in the app's words. */
export const MODEL_HOSTING_LABELS: Record<ModelHosting, string> = {
  CLOUD: 'Cloud',
  PRIVATE_CLOUD: 'Private cloud',
  SELF_HOSTED: 'Self-hosted',
};

const HOSTING_ORDER: readonly ModelHosting[] = ['CLOUD', 'PRIVATE_CLOUD', 'SELF_HOSTED'];
const LEVEL_NEEDS: Record<SecurityLevel, ModelHosting> = {
  STANDARD: 'CLOUD',
  CONFIDENTIAL: 'PRIVATE_CLOUD',
  RESTRICTED: 'SELF_HOSTED',
};

/** Whether a model of this hosting may read what a system of the level holds (the server's rule). */
export function hostingMeets(hosting: ModelHosting, level: SecurityLevel): boolean {
  return HOSTING_ORDER.indexOf(hosting) >= HOSTING_ORDER.indexOf(LEVEL_NEEDS[level]);
}

/** The classes of a level's chip: none for Standard, which shows no chip. */
export function securityLevelChip(level: SecurityLevel): string {
  return level === 'RESTRICTED'
    ? 'bg-destructive/10 text-destructive'
    : level === 'CONFIDENTIAL'
      ? 'bg-warning/10 text-warning'
      : 'bg-muted text-muted-foreground';
}

/** Each model's hosting from the gateway's model list (`GatewayModelList.hosting`), by its name. */
export function modelHostingOf(
  list: { hosting?: readonly { model: string; hosting: ModelHosting }[] } | null | undefined,
): Readonly<Record<string, ModelHosting>> {
  const byName: Record<string, ModelHosting> = {};
  for (const of of list?.hosting ?? []) byName[of.model] = of.hosting;
  return byName;
}
