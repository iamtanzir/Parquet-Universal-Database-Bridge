// Build a real SQLite database file for testing the libsql bridge path.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const SQL = await initSqlJs({
    locateFile: (f) => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f),
  });
  const db = new SQL.Database();
  db.run('CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price REAL, active INTEGER)');
  db.run(
    "INSERT INTO products (name, price, active) VALUES ('Widget', 9.99, 1), ('Gadget', 19.5, 1), ('Gizmo', 4.25, 0), ('Doohickey', 149.75, 1)"
  );
  const out = path.join(__dirname, 'test_bridge.db');
  fs.writeFileSync(out, Buffer.from(db.export()));
  db.close();
  console.log('test_bridge.db written:', fs.statSync(out).size, 'bytes');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
