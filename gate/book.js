import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { book,admit,venue,cancel } from './orders.js';
import { delayCommit,extraGrant,rebookOrder } from './adjust.js';
import { validateState } from '../atlas/guard.js';
import { code,need,object } from '../atlas/values.js';

const handlers = { book,admit,venue,cancel,delay:delayCommit,extra:extraGrant,rebook:rebookOrder };
const schema = `
  CREATE TABLE IF NOT EXISTS registry (
    key INTEGER PRIMARY KEY CHECK(key=1),
    seq INTEGER NOT NULL CHECK(seq>=0),
    payload TEXT NOT NULL CHECK(json_valid(payload))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS receipt (
    request TEXT PRIMARY KEY,
    seq INTEGER NOT NULL UNIQUE,
    digest TEXT NOT NULL,
    response TEXT NOT NULL CHECK(json_valid(response))
  ) STRICT;
  INSERT OR IGNORE INTO registry VALUES(1,0,'{"orders":{},"closures":{}}');
`;

function ordered(input) {
  if (Array.isArray(input)) return input.map(ordered);
  if (input && typeof input === 'object') {
    return Object.fromEntries(Object.keys(input).sort().map(key => [key,ordered(input[key])]));
  }
  return input;
}

export function openBook(path, clock = () => new Date()) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)),{recursive:true});
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version === 0) db.exec('BEGIN IMMEDIATE;' + schema + 'PRAGMA user_version=1;COMMIT;');
    else if (version !== 1) throw new Error('不识别此账册版本');
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('预约账册校验失败');
  } catch (error) {
    db.close();
    throw error;
  }

  const current = db.prepare('SELECT seq,payload FROM registry WHERE key=1');
  try {
    validateState(JSON.parse(current.get().payload));
  } catch (error) {
    db.close();
    throw error;
  }
  const put = db.prepare('UPDATE registry SET seq=?,payload=? WHERE key=1');
  const from = db.prepare('SELECT digest,response FROM receipt WHERE request=?');
  const remember = db.prepare('INSERT INTO receipt VALUES (?,?,?,?)');

  function perform(action, request) {
    object(request);
    need(Object.hasOwn(handlers,action),'operation','办理入口无效',404);
    const id = code(request.request,'办理');
    const digest = createHash('sha256').update(JSON.stringify(ordered({action,request}))).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      const duplicate = from.get(id);
      if (duplicate) {
        need(duplicate.digest === digest,'request-clash','同一办理号已有不同内容',409);
        db.exec('COMMIT');
        return {...JSON.parse(duplicate.response),repeated:true};
      }
      const old = current.get();
      const state = JSON.parse(old.payload);
      const value = handlers[action](state,request,clock().toISOString());
      const sequence = old.seq + 1;
      const answer = {sequence,value};
      put.run(sequence,JSON.stringify(state));
      remember.run(id,sequence,digest,JSON.stringify(answer));
      db.exec('COMMIT');
      return {...answer,repeated:false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    get() { return JSON.parse(current.get().payload); },
    perform,
    close() { db.close(); },
  };
}
