import { problemDetail, problemMessage, toProblem } from '../../../api/problem';
import type { EditorSection } from './agent-changes';
import type { AgentDraft, AgentSection } from './agent-draft';

/** The parts of the editor a problem can name. */
export type EditorField =
  | 'name'
  | 'handle'
  | 'description'
  | 'runtimes'
  | 'turnTimeLimitMinutes'
  | 'instructions'
  | 'skills'
  | 'systems'
  | 'repositories'
  | 'hosts'
  | 'shares';

export type EditorErrors = Partial<Record<EditorField, string>>;

/** The section each field is in, to open it on a problem. */
export const FIELD_SECTIONS: Record<EditorField, EditorSection> = {
  name: 'who',
  handle: 'who',
  description: 'who',
  runtimes: 'runs',
  turnTimeLimitMinutes: 'runs',
  instructions: 'instructions',
  skills: 'skills',
  systems: 'reach',
  repositories: 'reach',
  hosts: 'reach',
  shares: 'sharing',
};

/** The fields in the page's order, the first with a problem taking the focus. */
export const FIELD_ORDER: readonly EditorField[] = [
  'name',
  'handle',
  'description',
  'instructions',
  'skills',
  'systems',
  'repositories',
  'hosts',
  'shares',
  'runtimes',
  'turnTimeLimitMinutes',
];

/** The input a field's problem focuses; the others focus their section's heading. */
export const FIELD_INPUTS: Partial<Record<EditorField, string>> = {
  name: 'agent-name',
  handle: 'agent-handle',
  description: 'agent-description',
  turnTimeLimitMinutes: 'agent-turn-time-limit',
};

/** The field a problem names (plan §4.3), else the section whose call failed. */
const CODE_FIELDS: Record<string, EditorField> = {
  DUPLICATE_AGENT_NAME: 'name',
  DUPLICATE_AGENT_HANDLE: 'handle',
  UNKNOWN_TOOL: 'systems',
  PERSONAL_SYSTEM: 'systems',
  SYSTEM_KIND_INVALID: 'systems',
  SYSTEM_NOT_ON_AGENT: 'repositories',
  NETWORK_HOST_LIMIT: 'hosts',
  SKILL_DELETED: 'skills',
  SKILL_NAME_CONFLICT: 'skills',
};

const SECTION_FIELDS: Record<AgentSection, EditorField | null> = {
  about: null,
  skills: 'skills',
  systems: 'systems',
  repositories: 'repositories',
  hosts: 'hosts',
  shares: 'shares',
};

/** The system, tool or repository a refused save names (`details` of the problem). */
export interface EditorErrorAt {
  readonly field: 'systems' | 'repositories';
  readonly systemId?: string;
  readonly tool?: string;
  readonly repositoryId?: string;
}

/**
 * A problem that names what it refused (`UNKNOWN_TOOL` with `details.systemId` and `details.tool`,
 * `SYSTEM_NOT_ON_AGENT` with `details.systemId` or `details.repositoryId`): where on the page it
 * points, and its message in the draft's names rather than the server's ids.
 */
function pointedFailure(
  error: unknown,
  draft: AgentDraft | undefined,
): { at: EditorErrorAt; message: string } | null {
  const code = toProblem(error).code;
  const systemId = problemDetail(error, 'systemId');
  const system = draft?.systems.find((s) => s.systemId === systemId);
  if (code === 'UNKNOWN_TOOL' && systemId) {
    const tool = problemDetail(error, 'tool');
    const title = system?.tools.find((t) => t.name === tool)?.title || tool;
    return {
      at: { field: 'systems', systemId, tool },
      message: `${system?.name ?? 'Its system'} no longer offers ${title ? `“${title}”` : 'this tool'}, or it is switched off: remove it, then save again.`,
    };
  }
  if (code === 'SYSTEM_NOT_ON_AGENT') {
    const repositoryId = problemDetail(error, 'repositoryId');
    if (repositoryId) {
      const name = draft?.repositories.find((r) => r.repositoryId === repositoryId)?.name;
      return {
        at: { field: 'repositories', repositoryId },
        message: `${name ?? 'This repository'} is not on a code host the agent lists: add its system under What it may use first.`,
      };
    }
    if (systemId) {
      return {
        at: { field: 'systems', systemId },
        message: `${system?.name ?? 'This system'} is not on the agent: add it under What it may use first.`,
      };
    }
  }
  return null;
}

/**
 * Field errors of a failed save: what the problem names (a system, tool or repository, in the
 * draft's names), by code, by the problem's own field names, else the section's.
 */
export function editorFailure(
  error: unknown,
  section: AgentSection | 'create',
  draft?: AgentDraft,
): { errors: EditorErrors; message: string | null; at: EditorErrorAt | null } {
  const pointed = pointedFailure(error, draft);
  if (pointed) {
    return { errors: { [pointed.at.field]: pointed.message }, message: null, at: pointed.at };
  }
  const problem = toProblem(error);
  const message = problemMessage(error);
  const withDetail =
    problem.detail && problem.status === 400 && !message.includes(problem.detail)
      ? `${message} ${problem.detail.trim().replace(/([^.!?])$/, '$1.')}`
      : message;
  const errors: EditorErrors = {};
  for (const fe of problem.fieldErrors) {
    const field = fe.field.split(/[.[]/)[0] as EditorField;
    if (
      [
        'name',
        'handle',
        'description',
        'runtimes',
        'turnTimeLimitMinutes',
        'instructions',
      ].includes(field)
    ) {
      errors[field] = fe.message;
    } else if (
      field === 'systems' ||
      field === 'repositories' ||
      field === 'hosts' ||
      field === 'skills'
    ) {
      errors[field] = fe.message;
    } else if (['shareGroupIds', 'groupIds', 'sharePrincipalIds', 'principalIds'].includes(field)) {
      errors.shares = fe.message;
    }
  }
  const byCode = problem.code ? CODE_FIELDS[problem.code] : undefined;
  if (byCode) {
    errors[byCode] = withDetail;
    return { errors, message: null, at: null };
  }
  if (Object.keys(errors).length > 0) return { errors, message: null, at: null };
  const bySection = section === 'create' ? null : SECTION_FIELDS[section];
  if (bySection && problem.status === 400) {
    return { errors: { [bySection]: withDetail }, message: null, at: null };
  }
  return { errors, message: withDetail, at: null };
}
