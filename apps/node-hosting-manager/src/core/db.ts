type DB = {
  initialize: () => Promise<void>;
  destroy: () => Promise<void>;
};

const db: DB = {
  initialize: async () => {},
  destroy: async () => {},
};

export { type DB };
export default db;
