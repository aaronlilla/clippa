import Database, { type Database as Db } from 'better-sqlite3'
import { getPaths } from '../util/paths'
import { logger } from '../util/log'
import { runMigrations } from './migrations'

const log = logger('db')

let _db: Db | null = null

export function db(): Db {
  if (_db) return _db
  const { dbPath } = getPaths()
  log.info('opening sqlite', { dbPath })
  const d = new Database(dbPath)
  d.pragma('journal_mode = WAL')
  d.pragma('foreign_keys = ON')
  d.pragma('synchronous = NORMAL')
  runMigrations(d)
  _db = d
  return d
}

export function closeDb(): void {
  if (_db) {
    _db.close()
    _db = null
  }
}
