'use strict';
const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),{createHash}=require('node:crypto');
const digest=s=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
class SQLiteStorage{
 constructor({database}={}){if(!database)throw Error('LEDGER_PATH_REQUIRED');this.database=database;this.durability=Object.freeze({kind:'local-sqlite',verified:false,independentLocalDisk:false});this.closed=false;
  try{this.db=new DatabaseSync(database);this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');const tables=this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(x=>x.name);if(tables.length&&(!tables.includes('ledger')||!tables.includes('ledger_meta')))throw Error('LEDGER_SCHEMA_UNSUPPORTED');
   this.db.exec('CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,data TEXT NOT NULL,digest TEXT NOT NULL);CREATE TABLE IF NOT EXISTS ledger_meta(id INTEGER PRIMARY KEY CHECK(id=1),initialized INTEGER NOT NULL)');
   const meta=this.db.prepare('SELECT initialized FROM ledger_meta WHERE id=1').get();if(!meta){this.db.exec('BEGIN IMMEDIATE');try{this.db.prepare('INSERT INTO ledger VALUES(1,0,?,?)').run('null',digest(null));this.db.exec('INSERT INTO ledger_meta VALUES(1,1);COMMIT')}catch(e){this.db.exec('ROLLBACK');throw e}}
  }catch{try{this.db?.close()}catch{}throw Error('LEDGER_UNAVAILABLE_OR_CORRUPT')}
 }
 read(){if(this.closed)throw Error('LEDGER_UNAVAILABLE');try{const r=this.db.prepare('SELECT * FROM ledger WHERE id=1').get();if(!r)throw Error('LEDGER_MISSING');const state=JSON.parse(r.data);if(!Number.isSafeInteger(r.version)||r.version<0||digest(state)!==r.digest)throw Error('LEDGER_INTEGRITY');return {version:r.version,state,digest:r.digest}}catch(e){if(/^LEDGER_/.test(e.message))throw e;throw Error('LEDGER_UNAVAILABLE')}}
 compareAndSwap(version,state){if(this.closed)throw Error('LEDGER_UNAVAILABLE');this.db.exec('BEGIN IMMEDIATE');try{const r=this.read();if(r.version!==version){this.db.exec('ROLLBACK');return false}this.db.prepare('UPDATE ledger SET version=?,data=?,digest=? WHERE id=1').run(version+1,JSON.stringify(state),digest(state));this.db.exec('COMMIT');return true}catch(e){try{this.db.exec('ROLLBACK')}catch{}throw e}}
 close(){if(!this.closed){this.closed=true;this.db.close()}}
}
module.exports={SQLiteStorage,digest};
