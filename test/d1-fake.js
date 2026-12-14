// A D1 binding over node:sqlite for the Worker tests. batch() runs its statements in one
// transaction, as D1 does. Hooks, for testing what the Worker does when D1 misbehaves:
//   fail(sql)       the statement throws (inside a batch, the whole batch rolls back)
//   failAfter(sql)  the statement's write commits, then the reply is lost: it throws after
//                   running on its own, or after its batch commits
//   lostReply()     awaited after a failAfter commit, before the error reaches the Worker:
//                   other requests can run in that window
//   queries         counts the statements run, for D1's per-request query limit
const returnsRows = sql => /^\s*SELECT\b|\bRETURNING\b/i.test(sql);

export function fakeD1(database, hooks = {}) {
  const stats = { queries: 0 };
  const execute = (sql, args) => {
    stats.queries++;
    if (hooks.fail?.(sql)) throw new Error('D1_ERROR: injected failure');
    if (!returnsRows(sql)) return { results: [], meta: database.prepare(sql).run(...args) };
    const results = database.prepare(sql).all(...args);
    return { results, meta: { changes: results.length } };
  };
  const lost = () => new Error('D1_ERROR: reply lost after commit');
  const single = (sql, args) => {
    const result = execute(sql, args);
    if (hooks.failAfter?.(sql)) throw lost();
    return result;
  };
  return {
    stats,
    prepare: sql => ({
      bind: (...args) => ({
        sql, args,
        first: async () => single(sql, args).results[0] ?? null,
        all: async () => single(sql, args),
        run: async () => single(sql, args),
      }),
    }),
    batch: async statements => {
      database.exec('BEGIN');
      let results;
      try {
        results = statements.map(({ sql, args }) => execute(sql, args));
        database.exec('COMMIT');
      } catch (failure) {
        database.exec('ROLLBACK');
        throw failure;
      }
      if (statements.some(({ sql }) => hooks.failAfter?.(sql))) {
        await hooks.lostReply?.();
        throw lost();
      }
      return results;
    },
  };
}
