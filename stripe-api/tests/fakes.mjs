/** Minimal in-memory Firestore + Stripe doubles for unit tests (no network, no credentials). */

export function fakeDb(seed = {}) {
  const data = new Map();
  for (const [col, docs] of Object.entries(seed)) {
    data.set(col, new Map(Object.entries(docs).map(([id, value]) => [id, { ...value }])));
  }
  const coll = (name) => {
    if (!data.has(name)) data.set(name, new Map());
    return data.get(name);
  };
  let auto = 0;
  const docRef = (col, id) => {
    const ref = {
      id,
      async get() {
        const value = coll(col).get(id);
        return { id, exists: value !== undefined, ref, data: () => (value === undefined ? undefined : { ...value }) };
      },
      async set(patch, opts = {}) {
        const prev = opts.merge ? coll(col).get(id) || {} : {};
        coll(col).set(id, { ...prev, ...patch });
      },
      async delete() {
        coll(col).delete(id);
      },
      collection: (sub) => collection(`${col}/${id}/${sub}`),
    };
    return ref;
  };
  const query = (col, filters, max) => ({
    where: (field, op, value) => query(col, [...filters, [field, op, value]], max),
    limit: (n) => query(col, filters, n),
    async get() {
      const docs = [];
      for (const [id, value] of coll(col)) {
        if (filters.every(([f, op, v]) => op === "array-contains" ? Array.isArray(value[f]) && value[f].includes(v) : value[f] === v)) {
          const ref = docRef(col, id);
          docs.push({ id, exists: true, ref, data: () => ({ ...value }) });
        }
        if (max && docs.length >= max) break;
      }
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });
  const collection = (col) => ({
    doc: (id) => docRef(col, id ?? `auto${++auto}`),
    where: (field, op, value) => query(col, [[field, op, value]]),
    limit: (n) => query(col, [], n),
    get: () => query(col, []).get(),
    async add(value) {
      const ref = docRef(col, `auto${++auto}`);
      await ref.set(value);
      return ref;
    },
  });
  return {
    collection,
    raw: (col, id) => coll(col).get(id),
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, patch, opts) => ref.set(patch, opts),
      };
      return fn(tx);
    },
  };
}

export function fakeStripe({ intents = {}, transfers = {}, customers = {}, missingCustomers = [], failReversal = false } = {}) {
  const calls = { create: [], createOpts: [], update: [], cancel: [], transfers: [], reversals: [], customers: [], customerSessions: [] };
  const missing = new Set(missingCustomers);
  let n = 0;
  return {
    calls,
    customers: {
      async create(params, opts) {
        const id = `cus_new_${++n}`;
        const customer = { id, ...params };
        customers[id] = customer;
        calls.customers.push({ params, opts: opts || null });
        return customer;
      },
    },
    customerSessions: {
      async create(params) {
        calls.customerSessions.push(params);
        if (missing.has(params.customer)) {
          missing.delete(params.customer);
          throw Object.assign(new Error("No such customer"), { code: "resource_missing", statusCode: 404 });
        }
        return { client_secret: `cuss_${params.customer}_secret_${++n}`, customer: params.customer, components: params.components };
      },
    },
    paymentIntents: {
      async retrieve(id) {
        if (!intents[id]) throw Object.assign(new Error("No such payment_intent"), { statusCode: 404 });
        return { ...intents[id] };
      },
      async create(params, opts) {
        const id = `pi_new_${++n}`;
        const intent = { id, client_secret: `${id}_secret`, status: "requires_payment_method", ...params };
        intents[id] = intent;
        calls.create.push(params);
        calls.createOpts.push(opts || null);
        return intent;
      },
      async update(id, params) {
        calls.update.push({ id, params });
        intents[id] = { ...intents[id], ...params };
        return intents[id];
      },
      async cancel(id) {
        calls.cancel.push(id);
        intents[id] = { ...intents[id], status: "canceled" };
        return intents[id];
      },
    },
    transfers: {
      async create(params, opts) {
        calls.transfers.push({ params, opts });
        return { id: `tr_new_${++n}`, ...params };
      },
      async retrieve(id) {
        if (!transfers[id]) throw new Error("No such transfer");
        return { ...transfers[id] };
      },
      async createReversal(id, params, opts) {
        if (failReversal) throw new Error("insufficient funds on connected account");
        calls.reversals.push({ id, params, opts });
        transfers[id] = { ...transfers[id], amount_reversed: (transfers[id].amount_reversed || 0) + params.amount };
        return { id: `trr_${++n}`, transfer: id, ...params };
      },
    },
  };
}
