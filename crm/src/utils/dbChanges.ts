/**
 * Sends only what changed instead of the whole database, so two people (or a staff member and a
 * buyer) can save at the same time without erasing each other's data. Used by browser and server.
 */
type Row = Record<string, unknown>;
type RowKey = string | number;

interface RowUpdate {
  key: RowKey;
  set: Row;
  /** Counters travel as differences: a sale made meanwhile must not be undone. */
  inc: Record<string, number>;
  nested: Record<string, ListChanges>;
}

interface ListChanges {
  add: Row[];
  update: RowUpdate[];
  remove: RowKey[];
}

export interface DbChanges {
  lists: Record<string, ListChanges>;
  settings: Row;
  draft?: { value: unknown };
}

interface ListSpec {
  keyField: string;
  counters?: string[];
  nested?: Record<string, ListSpec>;
}

const LISTS: Record<string, ListSpec> = {
  products: { keyField: 'id', counters: ['stock', 'totalSold'] },
  b2bCompanies: {
    keyField: 'id',
    nested: {
      orders: { keyField: 'orderNumber' },
      activities: { keyField: 'id' },
      pics: { keyField: 'id' },
    },
  },
  workSchedules: { keyField: 'id' },
};

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const asRows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : []);
const isObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function diffList(before: Row[], after: Row[], spec: ListSpec): ListChanges {
  const keyOf = (row: Row) => row[spec.keyField] as RowKey;
  const old = new Map(before.map((row) => [keyOf(row), row]));
  const kept = new Set(after.map(keyOf));
  const changes: ListChanges = {
    add: after.filter((row) => !old.has(keyOf(row))),
    update: [],
    remove: before.map(keyOf).filter((key) => !kept.has(key)),
  };

  for (const row of after) {
    const prev = old.get(keyOf(row));
    if (!prev || prev === row) continue;
    const update: RowUpdate = { key: keyOf(row), set: {}, inc: {}, nested: {} };
    for (const field of new Set([...Object.keys(prev), ...Object.keys(row)])) {
      if (same(prev[field], row[field])) continue;
      const nestedSpec = spec.nested?.[field];
      if (nestedSpec) {
        const nested = diffList(asRows(prev[field]), asRows(row[field]), nestedSpec);
        if (!isListEmpty(nested)) update.nested[field] = nested;
      } else if (spec.counters?.includes(field)) {
        update.inc[field] = Number(row[field] || 0) - Number(prev[field] || 0);
      } else {
        // null survives JSON, undefined does not: a cleared field must still reach the server
        update.set[field] = row[field] ?? null;
      }
    }
    if ([update.set, update.inc, update.nested].some((part) => Object.keys(part).length > 0)) {
      changes.update.push(update);
    }
  }
  return changes;
}

const isListEmpty = (list: ListChanges) =>
  list.add.length === 0 && list.update.length === 0 && list.remove.length === 0;

export function diffDb(before: object, after: object): DbChanges {
  const prev = before as Row;
  const next = after as Row;
  const changes: DbChanges = { lists: {}, settings: {} };
  for (const [name, spec] of Object.entries(LISTS)) {
    const list = diffList(asRows(prev[name]), asRows(next[name]), spec);
    if (!isListEmpty(list)) changes.lists[name] = list;
  }
  const prevSettings = (prev.settings || {}) as Row;
  for (const [field, value] of Object.entries((next.settings || {}) as Row)) {
    if (!same(prevSettings[field], value)) changes.settings[field] = value;
  }
  if (!same(prev.b2bDraft ?? null, next.b2bDraft ?? null)) {
    changes.draft = { value: next.b2bDraft ?? null };
  }
  return changes;
}

export const hasChanges = (changes: DbChanges) =>
  Object.keys(changes.lists).length > 0 ||
  Object.keys(changes.settings).length > 0 ||
  changes.draft !== undefined;

function applyList(
  rows: Row[],
  changes: ListChanges,
  spec: ListSpec,
  onNewId?: (from: number, to: number) => void
): Row[] {
  const keyOf = (row: Row) => row[spec.keyField] as RowKey;
  const removed = new Set(asRows(changes.remove) as unknown as RowKey[]);
  const updates = new Map(
    (asRows(changes.update) as unknown as RowUpdate[]).map((u) => [u.key, u])
  );

  const result = rows
    .filter((row) => !removed.has(keyOf(row)))
    .map((row) => {
      const update = updates.get(keyOf(row));
      if (!update) return row;
      const next: Row = { ...row };
      for (const [field, value] of Object.entries(update.set || {})) {
        if (field === spec.keyField || spec.nested?.[field]) continue;
        next[field] = value === null && !(row[field] === null) ? undefined : value;
      }
      for (const field of spec.counters || []) {
        const delta = Number(update.inc?.[field]);
        if (Number.isFinite(delta)) next[field] = Math.max(0, Number(row[field] || 0) + delta);
      }
      for (const [field, nestedSpec] of Object.entries(spec.nested || {})) {
        const nested = update.nested?.[field];
        if (nested) next[field] = applyList(asRows(row[field]), nested, nestedSpec);
      }
      return next;
    });

  // Someone else may have taken the same number meanwhile; the newcomer then gets the next one
  const added: Row[] = [];
  for (const row of asRows(changes.add).filter(isObject)) {
    const all = [...result, ...added];
    const next = { ...row };
    if (all.some((other) => Number(other.id) === Number(row.id)) || !Number(row.id)) {
      next.id = all.reduce((max, other) => Math.max(max, Number(other.id) || 0), 0) + 1;
      onNewId?.(Number(row.id), next.id as number);
      if (typeof row.scheduleCode === 'string') {
        next.scheduleCode = `SCH-${String(next.id).padStart(3, '0')}`;
      }
    }
    if (spec.keyField !== 'id' && all.some((other) => keyOf(other) === keyOf(next))) {
      next[spec.keyField] = `${String(next[spec.keyField])}-${String(next.id)}`;
    }
    added.push(next);
  }
  return [...added, ...result];
}

export function applyDbChanges<T extends object>(db: T, changes: DbChanges): T {
  const next: Row = { ...(db as Row) };
  const newCompanyIds = new Map<number, number>();
  const lists = changes.lists || {};

  for (const [name, spec] of Object.entries(LISTS)) {
    let list = lists[name];
    if (!list) continue;
    if (name === 'workSchedules' && newCompanyIds.size > 0) {
      list = {
        ...list,
        add: asRows(list.add).map((row) => {
          const movedTo = newCompanyIds.get(Number(row.companyId));
          return movedTo ? { ...row, companyId: movedTo } : row;
        }),
      };
    }
    next[name] = applyList(
      asRows(next[name]),
      list,
      spec,
      name === 'b2bCompanies' ? (from, to) => newCompanyIds.set(from, to) : undefined
    );
  }
  if (isObject(changes.settings)) next.settings = { ...(next.settings as Row), ...changes.settings };
  if (changes.draft) next.b2bDraft = changes.draft.value;
  return next as T;
}
