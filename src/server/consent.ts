import { COUNCIL_AGENTS, type CouncilRequest } from '../shared/types.ts';
import { buildWorkspaceContextPack } from './council-context.ts';

export type PreviewPack = Pick<Awaited<ReturnType<typeof buildWorkspaceContextPack>>, 'text' | 'filesIncluded'>;
export class Consent {
  private pending?: { ticket: string; expires: number; request: CouncilRequest; pack: PreviewPack };
  private expiry?: Timer;

  async preview(input: CouncilRequest, roots: string[]) {
    if (input?.demo !== false || typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 4000 ||
        !Array.isArray(input.agents) || input.agents.length < 1 || input.agents.length > 3 ||
        new Set(input.agents).size !== input.agents.length || !input.agents.every(a => COUNCIL_AGENTS.includes(a)) ||
        !input.moderator || !input.agents.includes(input.moderator) || !['fast','debate'].includes(input.mode ?? '') ||
        (input.workspacePath !== undefined && !roots.includes(input.workspacePath))) throw new Error('Invalid preview');
    const request = structuredClone(input);
    const pack: PreviewPack = request.workspacePath
      ? await buildWorkspaceContextPack(request.workspacePath, request.prompt)
      : { text: '', filesIncluded: [] };
    const ticket = crypto.randomUUID();
    const n = input.agents.length;
    clearTimeout(this.expiry);
    this.pending = { ticket, request, pack, expires: Date.now() + 120_000 };
    this.expiry = setTimeout(() => this.consume(ticket), 120_000);
    return { ticket, context: pack.text, files: pack.filesIncluded, bytes: Buffer.byteLength(pack.text), calls: n === 1 ? 1 : n * (request.mode === 'debate' ? 2 : 1) + 1 };
  }

  consume(ticket: unknown) {
    const saved = this.pending;
    if (!saved || saved.ticket !== ticket) return;
    clearTimeout(this.expiry);
    this.pending = undefined;
    return Date.now() < saved.expires ? saved : undefined;
  }
}
