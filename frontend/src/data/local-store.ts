import { SEED_PHOTO_RECEIVE, SEED_PHOTO_RECEIVE_ITEMS, SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'field-notebook:entries'
// 批量接收照片的申请与逐张明细单独成表，避免和工作台模块行混在一起。
const PHOTO_RECEIVE_KEY = 'field-notebook:photo-receive'
const PHOTO_RECEIVE_ITEM_KEY = 'field-notebook:photo-receive-items'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

// 通用的独立集合存取：照片送交申请、逐张明细各用一个 localStorage 键。
const EXTRA_SEEDERS: Record<string, () => unknown[]> = {
  [PHOTO_RECEIVE_KEY]: () => SEED_PHOTO_RECEIVE,
  [PHOTO_RECEIVE_ITEM_KEY]: () => SEED_PHOTO_RECEIVE_ITEMS,
}

const extraCache = new Map<string, unknown[]>()

function readCollection<T>(key: string): T[] {
  const seed = () => clone((EXTRA_SEEDERS[key]?.() ?? []) as T[])
  if (typeof window === 'undefined' || !window.localStorage) {
    return seed()
  }
  const raw = window.localStorage.getItem(key)
  if (!raw) {
    const fallback = seed()
    window.localStorage.setItem(key, JSON.stringify(fallback))
    return fallback
  }
  try {
    return JSON.parse(raw) as T[]
  } catch {
    const fallback = seed()
    window.localStorage.setItem(key, JSON.stringify(fallback))
    return fallback
  }
}

export function listCollection<T>(key: string): T[] {
  const cached = extraCache.get(key)
  if (cached) {
    return cached as T[]
  }
  const rows = readCollection<T>(key)
  extraCache.set(key, rows)
  return rows
}

export function saveCollection<T>(key: string, rows: T[]): void {
  extraCache.set(key, rows)
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(key, JSON.stringify(rows))
  }
}

export const PHOTO_RECEIVE_STORAGE_KEY = PHOTO_RECEIVE_KEY
export const PHOTO_RECEIVE_ITEM_STORAGE_KEY = PHOTO_RECEIVE_ITEM_KEY
