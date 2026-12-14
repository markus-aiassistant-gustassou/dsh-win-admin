import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const name = 'dsh-win-admin';
export const inject = ['tools', 'approval', 'connection'];

const DEFAULT_ROOT = process.env.DSH_WIN_ADMIN_ROOT || '/root/Ambiente/entregas';
const ADMIN_DIR = 'comandos-admin';
const RESULT_DIR = 'resultados';

function writeAdminCommand(root, id, approvalId, sessionId, summary, script) {
  const dir = path.join(root, ADMIN_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.ps1`);
  const tmp = path.join(dir, `.${id}.ps1.tmp`);
  const cleanSummary = String(summary || '').replace(/\r?\n/g, ' ').slice(0, 300);
  const content = `# DSH-WIN-ADMIN ${id}\n# DSH-APPROVAL ${approvalId}\n# DSH-SESSION ${sessionId}\n# DSH-CREATED ${new Date().toISOString()}\n# DSH-SUMMARY ${cleanSummary}\n${script}\n`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return file;
}

function readResult(root, id) {
  const file = path.join(root, RESULT_DIR, `${id}.json`);
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(raw);
  } catch {
    return { exit: -1, stderr: 'resultado invalido', raw };
  }
}

export function apply(ctx, config = {}) {
  const root = config.root || DEFAULT_ROOT;
  const waitTimeout = Number(config.timeout || 600);

  ctx.tools.register({
    name: 'win-admin',
    host: 'independent',
    description: 'Executa um script PowerShell no Windows como administrador, somente depois de uma aprovacao explicita do usuario no chat. Use para comandos que exigem privilegio de administrador. O comando fica no vigia administrativo e nao roda se a aprovacao for negada ou expirar.',
    parameters: {
      summary: {
        type: 'string',
        required: true,
        description: 'Resumo curto e fiel do que o script faz, mostrado ao usuario no pedido de aprovacao.'
      },
      script: {
        type: 'string',
        required: true,
        description: 'Script PowerShell completo que sera executado como administrador.'
      },
      timeout: {
        type: 'number',
        description: 'Segundos de espera pelo resultado; padrao 600.'
      }
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          aprovado: { type: 'boolean' },
          outcome: { type: 'string' },
          id: { type: 'string' },
          mensagem: { type: 'string' },
          exit: { type: 'number' },
          timeout: { type: 'boolean' },
          started: { type: 'string' },
          finished: { type: 'string' },
          stdout: { type: 'string' },
          stderr: { type: 'string' }
        },
        additionalProperties: true
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
    },
    async execute(args, exec) {
      if (exec.agent === void 0) throw new Error('win-admin requires a live agent');
      const outcome = await ctx.approval.request({
        agent: exec.agent,
        toolName: 'win-admin',
        callId: exec.callId,
        reason: args.summary,
        signal: exec.signal
      });
      if (outcome !== 'allowed-once') {
        return { ok: false, aprovado: false, outcome, mensagem: 'O usuario nao aprovou o comando.' };
      }
      const sessionId = exec.agent.session.id;
      const sessionQuery = ctx.get('sessionQuery');
      if (sessionQuery === void 0) throw new Error('sessionQuery indisponivel');
      const snapshot = await sessionQuery.readSession(sessionId);
      const asked = snapshot.events.find((event) =>
        event.type === 'approval/asked' &&
        event.data?.callId === exec.callId &&
        event.data?.toolName === 'win-admin'
      );
      const approvalId = asked?.data?.id;
      if (approvalId === void 0) throw new Error('nao encontrei o approval/asked deste pedido');

      const id = randomUUID().replace(/-/g, '').slice(0, 12);
      writeAdminCommand(root, id, approvalId, sessionId, args.summary, args.script);

      const timeout = Number(args.timeout || waitTimeout);
      const deadline = Date.now() + timeout * 1000;
      while (Date.now() < deadline) {
        if (exec.signal?.aborted) return { ok: false, aprovado: true, id, mensagem: 'cancelado' };
        const result = readResult(root, id);
        if (result !== null) return { ok: result.exit === 0, aprovado: true, id, ...result };
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      return { ok: false, aprovado: true, id, mensagem: `sem resultado em ${timeout}s` };
    }
  });

  ctx.connection.fetch.register({
    path: '/api/win-admin/approval',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const url = new URL(request.url);
      const sessionId = url.searchParams.get('sessionId');
      const approvalId = url.searchParams.get('approvalId');
      if (sessionId === null || sessionId.length === 0) {
        return new Response('missing sessionId', { status: 400 });
      }
      const sessionQuery = ctx.get('sessionQuery');
      if (sessionQuery === void 0) {
        return new Response('sessionQuery unavailable', { status: 500 });
      }
      const snapshot = await sessionQuery.readSession(sessionId);
      const events = snapshot.events.filter((event) =>
        event.type === 'approval/asked' || event.type === 'approval/decided'
      );
      if (approvalId !== null && approvalId.length > 0) {
        const asked = events.filter((event) => event.type === 'approval/asked' && event.data?.id === approvalId);
        const decided = events.filter((event) => event.type === 'approval/decided' && event.data?.id === approvalId);
        return new Response(JSON.stringify({ ok: true, approvalId, asked, decided }), {
          headers: { 'content-type': 'application/json; charset=utf-8' }
        });
      }
      return new Response(JSON.stringify({ ok: true, events }), {
        headers: { 'content-type': 'application/json; charset=utf-8' }
      });
    }
  });
}
