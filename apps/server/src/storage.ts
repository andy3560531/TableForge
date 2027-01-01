import { Progression } from './progression.ts';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Player } from '@tableforge/protocol';

export type Guest = Player & { passwordHash: string | null };

export interface Guests {
  progression: Progression;
  create(guest: Guest, tokenHash: string): void;
  find(id: string): Guest | undefined;
  byToken(tokenHash: string): Guest | undefined;
  replaceToken(id: string, tokenHash: string): void;
}

export function openGuests(path: string): Guests {
  if (process.env.DATABASE_TYPE && process.env.DATABASE_TYPE !== 'sqlite') {
    throw new Error('当前版本仅支持 DATABASE_TYPE=sqlite');
  }
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS guests (
    id TEXT PRIMARY KEY NOT NULL,
    nickname TEXT NOT NULL,
    passwordHash TEXT,
    tokenHash TEXT NOT NULL UNIQUE
  ) STRICT;`);
  const insert = db.prepare('INSERT INTO guests (id, nickname, passwordHash, tokenHash) VALUES (?, ?, ?, ?)');
  const byId = db.prepare('SELECT id, nickname, passwordHash FROM guests WHERE id = ?');
  const byToken = db.prepare('SELECT id, nickname, passwordHash FROM guests WHERE tokenHash = ?');
  const replace = db.prepare('UPDATE guests SET tokenHash = ? WHERE id = ?');
  return {
    progression: new Progression(db),
    create: (guest, token) => { insert.run(guest.id, guest.nickname, guest.passwordHash, token); },
    find: id => byId.get(id) as Guest | undefined,
    byToken: token => byToken.get(token) as Guest | undefined,
    replaceToken: (id, token) => { replace.run(token, id); },
  };
}
