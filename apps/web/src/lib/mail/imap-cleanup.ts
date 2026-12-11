import net from 'node:net';
import tls from 'node:tls';

export type ImapCleanupParams = {
  user: string;
  pass: string;
  extraMessageIds: string[];
  cleanSentArchive?: {
    messageId: string;
    rawMime: Buffer;
    allSentMessageIds: string[];
  };
  host?: string;
  port?: number;
  rejectUnauthorized?: boolean;
  /** Initial delay before searching Sent (ms) so Gmail finishes archiving SMTP copies. */
  initialDelayMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
};

type TaggedResponse = {
  tag: string;
  status: string;
  lines: string[];
  text: string;
};

function quoteImapString(value: string): string {
  const clean = value.replace(/[\r\n]/g, '');
  return `"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function parseListMailboxResponse(lines: string[]): { sentBox: string | null; trashBox: string | null } {
  let sentBox: string | null = null;
  let trashBox: string | null = null;

  for (const line of lines) {
    if (!line.startsWith('* LIST ')) continue;
    const match = line.match(/^\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) (?:"((?:\\.|[^"\\])*)"|([^\s]+))/i);
    if (!match) continue;
    const attrs = match[1].toLowerCase();
    const rawName = match[2] ? match[2].replace(/\\(["\\])/g, '$1') : match[3];
    if (!rawName) continue;

    if (attrs.includes('\\sent') && !sentBox) {
      sentBox = rawName;
    } else if (attrs.includes('\\trash') && !trashBox) {
      trashBox = rawName;
    }
  }

  return {
    sentBox: sentBox ?? '[Gmail]/Sent Mail',
    trashBox: trashBox ?? '[Gmail]/Trash',
  };
}

class SimpleImapClient {
  private socket: tls.TLSSocket;
  private buffer = '';
  private tagCounter = 0;
  private pending: {
    tag: string | null;
    lines: string[];
    resolve: (res: TaggedResponse) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
    onContinuation?: () => void;
  } | null = null;

  constructor(socket: tls.TLSSocket) {
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => this.onData(chunk));
    socket.on('error', (err) => this.failPending(err));
    socket.on('close', () => this.failPending(new Error('IMAP connection closed unexpectedly')));
  }

  private failPending(err: Error) {
    if (!this.pending) return;
    const p = this.pending;
    this.pending = null;
    clearTimeout(p.timer);
    p.reject(err);
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    while (this.pending) {
      const idx = this.buffer.indexOf('\r\n');
      if (idx === -1) break;
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);

      const p = this.pending;
      if (p.tag === null) {
        if (line.startsWith('* OK') || line.startsWith('* PREAUTH')) {
          this.pending = null;
          clearTimeout(p.timer);
          p.resolve({ tag: '*', status: 'OK', lines: [line], text: line });
        } else if (line.startsWith('* BYE') || line.startsWith('* BAD') || line.startsWith('* NO')) {
          this.failPending(new Error(`IMAP greeting error: ${line}`));
        } else {
          p.lines.push(line);
        }
        continue;
      }

      if (p.tag !== null && line.startsWith('+') && p.onContinuation) {
        const cont = p.onContinuation;
        p.onContinuation = undefined;
        cont();
        continue;
      }

      if (line.startsWith(`${p.tag} `)) {
        const rest = line.slice(p.tag.length + 1);
        const spaceIdx = rest.indexOf(' ');
        const status = (spaceIdx === -1 ? rest : rest.slice(0, spaceIdx)).toUpperCase();
        const text = spaceIdx === -1 ? '' : rest.slice(spaceIdx + 1);
        this.pending = null;
        clearTimeout(p.timer);
        if (status === 'OK') {
          p.resolve({ tag: p.tag, status, lines: p.lines, text });
        } else {
          p.reject(new Error(`IMAP ${status}: ${text || line}`));
        }
      } else {
        p.lines.push(line);
      }
    }
  }

  waitGreeting(timeoutMs: number): Promise<TaggedResponse> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.failPending(new Error('IMAP greeting timeout'));
      }, timeoutMs);
      this.pending = { tag: null, lines: [], resolve, reject, timer };
    });
  }

  command(cmd: string, timeoutMs: number): Promise<TaggedResponse> {
    return new Promise((resolve, reject) => {
      this.tagCounter += 1;
      const tag = `A${this.tagCounter}`;
      const timer = setTimeout(() => {
        this.failPending(new Error(`IMAP command timeout: ${cmd.split(' ')[0]}`));
      }, timeoutMs);
      this.pending = { tag, lines: [], resolve, reject, timer };
      this.socket.write(`${tag} ${cmd}\r\n`);
    });
  }

  append(mailbox: string, flags: string, literal: Buffer, timeoutMs: number): Promise<TaggedResponse> {
    return new Promise((resolve, reject) => {
      this.tagCounter += 1;
      const tag = `A${this.tagCounter}`;
      const timer = setTimeout(() => {
        this.failPending(new Error('IMAP command timeout: APPEND'));
      }, timeoutMs);
      this.pending = {
        tag,
        lines: [],
        resolve,
        reject,
        timer,
        onContinuation: () => {
          this.socket.write(literal);
          this.socket.write('\r\n');
        },
      };
      const flagsPart = flags ? `(${flags}) ` : '';
      this.socket.write(`${tag} APPEND ${quoteImapString(mailbox)} ${flagsPart}{${literal.length}}\r\n`);
    });
  }

  close() {
    try {
      this.socket.destroy();
    } catch {
      // ignore close errors
    }
  }
}

function createConnectedClient(
  host: string,
  port: number,
  rejectUnauthorized: boolean,
  timeoutMs: number,
): Promise<SimpleImapClient> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port,
      ...(net.isIP(host) ? {} : { servername: host }),
      rejectUnauthorized,
    });
    const client = new SimpleImapClient(socket);
    const greetingPromise = client.waitGreeting(timeoutMs);
    greetingPromise.catch(() => {});

    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      client.close();
      reject(err);
    };

    socket.setTimeout(timeoutMs, () => fail(new Error('IMAP TLS timeout')));
    socket.once('error', fail);
    socket.once('close', () => fail(new Error('IMAP connection closed before greeting')));
    socket.once('secureConnect', () => {
      greetingPromise.then(
        () => {
          if (!settled) {
            settled = true;
            resolve(client);
          }
        },
        fail,
      );
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSearchUids(lines: string[]): string[] {
  const uids: string[] = [];
  for (const line of lines) {
    if (!line.startsWith('* SEARCH')) continue;
    const parts = line.slice('* SEARCH'.length).trim().split(/\s+/).filter(Boolean);
    for (const part of parts) {
      if (/^\d+$/.test(part)) uids.push(part);
    }
  }
  return uids;
}

/**
 * Best-effort cleanup that moves extra per-recipient SMTP copies (`extraMessageIds`)
 * from Gmail's Sent folder to Trash using the user's configured App Password over
 * IMAP TLS, leaving the primary copy intact so Gmail Sent displays only 1 sent email.
 */
export async function cleanupExtraSentCopiesViaImap(params: ImapCleanupParams): Promise<{
  movedCount: number;
  archivedCleanCopy?: boolean;
  skippedReason?: string;
}> {
  const fallbackTargets = params.extraMessageIds.map((id) => id.trim()).filter(Boolean);
  const archive = params.cleanSentArchive;
  const archiveAllTargets = archive
    ? archive.allSentMessageIds.map((id) => id.trim()).filter(Boolean)
    : [];
  if (fallbackTargets.length === 0 && archiveAllTargets.length === 0) {
    return { movedCount: 0, skippedReason: 'no-extra-ids' };
  }

  const host = params.host ?? 'imap.gmail.com';
  const port = params.port ?? 993;
  const rejectUnauthorized = params.rejectUnauthorized ?? true;
  const initialDelayMs = params.initialDelayMs ?? 900;
  const maxAttempts = params.maxAttempts ?? 4;
  const retryDelayMs = params.retryDelayMs ?? 900;
  const timeoutMs = params.timeoutMs ?? 5000;

  if (initialDelayMs > 0) {
    await sleep(initialDelayMs);
  }

  let client: SimpleImapClient | null = null;
  try {
    client = await createConnectedClient(host, port, rejectUnauthorized, timeoutMs);

    await client.command(`LOGIN ${quoteImapString(params.user)} ${quoteImapString(params.pass)}`, timeoutMs);
    const listRes = await client.command('LIST "" "*"', timeoutMs);
    const { sentBox, trashBox } = parseListMailboxResponse(listRes.lines);
    if (!sentBox || !trashBox) {
      return { movedCount: 0, skippedReason: 'missing-special-folders' };
    }

    await client.command(`SELECT ${quoteImapString(sentBox)}`, timeoutMs);

    // Best practice: append a single untracked archival copy (no pixel, ?preview=1 doc links)
    // FIRST, and only remove all N tracked SMTP copies once the clean copy is safely in Sent.
    let archivedCleanCopy = false;
    let targets = fallbackTargets;
    if (archive && archiveAllTargets.length > 0 && archive.rawMime.length > 0) {
      try {
        const cleanArchiveId = archive.messageId.replace(/^<|>$/g, '');
        const existingRes = await client.command(
          `UID SEARCH HEADER Message-ID ${quoteImapString(cleanArchiveId)}`,
          timeoutMs,
        );
        if (parseSearchUids(existingRes.lines).length === 0) {
          await client.append(sentBox, '\\Seen', archive.rawMime, Math.max(timeoutMs, 15_000));
        }
        archivedCleanCopy = true;
        targets = archiveAllTargets;
      } catch (appendErr) {
        console.warn('[API] IMAP clean Sent APPEND failed; keeping primary Sent copy:', appendErr);
        targets = fallbackTargets;
      }
    }

    if (targets.length === 0) {
      await client.command('LOGOUT', timeoutMs).catch(() => {});
      return { movedCount: 0, archivedCleanCopy, skippedReason: 'no-delete-targets' };
    }

    const remainingTargets = new Set(targets);
    const foundUids = new Set<string>();

    for (let attempt = 0; attempt < maxAttempts && remainingTargets.size > 0; attempt++) {
      for (const msgId of Array.from(remainingTargets)) {
        const cleanId = msgId.replace(/^<|>$/g, '');
        const searchRes = await client.command(
          `UID SEARCH HEADER Message-ID ${quoteImapString(cleanId)}`,
          timeoutMs,
        );
        const uids = parseSearchUids(searchRes.lines);
        if (uids.length > 0) {
          for (const uid of uids) foundUids.add(uid);
          remainingTargets.delete(msgId);
        }
      }
      if (remainingTargets.size > 0 && attempt < maxAttempts - 1) {
        await sleep(retryDelayMs);
        await client.command('NOOP', timeoutMs);
      }
    }

    if (foundUids.size === 0) {
      return { movedCount: 0, archivedCleanCopy, skippedReason: 'not-found-in-sent' };
    }

    const uidSet = Array.from(foundUids).join(',');
    try {
      await client.command(`UID MOVE ${uidSet} ${quoteImapString(trashBox)}`, timeoutMs);
    } catch {
      await client.command(`UID COPY ${uidSet} ${quoteImapString(trashBox)}`, timeoutMs);
      await client.command(`UID STORE ${uidSet} +FLAGS.SILENT (\\Deleted)`, timeoutMs);
      await client.command('EXPUNGE', timeoutMs);
    }

    // Purge ONLY these exact tracked Sent copies from Trash so Gmail doesn't show
    // "N deleted messages in this conversation" at the bottom of the Sent thread.
    try {
      await client.command(`SELECT ${quoteImapString(trashBox)}`, timeoutMs);
      const trashUids = new Set<string>();
      for (const msgId of targets) {
        const cleanId = msgId.replace(/^<|>$/g, '');
        const searchRes = await client.command(
          `UID SEARCH HEADER Message-ID ${quoteImapString(cleanId)}`,
          timeoutMs,
        );
        for (const uid of parseSearchUids(searchRes.lines)) {
          trashUids.add(uid);
        }
      }
      if (trashUids.size > 0) {
        const trashSet = Array.from(trashUids).join(',');
        await client.command(`UID STORE ${trashSet} +FLAGS.SILENT (\\Deleted)`, timeoutMs);
        await client.command('EXPUNGE', timeoutMs);
      }
    } catch {
      // Non-fatal: tracked copies are already out of Sent.
    }

    await client.command('LOGOUT', timeoutMs).catch(() => {});
    return { movedCount: foundUids.size, archivedCleanCopy };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { movedCount: 0, skippedReason: message };
  } finally {
    client?.close();
  }
}
