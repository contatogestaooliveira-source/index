/**
 * ContaPro — Servidor Backend com SQLite
 * =========================================
 * Compatível com o pacote `sqlite3` (API assíncrona).
 *
 * Dependências:
 *   npm install express cors sqlite3
 *
 * Inicie com:
 *   node server.js
 *
 * API REST disponível em: http://localhost:3000
 */

const express = require('express');
const cors    = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path    = require('path');
const fs      = require('fs');

const app     = express();
const PORT    = process.env.PORT || 3000;
// DB_PATH: em produção (Render), aponta para o disco persistente montado em /data.
// Em ambiente local, continua salvando na própria pasta do projeto.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'contapro.db');

// ── Middlewares ───────────────────────────────────────────────────────────────
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── Banco de Dados ────────────────────────────────────────────────────────────
const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) { console.error('Erro ao abrir banco:', err.message); process.exit(1); }
});

// ── Helpers Promise ────────────────────────────────────────────────────────────
/** Executa SQL sem retorno de dados (INSERT, UPDATE, DELETE, CREATE) */
function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

/** Retorna uma única linha */
function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

/** Retorna todas as linhas */
function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

/**
 * Executa um conjunto de operações dentro de uma transação.
 * `fn` recebe um objeto { run, get, all } que usam a conexão
 * transacionada e retornam Promises.
 */
function dbTransaction(fn) {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run('BEGIN', (err) => {
        if (err) return reject(err);
        const result = fn({ run: dbRun, get: dbGet, all: dbAll });
        Promise.resolve(result)
          .then((val) => {
            db.run('COMMIT', (err2) => {
              if (err2) return reject(err2);
              resolve(val);
            });
          })
          .catch((txErr) => {
            db.run('ROLLBACK', () => reject(txErr));
          });
      });
    });
  });
}

// ── Inicialização do Banco ────────────────────────────────────────────────────
async function initDB() {
  await dbRun('PRAGMA journal_mode = WAL');
  await dbRun('PRAGMA foreign_keys = ON');

  await dbRun(`
    CREATE TABLE IF NOT EXISTS empresas (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      razao     TEXT    NOT NULL,
      cnpj      TEXT,
      tipo      TEXT,
      regime    TEXT,
      exercicio TEXT,
      status    TEXT DEFAULT 'ativo',
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS plano_contas (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      cod        TEXT NOT NULL,
      nome       TEXT NOT NULL,
      tipo       TEXT,
      nat        TEXT,
      nivel      INTEGER,
      criado_em  TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT,
      UNIQUE(empresa_id, cod)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS lancamentos (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id   INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      data         TEXT    NOT NULL,
      doc          TEXT,
      deb          TEXT    NOT NULL,
      cred         TEXT    NOT NULL,
      hist         TEXT    NOT NULL,
      valor        REAL    NOT NULL,
      tipo         TEXT    DEFAULT 'normal',
      status       TEXT    DEFAULT 'ativo',
      conciliado   INTEGER DEFAULT 0,
      origem_ofx   INTEGER DEFAULT 0,
      origem_ap    INTEGER DEFAULT 0,
      origem_ap_id INTEGER,
      origem_ar    INTEGER DEFAULT 0,
      origem_ar_id INTEGER,
      criado_em    TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS contas_bancarias (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id     INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      banco          TEXT    NOT NULL,
      tipo           TEXT,
      agencia        TEXT,
      numero         TEXT    NOT NULL,
      conta_contabil TEXT,
      saldo_inicial  REAL    DEFAULT 0,
      status         TEXT    DEFAULT 'ativa',
      obs            TEXT,
      criado_em      TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em  TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS ofx_transacoes (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id        INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      conta_bancaria_id INTEGER,
      data              TEXT,
      desc              TEXT,
      valor             REAL,
      status            TEXT    DEFAULT 'pendente',
      lancado_id        INTEGER,
      criado_em         TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em     TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS saldos_abertura (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      cod        TEXT    NOT NULL,
      saldo_d    REAL    DEFAULT 0,
      saldo_c    REAL    DEFAULT 0,
      atualizado_em TEXT DEFAULT (datetime('now','localtime')),
      UNIQUE(empresa_id, cod)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS contas_pagar (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      fornecedor TEXT,
      desc       TEXT,
      doc        TEXT,
      deb        TEXT,
      cred       TEXT,
      emissao    TEXT,
      venc       TEXT,
      valor      REAL,
      status     TEXT DEFAULT 'aberto',
      pago_em    TEXT,
      banco_cc   INTEGER,
      criado_em  TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS contas_receber (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id  INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
      cliente     TEXT,
      desc        TEXT,
      doc         TEXT,
      deb         TEXT,
      cred        TEXT,
      emissao     TEXT,
      venc        TEXT,
      valor       REAL,
      status      TEXT DEFAULT 'aberto',
      recebido_em TEXT,
      banco_cc    INTEGER,
      criado_em   TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS log_auditoria (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id  INTEGER,
      tabela      TEXT,
      operacao    TEXT,
      registro_id INTEGER,
      dados_antes  TEXT,
      dados_depois TEXT,
      usuario     TEXT DEFAULT 'sistema',
      criado_em   TEXT DEFAULT (datetime('now','localtime'))
    )
  `);
}

// ── Helper de Auditoria ───────────────────────────────────────────────────────
async function auditoria(tabela, operacao, empresa_id, registro_id, antes, depois) {
  try {
    await dbRun(
      `INSERT INTO log_auditoria (tabela, operacao, empresa_id, registro_id, dados_antes, dados_depois)
       VALUES (?,?,?,?,?,?)`,
      [tabela, operacao, empresa_id, registro_id,
       antes  ? JSON.stringify(antes)  : null,
       depois ? JSON.stringify(depois) : null]
    );
  } catch (e) {
    console.error('Erro auditoria:', e.message);
  }
}

// ── Wrapper para rotas assíncronas ────────────────────────────────────────────
const asyncRoute = fn => (req, res) =>
  fn(req, res).catch(err => {
    console.error('Erro na rota:', err.message);
    res.status(500).json({ erro: err.message });
  });

// ══════════════════════════════════════════════════════════════════════════════
// EMPRESAS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/empresas', asyncRoute(async (req, res) => {
  const rows = await dbAll('SELECT * FROM empresas ORDER BY id');
  res.json(rows);
}));

app.post('/api/empresas', asyncRoute(async (req, res) => {
  const { razao, cnpj, tipo, regime, exercicio, status } = req.body;
  if (!razao) return res.status(400).json({ erro: 'Razão social obrigatória' });
  const info = await dbRun(
    `INSERT INTO empresas (razao, cnpj, tipo, regime, exercicio, status)
     VALUES (?,?,?,?,?,?)`,
    [razao, cnpj||'', tipo||'Ltda', regime||'Simples Nacional',
     exercicio||new Date().getFullYear().toString(), status||'ativo']
  );
  const nova = await dbGet('SELECT * FROM empresas WHERE id=?', [info.lastID]);
  await auditoria('empresas', 'INSERT', nova.id, nova.id, null, nova);
  res.json(nova);
}));

app.put('/api/empresas/:id', asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id);
  const anterior = await dbGet('SELECT * FROM empresas WHERE id=?', [id]);
  if (!anterior) return res.status(404).json({ erro: 'Empresa não encontrada' });
  const { razao, cnpj, tipo, regime, exercicio, status } = req.body;
  await dbRun(
    `UPDATE empresas SET razao=?, cnpj=?, tipo=?, regime=?, exercicio=?, status=?,
     atualizado_em=datetime('now','localtime') WHERE id=?`,
    [razao, cnpj, tipo, regime, exercicio, status, id]
  );
  const atualizado = await dbGet('SELECT * FROM empresas WHERE id=?', [id]);
  await auditoria('empresas', 'UPDATE', id, id, anterior, atualizado);
  res.json(atualizado);
}));

app.delete('/api/empresas/:id', asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id);
  const anterior = await dbGet('SELECT * FROM empresas WHERE id=?', [id]);
  if (!anterior) return res.status(404).json({ erro: 'Empresa não encontrada' });
  await dbRun('DELETE FROM empresas WHERE id=?', [id]);
  await auditoria('empresas', 'DELETE', id, id, anterior, null);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// PLANO DE CONTAS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/empresas/:empId/plano', asyncRoute(async (req, res) => {
  const rows = await dbAll(
    'SELECT * FROM plano_contas WHERE empresa_id=? ORDER BY cod',
    [req.params.empId]
  );
  res.json(rows);
}));

app.post('/api/empresas/:empId/plano/bulk', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { contas } = req.body;
  if (!Array.isArray(contas)) return res.status(400).json({ erro: 'Esperado array de contas' });
  await dbTransaction(async ({ run }) => {
    for (const c of contas) {
      await run(
        `INSERT INTO plano_contas (empresa_id, cod, nome, tipo, nat, nivel)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT(empresa_id, cod) DO UPDATE SET
           nome=excluded.nome, tipo=excluded.tipo, nat=excluded.nat, nivel=excluded.nivel,
           atualizado_em=datetime('now','localtime')`,
        [empId, c.cod, c.nome, c.tipo, c.nat, c.nivel||1]
      );
    }
  });
  res.json({ ok: true, total: contas.length });
}));

app.post('/api/empresas/:empId/plano', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { cod, nome, tipo, nat, nivel } = req.body;
  if (!cod || !nome) return res.status(400).json({ erro: 'Código e nome obrigatórios' });
  try {
    const info = await dbRun(
      `INSERT INTO plano_contas (empresa_id, cod, nome, tipo, nat, nivel) VALUES (?,?,?,?,?,?)`,
      [empId, cod, nome, tipo||'1', nat||'D', nivel||4]
    );
    const nova = await dbGet('SELECT * FROM plano_contas WHERE id=?', [info.lastID]);
    await auditoria('plano_contas', 'INSERT', empId, nova.id, null, nova);
    res.json(nova);
  } catch (e) {
    res.status(400).json({ erro: 'Código já existe nesta empresa' });
  }
}));

app.put('/api/empresas/:empId/plano/:cod', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const cod   = req.params.cod;
  const anterior = await dbGet(
    'SELECT * FROM plano_contas WHERE empresa_id=? AND cod=?', [empId, cod]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta não encontrada' });
  const { nome, tipo, nat, nivel } = req.body;
  await dbRun(
    `UPDATE plano_contas SET nome=?, tipo=?, nat=?, nivel=?, atualizado_em=datetime('now','localtime')
     WHERE empresa_id=? AND cod=?`,
    [nome, tipo, nat, nivel, empId, cod]
  );
  const atualizado = await dbGet(
    'SELECT * FROM plano_contas WHERE empresa_id=? AND cod=?', [empId, cod]
  );
  await auditoria('plano_contas', 'UPDATE', empId, anterior.id, anterior, atualizado);
  res.json(atualizado);
}));

app.delete('/api/empresas/:empId/plano/:cod', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const cod   = req.params.cod;
  const anterior = await dbGet(
    'SELECT * FROM plano_contas WHERE empresa_id=? AND cod=?', [empId, cod]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta não encontrada' });
  await dbRun('DELETE FROM plano_contas WHERE empresa_id=? AND cod=?', [empId, cod]);
  await auditoria('plano_contas', 'DELETE', empId, anterior.id, anterior, null);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// LANÇAMENTOS CONTÁBEIS
// ══════════════════════════════════════════════════════════════════════════════
function normalizeLanc(r) {
  return {
    ...r,
    conciliado: !!r.conciliado,
    origem_ofx: !!r.origem_ofx,
    origem_ap:  !!r.origem_ap,
    origem_ar:  !!r.origem_ar,
  };
}

app.get('/api/empresas/:empId/lancamentos', asyncRoute(async (req, res) => {
  const rows = await dbAll(
    'SELECT * FROM lancamentos WHERE empresa_id=? ORDER BY data, id',
    [req.params.empId]
  );
  res.json(rows.map(normalizeLanc));
}));

app.post('/api/empresas/:empId/lancamentos', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { data, doc, deb, cred, hist, valor, tipo, status, conciliado,
          origem_ofx, origem_ap, origem_ap_id, origem_ar, origem_ar_id } = req.body;
  if (!data || !deb || !cred || !hist || valor == null)
    return res.status(400).json({ erro: 'Campos obrigatórios: data, deb, cred, hist, valor' });
  const info = await dbRun(
    `INSERT INTO lancamentos
     (empresa_id, data, doc, deb, cred, hist, valor, tipo, status,
      conciliado, origem_ofx, origem_ap, origem_ap_id, origem_ar, origem_ar_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [empId, data, doc||'—', deb, cred, hist, valor,
     tipo||'normal', status||'ativo',
     conciliado?1:0, origem_ofx?1:0, origem_ap?1:0, origem_ap_id||null,
     origem_ar?1:0, origem_ar_id||null]
  );
  const novo = await dbGet('SELECT * FROM lancamentos WHERE id=?', [info.lastID]);
  await auditoria('lancamentos', 'INSERT', empId, novo.id, null, novo);
  res.json(normalizeLanc(novo));
}));

app.post('/api/empresas/:empId/lancamentos/bulk', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { lancamentos } = req.body;
  if (!Array.isArray(lancamentos)) return res.status(400).json({ erro: 'Esperado array' });
  await dbTransaction(async ({ run }) => {
    for (const l of lancamentos) {
      await run(
        `INSERT INTO lancamentos
         (empresa_id, data, doc, deb, cred, hist, valor, tipo, status,
          conciliado, origem_ofx, origem_ap, origem_ap_id, origem_ar, origem_ar_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [empId, l.data, l.doc||'—', l.deb, l.cred, l.hist, l.valor,
         l.tipo||'normal', l.status||'ativo', l.conciliado?1:0,
         l.origemOFX?1:0, l.origemAP?1:0, l.origemAPid||null,
         l.origemAR?1:0, l.origemARid||null]
      );
    }
  });
  res.json({ ok: true, total: lancamentos.length });
}));

app.put('/api/empresas/:empId/lancamentos/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM lancamentos WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Lançamento não encontrado' });
  const { data, doc, deb, cred, hist, valor, tipo, status, conciliado } = req.body;
  await dbRun(
    `UPDATE lancamentos SET data=?, doc=?, deb=?, cred=?, hist=?, valor=?, tipo=?, status=?, conciliado=?,
     atualizado_em=datetime('now','localtime') WHERE id=? AND empresa_id=?`,
    [data, doc||'—', deb, cred, hist, valor, tipo, status, conciliado?1:0, id, empId]
  );
  const atualizado = await dbGet('SELECT * FROM lancamentos WHERE id=?', [id]);
  await auditoria('lancamentos', 'UPDATE', empId, id, anterior, atualizado);
  res.json(normalizeLanc(atualizado));
}));

app.delete('/api/empresas/:empId/lancamentos/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM lancamentos WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Lançamento não encontrado' });
  await dbRun('DELETE FROM lancamentos WHERE id=? AND empresa_id=?', [id, empId]);
  await auditoria('lancamentos', 'DELETE', empId, id, anterior, null);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// CONTAS BANCÁRIAS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/empresas/:empId/contasbancarias', asyncRoute(async (req, res) => {
  res.json(await dbAll(
    'SELECT * FROM contas_bancarias WHERE empresa_id=? ORDER BY id',
    [req.params.empId]
  ));
}));

app.post('/api/empresas/:empId/contasbancarias', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { banco, tipo, agencia, numero, conta_contabil, saldo_inicial, status, obs } = req.body;
  if (!banco || !numero) return res.status(400).json({ erro: 'Banco e número obrigatórios' });
  const info = await dbRun(
    `INSERT INTO contas_bancarias
     (empresa_id, banco, tipo, agencia, numero, conta_contabil, saldo_inicial, status, obs)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [empId, banco, tipo||'corrente', agencia||'', numero,
     conta_contabil||'', saldo_inicial||0, status||'ativa', obs||'']
  );
  const nova = await dbGet('SELECT * FROM contas_bancarias WHERE id=?', [info.lastID]);
  await auditoria('contas_bancarias', 'INSERT', empId, nova.id, null, nova);
  res.json(nova);
}));

app.put('/api/empresas/:empId/contasbancarias/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM contas_bancarias WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta bancária não encontrada' });
  const { banco, tipo, agencia, numero, conta_contabil, saldo_inicial, status, obs } = req.body;
  await dbRun(
    `UPDATE contas_bancarias SET banco=?, tipo=?, agencia=?, numero=?,
     conta_contabil=?, saldo_inicial=?, status=?, obs=?,
     atualizado_em=datetime('now','localtime') WHERE id=? AND empresa_id=?`,
    [banco, tipo, agencia, numero, conta_contabil, saldo_inicial, status, obs, id, empId]
  );
  const atualizado = await dbGet('SELECT * FROM contas_bancarias WHERE id=?', [id]);
  await auditoria('contas_bancarias', 'UPDATE', empId, id, anterior, atualizado);
  res.json(atualizado);
}));

app.delete('/api/empresas/:empId/contasbancarias/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM contas_bancarias WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta bancária não encontrada' });
  await dbRun('DELETE FROM contas_bancarias WHERE id=? AND empresa_id=?', [id, empId]);
  await auditoria('contas_bancarias', 'DELETE', empId, id, anterior, null);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// OFX / EXTRATO BANCÁRIO
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/empresas/:empId/ofx', asyncRoute(async (req, res) => {
  res.json(await dbAll(
    'SELECT * FROM ofx_transacoes WHERE empresa_id=? ORDER BY data, id',
    [req.params.empId]
  ));
}));

app.post('/api/empresas/:empId/ofx/bulk', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { transacoes } = req.body;
  if (!Array.isArray(transacoes)) return res.status(400).json({ erro: 'Esperado array' });
  await dbTransaction(async ({ run }) => {
    for (const t of transacoes) {
      await run(
        `INSERT INTO ofx_transacoes
         (empresa_id, conta_bancaria_id, data, desc, valor, status, lancado_id)
         VALUES (?,?,?,?,?,?,?)`,
        [empId, t.contaBancaria||null, t.data, t.desc, t.valor,
         t.status||'pendente', t.lancadoId||null]
      );
    }
  });
  res.json({ ok: true, total: transacoes.length });
}));

app.put('/api/empresas/:empId/ofx/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM ofx_transacoes WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Transação não encontrada' });
  const { status, lancado_id } = req.body;
  await dbRun(
    `UPDATE ofx_transacoes SET status=?, lancado_id=?,
     atualizado_em=datetime('now','localtime') WHERE id=? AND empresa_id=?`,
    [status, lancado_id||null, id, empId]
  );
  const atualizado = await dbGet('SELECT * FROM ofx_transacoes WHERE id=?', [id]);
  await auditoria('ofx_transacoes', 'UPDATE', empId, id, anterior, atualizado);
  res.json(atualizado);
}));

app.delete('/api/empresas/:empId/ofx/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM ofx_transacoes WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Transação não encontrada' });
  await dbRun('DELETE FROM ofx_transacoes WHERE id=? AND empresa_id=?', [id, empId]);
  await auditoria('ofx_transacoes', 'DELETE', empId, id, anterior, null);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// SALDOS DE ABERTURA
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/empresas/:empId/saldosabertura', asyncRoute(async (req, res) => {
  const rows = await dbAll(
    'SELECT * FROM saldos_abertura WHERE empresa_id=?', [req.params.empId]
  );
  const obj = {};
  rows.forEach(r => { obj[r.cod] = { D: r.saldo_d, C: r.saldo_c }; });
  res.json(obj);
}));

app.post('/api/empresas/:empId/saldosabertura/bulk', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { saldos } = req.body;
  if (!saldos || typeof saldos !== 'object')
    return res.status(400).json({ erro: 'Esperado objeto saldos' });
  await dbTransaction(async ({ run }) => {
    for (const [cod, val] of Object.entries(saldos)) {
      await run(
        `INSERT INTO saldos_abertura (empresa_id, cod, saldo_d, saldo_c)
         VALUES (?,?,?,?)
         ON CONFLICT(empresa_id, cod) DO UPDATE SET
           saldo_d=excluded.saldo_d, saldo_c=excluded.saldo_c,
           atualizado_em=datetime('now','localtime')`,
        [empId, cod, val.D||0, val.C||0]
      );
    }
  });
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// CONTAS A PAGAR
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/empresas/:empId/contaspagar', asyncRoute(async (req, res) => {
  res.json(await dbAll(
    'SELECT * FROM contas_pagar WHERE empresa_id=? ORDER BY venc, id',
    [req.params.empId]
  ));
}));

app.post('/api/empresas/:empId/contaspagar', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { fornecedor, desc, doc, deb, cred, emissao, venc, valor, status, pago_em, banco_cc } = req.body;
  const info = await dbRun(
    `INSERT INTO contas_pagar
     (empresa_id, fornecedor, desc, doc, deb, cred, emissao, venc, valor, status, pago_em, banco_cc)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [empId, fornecedor||'', desc||'', doc||'—', deb||'', cred||'',
     emissao||'', venc||'', valor||0, status||'aberto', pago_em||null, banco_cc||null]
  );
  const novo = await dbGet('SELECT * FROM contas_pagar WHERE id=?', [info.lastID]);
  await auditoria('contas_pagar', 'INSERT', empId, novo.id, null, novo);
  res.json(novo);
}));

app.put('/api/empresas/:empId/contaspagar/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM contas_pagar WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta a pagar não encontrada' });
  const { fornecedor, desc, doc, deb, cred, emissao, venc, valor, status, pago_em, banco_cc } = req.body;
  await dbRun(
    `UPDATE contas_pagar SET fornecedor=?, desc=?, doc=?, deb=?, cred=?, emissao=?, venc=?,
     valor=?, status=?, pago_em=?, banco_cc=?,
     atualizado_em=datetime('now','localtime') WHERE id=? AND empresa_id=?`,
    [fornecedor, desc, doc, deb, cred, emissao, venc, valor, status,
     pago_em||null, banco_cc||null, id, empId]
  );
  const atualizado = await dbGet('SELECT * FROM contas_pagar WHERE id=?', [id]);
  await auditoria('contas_pagar', 'UPDATE', empId, id, anterior, atualizado);
  res.json(atualizado);
}));

app.delete('/api/empresas/:empId/contaspagar/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM contas_pagar WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta a pagar não encontrada' });
  await dbRun('DELETE FROM contas_pagar WHERE id=? AND empresa_id=?', [id, empId]);
  await auditoria('contas_pagar', 'DELETE', empId, id, anterior, null);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// CONTAS A RECEBER
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/empresas/:empId/contasreceber', asyncRoute(async (req, res) => {
  res.json(await dbAll(
    'SELECT * FROM contas_receber WHERE empresa_id=? ORDER BY venc, id',
    [req.params.empId]
  ));
}));

app.post('/api/empresas/:empId/contasreceber', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const { cliente, desc, doc, deb, cred, emissao, venc, valor, status, recebido_em, banco_cc } = req.body;
  const info = await dbRun(
    `INSERT INTO contas_receber
     (empresa_id, cliente, desc, doc, deb, cred, emissao, venc, valor, status, recebido_em, banco_cc)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [empId, cliente||'', desc||'', doc||'—', deb||'', cred||'',
     emissao||'', venc||'', valor||0, status||'aberto', recebido_em||null, banco_cc||null]
  );
  const nova = await dbGet('SELECT * FROM contas_receber WHERE id=?', [info.lastID]);
  await auditoria('contas_receber', 'INSERT', empId, nova.id, null, nova);
  res.json(nova);
}));

app.put('/api/empresas/:empId/contasreceber/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM contas_receber WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta a receber não encontrada' });
  const { cliente, desc, doc, deb, cred, emissao, venc, valor, status, recebido_em, banco_cc } = req.body;
  await dbRun(
    `UPDATE contas_receber SET cliente=?, desc=?, doc=?, deb=?, cred=?, emissao=?, venc=?,
     valor=?, status=?, recebido_em=?, banco_cc=?,
     atualizado_em=datetime('now','localtime') WHERE id=? AND empresa_id=?`,
    [cliente, desc, doc, deb, cred, emissao, venc, valor, status,
     recebido_em||null, banco_cc||null, id, empId]
  );
  const atualizado = await dbGet('SELECT * FROM contas_receber WHERE id=?', [id]);
  await auditoria('contas_receber', 'UPDATE', empId, id, anterior, atualizado);
  res.json(atualizado);
}));

app.delete('/api/empresas/:empId/contasreceber/:id', asyncRoute(async (req, res) => {
  const id    = parseInt(req.params.id);
  const empId = parseInt(req.params.empId);
  const anterior = await dbGet(
    'SELECT * FROM contas_receber WHERE id=? AND empresa_id=?', [id, empId]
  );
  if (!anterior) return res.status(404).json({ erro: 'Conta a receber não encontrada' });
  await dbRun('DELETE FROM contas_receber WHERE id=? AND empresa_id=?', [id, empId]);
  await auditoria('contas_receber', 'DELETE', empId, id, anterior, null);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════════════════════════════════════════
// LOG DE AUDITORIA
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/auditoria', asyncRoute(async (req, res) => {
  const limite = parseInt(req.query.limite) || 200;
  const rows = await dbAll(
    'SELECT * FROM log_auditoria ORDER BY id DESC LIMIT ?', [limite]
  );
  res.json(rows);
}));

// ══════════════════════════════════════════════════════════════════════════════
// SYNC COMPLETO
// ══════════════════════════════════════════════════════════════════════════════
app.post('/api/sync/:empId', asyncRoute(async (req, res) => {
  const empId = parseInt(req.params.empId);
  const {
    lancamentos: lArr,
    contas:       cArr,
    ofxData:      oArr,
    contasBancarias: cbArr,
    saldosAbertura:  saObj,
    contasPagar:  cpArr,
    contasReceber: crArr,
  } = req.body;

  await dbTransaction(async ({ run }) => {
    // Plano de contas
    if (Array.isArray(cArr) && cArr.length) {
      await run('DELETE FROM plano_contas WHERE empresa_id=?', [empId]);
      for (const c of cArr) {
        await run(
          `INSERT OR IGNORE INTO plano_contas (empresa_id, cod, nome, tipo, nat, nivel)
           VALUES (?,?,?,?,?,?)`,
          [empId, c.cod, c.nome, c.tipo||'1', c.nat||'D', c.nivel||1]
        );
      }
    }
    // Lançamentos
    if (Array.isArray(lArr)) {
      await run('DELETE FROM lancamentos WHERE empresa_id=?', [empId]);
      for (const l of lArr) {
        await run(
          `INSERT INTO lancamentos
           (empresa_id, data, doc, deb, cred, hist, valor, tipo, status,
            conciliado, origem_ofx, origem_ap, origem_ap_id, origem_ar, origem_ar_id)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [empId, l.data, l.doc||'—', l.deb, l.cred, l.hist, l.valor,
           l.tipo||'normal', l.status||'ativo', l.conciliado?1:0,
           l.origemOFX?1:0, l.origemAP?1:0, l.origemAPid||null,
           l.origemAR?1:0, l.origemARid||null]
        );
      }
    }
    // OFX
    if (Array.isArray(oArr)) {
      await run('DELETE FROM ofx_transacoes WHERE empresa_id=?', [empId]);
      for (const t of oArr) {
        await run(
          `INSERT INTO ofx_transacoes
           (empresa_id, conta_bancaria_id, data, desc, valor, status, lancado_id)
           VALUES (?,?,?,?,?,?,?)`,
          [empId, t.contaBancaria||null, t.data, t.desc, t.valor,
           t.status||'pendente', t.lancadoId||null]
        );
      }
    }
    // Contas Bancárias
    if (Array.isArray(cbArr)) {
      await run('DELETE FROM contas_bancarias WHERE empresa_id=?', [empId]);
      for (const cb of cbArr) {
        await run(
          `INSERT INTO contas_bancarias
           (empresa_id, banco, tipo, agencia, numero, conta_contabil, saldo_inicial, status, obs)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [empId, cb.banco||'', cb.tipo||'corrente', cb.agencia||'',
           cb.numero||'', cb.contaContabil||'', cb.saldoInicial||0,
           cb.status||'ativa', cb.obs||'']
        );
      }
    }
    // Saldos de Abertura
    if (saObj && typeof saObj === 'object') {
      await run('DELETE FROM saldos_abertura WHERE empresa_id=?', [empId]);
      for (const [cod, val] of Object.entries(saObj)) {
        await run(
          `INSERT INTO saldos_abertura (empresa_id, cod, saldo_d, saldo_c) VALUES (?,?,?,?)`,
          [empId, cod, val.D||0, val.C||0]
        );
      }
    }
    // Contas a Pagar
    if (Array.isArray(cpArr)) {
      await run('DELETE FROM contas_pagar WHERE empresa_id=?', [empId]);
      for (const p of cpArr) {
        await run(
          `INSERT INTO contas_pagar
           (empresa_id, fornecedor, desc, doc, deb, cred, emissao, venc, valor, status, pago_em, banco_cc)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [empId, p.fornecedor||'', p.desc||'', p.doc||'—', p.deb||'', p.cred||'',
           p.emissao||'', p.venc||'', p.valor||0, p.status||'aberto',
           p.pagoEm||null, p.bancoCC||null]
        );
      }
    }
    // Contas a Receber
    if (Array.isArray(crArr)) {
      await run('DELETE FROM contas_receber WHERE empresa_id=?', [empId]);
      for (const r of crArr) {
        await run(
          `INSERT INTO contas_receber
           (empresa_id, cliente, desc, doc, deb, cred, emissao, venc, valor, status, recebido_em, banco_cc)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [empId, r.cliente||'', r.desc||'', r.doc||'—', r.deb||'', r.cred||'',
           r.emissao||'', r.venc||'', r.valor||0, r.status||'aberto',
           r.recebidoEm||null, r.bancoCC||null]
        );
      }
    }
  });

  res.json({ ok: true });
}));

// ── Status / Saúde ────────────────────────────────────────────────────────────
app.get('/api/status', asyncRoute(async (req, res) => {
  const emp  = await dbGet('SELECT COUNT(*) AS c FROM empresas');
  const lanc = await dbGet('SELECT COUNT(*) AS c FROM lancamentos');
  res.json({
    ok: true,
    versao: '1.0.0',
    db: DB_PATH,
    empresas:    emp.c,
    lancamentos: lanc.c,
    timestamp:   new Date().toISOString(),
  });
}));

// ── Iniciar Servidor ──────────────────────────────────────────────────────────
initDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log('');
      console.log('╔════════════════════════════════════════════╗');
      console.log('║   ContaPro — Servidor Backend SQLite       ║');
      console.log('╠════════════════════════════════════════════╣');
      console.log(`║   API:    http://localhost:${PORT}/api/status`);
      console.log(`║   Banco:  ${DB_PATH}`);
      console.log('║                                            ║');
      console.log('║   Abra o sistema no navegador em:          ║');
      console.log(`║   http://localhost:${PORT}`);
      console.log('╚════════════════════════════════════════════╝');
      console.log('');
    });
  })
  .catch(err => {
    console.error('Falha ao inicializar banco:', err.message);
    process.exit(1);
  });
