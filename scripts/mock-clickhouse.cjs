// Minimal mock ClickHouse HTTP server for exercising the bridge without a real cluster.
const http = require('http');

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const q = body.trim();
    const auth = req.headers['authorization'] || '';
    console.log('query:', q.replace(/\n/g, ' | ').slice(0, 160), '| auth present:', auth.startsWith('Basic'));
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');

    if (/SELECT\s+version\(\)/i.test(q)) {
      res.end(JSON.stringify({ meta: [{ name: 'version', type: 'String' }], data: [{ version: '24.8.2.3' }], rows: 1 }));
      return;
    }
    if (/system\.tables/i.test(q)) {
      res.end(JSON.stringify({
        meta: [{ name: 'name', type: 'String' }, { name: 'engine', type: 'String' }],
        data: [{ name: 'events', engine: 'MergeTree' }, { name: 'metrics_raw', engine: 'ReplacingMergeTree' }],
        rows: 2,
      }));
      return;
    }
    if (/CREATE\s+TABLE|DROP\s+TABLE|INSERT\s+INTO/i.test(q)) {
      res.end('');
      return;
    }
    if (/SELECT\s+\*/i.test(q)) {
      res.end(JSON.stringify({
        meta: [{ name: 'id', type: 'Int64' }, { name: 'event', type: 'String' }, { name: 'amount', type: 'Float64' }],
        data: [
          { id: '1', event: 'click', amount: 10.5 },
          { id: '2', event: 'view', amount: 3.25 },
          { id: '3', event: 'purchase', amount: 99.99 },
        ],
        rows: 3,
      }));
      return;
    }
    res.end('Ok.');
  });
});

server.listen(8124, '127.0.0.1', () => console.log('mock ClickHouse HTTP listening on 8124'));
