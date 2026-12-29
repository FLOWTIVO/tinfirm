import { type Api, type Body } from './api.ts';
import { password } from './config.ts';

/**
 * A person's AI client on the company's MCP endpoint (ADR-0045), as Claude Code would be: a personal
 * token of theirs, named after the client, and `tools/call`. The endpoint is stateless, so a call
 * needs no `initialize` before it.
 */
export class McpClient {
  private readonly url: string;
  private readonly token: string;
  private nextId = 1;

  private constructor(url: string, token: string) {
    this.url = url;
    this.token = token;
  }

  static async connect(
    person: Api,
    companyId: string,
    name: string,
    scope: 'READ' | 'WRITE' = 'WRITE',
  ): Promise<McpClient> {
    const { token } = await person.post('/api/me/tokens', {
      currentPassword: password,
      name,
      scope,
    });
    return new McpClient(`${person.baseURL}/api/companies/${companyId}/mcp`, token);
  }

  /** Calls a tool and returns its structured content; throws the tool's own words when it refuses. */
  async call(tool: string, args: Record<string, unknown> = {}): Promise<Body> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: this.nextId++,
        method: 'tools/call',
        params: { name: tool, arguments: args },
      }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${tool}: HTTP ${response.status} ${text}`);
    // Streamable HTTP may answer one event instead of plain JSON.
    const json = text.trimStart().startsWith('{')
      ? text
      : (text
          .split('\n')
          .find((line) => line.startsWith('data:'))
          ?.slice(5) ?? '');
    const { result, error } = JSON.parse(json) as Body;
    if (error) throw new Error(`${tool}: ${error.message}`);
    if (result.isError) throw new Error(`${tool}: ${result.content?.[0]?.text}`);
    return result.structuredContent;
  }
}
