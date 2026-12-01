// Abertura automática da lista. Cada grupo tem a sua agenda: "toda quarta
// 13h, abre a lista da sexta" — era o que um admin fazia na mão, às 13:00 em
// ponto, toda semana (listas de 30/09, 07/10 e 14/10).
//
// A lista sai IGUAL à do #abrirlistade (é ele que roda por baixo): mensalistas,
// valor padrão, anúncio no grupo. Na última sexta do mês, valor e nome
// próprios (a sexta de 3h, R$ 17). Se o bot estava fora na hora, abre assim
// que voltar — até o dia do jogo. Nunca abre duas vezes a mesma data: se um
// admin abriu na mão, ou cancelou a automática, a agenda não reabre.
const { db } = require('../../nucleo/banco');
const { comando } = require('../../nucleo/comandos');
const { normalizarTexto } = require('../../nucleo/texto');
const { paraCentavos, formatarReais } = require('../../nucleo/dinheiro');
const { resolverGrupo } = require('../grupos/remoto');
const pelada = require('./repositorio');

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DIA_MS = 24 * 60 * 60 * 1000;
// Brasília é UTC-3 o ano inteiro (sem horário de verão desde 2019): os campos
// UTC de (instante - 3h) são o relógio de Brasília. Conta simples e sem fuso.
const BRASILIA_MS = 3 * 60 * 60 * 1000;

db.exec(`
  CREATE TABLE IF NOT EXISTS agenda_listas (
    chat_id TEXT PRIMARY KEY,
    dia_abertura INTEGER NOT NULL,   -- 0 = domingo … 6 = sábado
    hora INTEGER NOT NULL,
    minuto INTEGER NOT NULL DEFAULT 0,
    dia_jogo INTEGER NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1,
    valor_ultima INTEGER,            -- na última <dia do jogo> do mês (ex: a sexta de 3h)
    nome_ultima TEXT,
    ultima_data TEXT,                -- a última data de jogo que a agenda abriu
    atualizado_em TEXT NOT NULL
  );
`);

// Datas especiais (18/11/2026: feriado de 20/11 virou sexta de 3h): valor,
// nome e o complemento dos mensalistas pra UMA data — vence a regra da última
// sexta. Some sozinha depois que a lista dessa data abre.
db.exec(`
  CREATE TABLE IF NOT EXISTS agenda_especiais (
    chat_id TEXT NOT NULL,
    data_jogo TEXT NOT NULL,         -- "20/11"
    valor INTEGER NOT NULL,
    nome TEXT,
    complemento INTEGER NOT NULL DEFAULT 0, -- o que cada mensalista completa nessa lista
    PRIMARY KEY (chat_id, data_jogo)
  );
`);

// Folgas (dezembro/2026: sem jogo em 25/12 e 01/01): a agenda não abre lista
// nessa data, e a "última sexta do mês" pula elas — com 25/12 de folga, a de
// 18/12 vira a de 3h sozinha. Some sozinha quando a data passa.
db.exec(`
  CREATE TABLE IF NOT EXISTS agenda_folgas (
    chat_id TEXT NOT NULL,
    data_jogo TEXT NOT NULL,         -- "25/12"
    PRIMARY KEY (chat_id, data_jogo)
  );
`);

// Relógio trocável: os testes fingem que hoje é 01/12/2026
const relogio = { agora: () => Date.now() };

// "25/12" → ordem no calendário a partir de hoje (folga de janeiro vem depois da de dezembro)
const ordemDaData = (dataJogo, agoraMs = relogio.agora()) => {
  const [d, m] = dataJogo.split('/').map(Number);
  const hoje = new Date(agoraMs - BRASILIA_MS);
  const ano = hoje.getUTCFullYear() + (m - 1 < hoje.getUTCMonth() - 1 ? 1 : 0);
  return Date.UTC(ano, m - 1, d);
};
const folgasDo = (chatId) => db.prepare('SELECT data_jogo FROM agenda_folgas WHERE chat_id = ?').all(chatId)
  .map((f) => f.data_jogo).sort((a, b) => ordemDaData(a) - ordemDaData(b));

const especiaisDo = (chatId) => db.prepare('SELECT * FROM agenda_especiais WHERE chat_id = ? ORDER BY data_jogo').all(chatId);
const especialDe = (chatId, dataJogo) => db.prepare('SELECT * FROM agenda_especiais WHERE chat_id = ? AND data_jogo = ?').get(chatId, dataJogo);

// Abertura mais tarde pra UMA data (02/12/2026: mensalistas abrem 13h e a
// lista da 04/12 só às 16h, pra dar tempo de pagar o mês e já entrar). Só
// atrasa — nunca adianta. Some sozinha quando a lista dessa data abre.
db.exec(`
  CREATE TABLE IF NOT EXISTS agenda_aberturas (
    chat_id TEXT NOT NULL,
    data_jogo TEXT NOT NULL,
    hora INTEGER NOT NULL,
    minuto INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chat_id, data_jogo)
  );
`);
const aberturaDe = (chatId, dataJogo) => db.prepare('SELECT * FROM agenda_aberturas WHERE chat_id = ? AND data_jogo = ?').get(chatId, dataJogo);
const aberturasDo = (chatId) => db.prepare('SELECT * FROM agenda_aberturas WHERE chat_id = ?').all(chatId)
  .sort((a, b) => ordemDaData(a.data_jogo) - ordemDaData(b.data_jogo));
const horaTexto = (h, min) => `${h}h${min ? doisDigitos(min) : ''}`;
// A hora de abrir da data: a especial, se for mais tarde que a de sempre
function horaDeAbrir(a, dataJogo) {
  const e = aberturaDe(a.chat_id, dataJogo);
  return e && e.hora * 60 + e.minuto > a.hora * 60 + a.minuto ? { hora: e.hora, minuto: e.minuto } : { hora: a.hora, minuto: a.minuto };
}


function lerDia(texto) {
  const t = normalizarTexto(String(texto || '')).replace(/-feira$/, '').trim();
  const i = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'].findIndex((d) => d.startsWith(t.slice(0, 3)) && t.length >= 3);
  return i;
}

function lerHora(texto) {
  const m = String(texto || '').trim().match(/^(\d{1,2})(?:[h:](\d{2})?)?h?$/i);
  if (!m) return null;
  const hora = Number(m[1]);
  const minuto = Number(m[2] || 0);
  return hora < 24 && minuto < 60 ? { hora, minuto } : null;
}

const doisDigitos = (n) => String(n).padStart(2, '0');

// Em que ponto do ciclo da semana estamos: quando foi a abertura mais
// recente, qual a data do jogo dela, e se o jogo já passou
const dataDe = (d) => `${doisDigitos(d.getUTCDate())}/${doisDigitos(d.getUTCMonth() + 1)}`;

function cicloAtual(agenda, agoraMs, folgas = []) {
  const agoraBr = agoraMs - BRASILIA_MS;
  const br = new Date(agoraBr);
  const meiaNoiteHoje = Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate());
  const minutosAbertura = (agenda.hora * 60 + agenda.minuto) * 60_000;
  let diaAbertura = meiaNoiteHoje - ((br.getUTCDay() - agenda.dia_abertura + 7) % 7) * DIA_MS;
  if (diaAbertura + minutosAbertura > agoraBr) diaAbertura -= 7 * DIA_MS;
  const jogo = new Date(diaAbertura + ((agenda.dia_jogo - agenda.dia_abertura + 7) % 7) * DIA_MS);
  const proximo = proximoJogo(jogo, folgas);
  return {
    dataJogo: dataDe(jogo),
    jogoMs: jogo.getTime(),
    jaPassou: agoraBr >= jogo.getTime() + DIA_MS,
    folga: folgas.includes(dataDe(jogo)),
    // A última sexta do mês: o próximo jogo já é no mês seguinte
    ultimaDoMes: proximo.getUTCMonth() !== jogo.getUTCMonth(),
    proximoJogo: dataDe(proximo),
  };
}

// O jogo da semana seguinte que acontece de verdade: pula as folgas
function proximoJogo(jogo, folgas) {
  let proximo = new Date(jogo.getTime() + 7 * DIA_MS);
  for (let i = 0; i < 8 && folgas.includes(dataDe(proximo)); i++) proximo = new Date(proximo.getTime() + 7 * DIA_MS);
  return proximo;
}

// As próximas semanas do jeito que a agenda vai abrir — pra conferir de olho
// antes de chegar a data: "04/12 R$ 12 · 18/12 Sexta 3h R$ 17 · 25/12 folga"
function programacao(a, valorPadrao, agoraMs = relogio.agora(), semanas = 7) {
  const folgas = folgasDo(a.chat_id);
  const c = cicloAtual(a, agoraMs, folgas);
  const inicio = c.jaPassou || a.ultima_data === c.dataJogo ? c.jogoMs + 7 * DIA_MS : c.jogoMs;
  const linhas = [];
  for (let i = 0; i < semanas; i++) {
    const jogo = new Date(inicio + i * 7 * DIA_MS);
    const data = dataDe(jogo);
    const doDia = especialDe(a.chat_id, data);
    const ultima = proximoJogo(jogo, folgas).getUTCMonth() !== jogo.getUTCMonth() && a.valor_ultima != null;
    let o;
    if (folgas.includes(data)) o = '🏖️ sem jogo';
    else if (doDia) o = `${doDia.nome ? `${doDia.nome} ` : ''}${formatarReais(doDia.valor)}${doDia.complemento ? ` (mensalistas +${formatarReais(doDia.complemento)})` : ''}`;
    else if (ultima) o = `${a.nome_ultima ? `${a.nome_ultima} ` : ''}${formatarReais(a.valor_ultima)} (última do mês)`;
    else o = valorPadrao ? formatarReais(valorPadrao) : 'valor padrão';
    const abre = new Date(jogo.getTime() - ((a.dia_jogo - a.dia_abertura + 7) % 7) * DIA_MS);
    const h = horaDeAbrir(a, data);
    linhas.push(`• *${data}* — ${o}${folgas.includes(data) ? '' : ` · abre ${DIAS[a.dia_abertura]} ${dataDe(abre)} ${horaTexto(h.hora, h.minuto)}`}`);
  }
  return linhas.join('\n');
}

function getAgenda(chatId) {
  return db.prepare('SELECT * FROM agenda_listas WHERE chat_id = ?').get(chatId);
}

function salvarAgenda(chatId, campos) {
  const atual = getAgenda(chatId);
  const nova = { ultima_data: null, valor_ultima: null, nome_ultima: null, minuto: 0, ativo: 1, ...atual, ...campos };
  db.prepare(`
    INSERT INTO agenda_listas (chat_id, dia_abertura, hora, minuto, dia_jogo, ativo, valor_ultima, nome_ultima, ultima_data, atualizado_em)
    VALUES (@chat_id, @dia_abertura, @hora, @minuto, @dia_jogo, @ativo, @valor_ultima, @nome_ultima, @ultima_data, @atualizado_em)
    ON CONFLICT(chat_id) DO UPDATE SET dia_abertura = @dia_abertura, hora = @hora, minuto = @minuto, dia_jogo = @dia_jogo,
      ativo = @ativo, valor_ultima = @valor_ultima, nome_ultima = @nome_ultima, ultima_data = @ultima_data, atualizado_em = @atualizado_em
  `).run({ ...nova, chat_id: chatId, atualizado_em: new Date().toISOString() });
  return getAgenda(chatId);
}

function descrever(a) {
  if (!a) return 'sem agenda';
  const base = `toda *${DIAS[a.dia_abertura]}* às *${a.hora}h${a.minuto ? doisDigitos(a.minuto) : ''}* abre a lista da *${DIAS[a.dia_jogo]}*`;
  const ultima = a.valor_ultima != null ? ` · na última ${DIAS[a.dia_jogo]} do mês: ${formatarReais(a.valor_ultima)}${a.nome_ultima ? ` "${a.nome_ultima}"` : ''}` : '';
  const especiais = especiaisDo(a.chat_id).map((e) => `\n   📌 *${e.data_jogo}*: ${formatarReais(e.valor)}${e.nome ? ` "${e.nome}"` : ''}${e.complemento ? ` · mensalistas completam ${formatarReais(e.complemento)}` : ''}`).join('');
  const folgas = folgasDo(a.chat_id).map((d) => `\n   🏖️ *${d}*: sem jogo, não abre lista`).join('');
  const aberturas = aberturasDo(a.chat_id).map((e) => `\n   ⏰ *${e.data_jogo}*: a lista abre às ${horaTexto(e.hora, e.minuto)} (só nessa semana)`).join('');
  return `${a.ativo ? '🟢' : '⚪ (desligada)'} ${base}${ultima}${especiais}${folgas}${aberturas}`;
}

// Roda a cada minuto. abrir(agenda, { dataJogo, valor, nome }) abre de fato
// (no main.js, é o #abrirlistade); aqui fica só a decisão de quando.
// aoFolgar(agenda, { dataJogo, proximoJogo }) avisa que a semana é de folga.
async function verificar(abrir, agoraMs = relogio.agora(), aoFolgar = null) {
  const abertas = [];
  for (const a of db.prepare('SELECT * FROM agenda_listas WHERE ativo = 1').all()) {
    const c = cicloAtual(a, agoraMs, folgasDo(a.chat_id));
    if (c.jaPassou || a.ultima_data === c.dataJogo) continue;
    const existente = pelada.listasDoGrupo(a.chat_id).find((l) => l.data_jogo === c.dataJogo);
    // A lista da semana passada ainda aberta: fecha quieta (o #lista e o
    // #pago caem sempre na mais recente; ela já não serve pra nada)
    const fecharAnteriores = () => {
      const abertasAntes = db.prepare("SELECT id FROM listas WHERE chat_id = ? AND status = 'aberta'").all(a.chat_id);
      for (const l of abertasAntes) pelada.encerrarLista(l.id);
    };
    if (c.folga && !existente) {
      // Semana sem jogo: não abre nada, e a da semana passada fecha como
      // fecharia — senão o #lista de alguém cai num jogo que já foi
      fecharAnteriores();
      db.prepare('UPDATE agenda_listas SET ultima_data = ? WHERE chat_id = ?').run(c.dataJogo, a.chat_id);
      db.prepare('DELETE FROM agenda_folgas WHERE chat_id = ? AND data_jogo = ?').run(a.chat_id, c.dataJogo);
      if (aoFolgar) await aoFolgar(a, { dataJogo: c.dataJogo, proximoJogo: c.proximoJogo });
      continue;
    }
    if (!existente) {
      // Abertura mais tarde só pra essa data: espera dar a hora
      const h = horaDeAbrir(a, c.dataJogo);
      const diaAbertura = c.jogoMs - ((a.dia_jogo - a.dia_abertura + 7) % 7) * DIA_MS;
      if (agoraMs - BRASILIA_MS < diaAbertura + (h.hora * 60 + h.minuto) * 60_000) continue;
      fecharAnteriores();
      const doDia = especialDe(a.chat_id, c.dataJogo);
      const especial = c.ultimaDoMes && a.valor_ultima != null;
      await abrir(a, doDia
        ? { dataJogo: c.dataJogo, valor: doDia.valor, nome: doDia.nome, complemento: doDia.complemento }
        : { dataJogo: c.dataJogo, valor: especial ? a.valor_ultima : null, nome: especial ? a.nome_ultima : null });
      abertas.push({ chatId: a.chat_id, dataJogo: c.dataJogo });
    }
    // Abriu agora, ou um admin já tinha aberto na mão: não mexe mais nessa data
    db.prepare('UPDATE agenda_listas SET ultima_data = ? WHERE chat_id = ?').run(c.dataJogo, a.chat_id);
    db.prepare('DELETE FROM agenda_especiais WHERE chat_id = ? AND data_jogo = ?').run(a.chat_id, c.dataJogo);
    db.prepare('DELETE FROM agenda_folgas WHERE chat_id = ? AND data_jogo = ?').run(a.chat_id, c.dataJogo);
    db.prepare('DELETE FROM agenda_aberturas WHERE chat_id = ? AND data_jogo = ?').run(a.chat_id, c.dataJogo);
  }
  return abertas;
}

// #agendalistade riachuelo quarta 13h sexta [ultima 17 Sexta 3h] · off · folga 25/12 01/01 · (sem nada: mostra)
const REGEX_AGENDA_DE = /^#agendalistade\s+(\S+)(?:\s+(.+))?$/i;

const agendaDe = comando(REGEX_AGENDA_DE, (msg, m) => {
  const r = resolverGrupo(m[1]);
  if (r.mensagem) return msg.reply(r.mensagem);
  const chatId = r.grupo.chat_id;
  const nomeGrupo = r.grupo.nome || chatId;
  const resto = (m[2] || '').trim();
  const exemplo = `*#agendalistade ${m[1]} quarta 13h sexta* (opcional no fim: *ultima 17 Sexta 3h*)`;

  const vemAi = () => {
    const a = getAgenda(chatId);
    return a?.ativo ? `\n\n🗓 *Próximas semanas:*\n${programacao(a, r.grupo.valor_padrao_centavos)}` : '';
  };
  if (!resto) return msg.reply(`📅 Agenda de *${nomeGrupo}*: ${descrever(getAgenda(chatId))}${vemAi()}\n\nPra mudar: ${exemplo} · pra desligar: *#agendalistade ${m[1]} off* · semana sem jogo: *#agendalistade ${m[1]} folga 25/12*`);

  // Semana sem jogo: "folga 25/12 01/01" · "folga 25/12 off"
  const folga = resto.match(/^folgas?\s+((?:\d{1,2}\/\d{1,2}[\s,e]*)+?)(?:\s+(off|tirar|remover))?$/i);
  if (folga) {
    if (!getAgenda(chatId)) return msg.reply(`*${nomeGrupo}* não tem agenda — sem agenda a lista já é aberta na mão.`);
    const datas = folga[1].match(/\d{1,2}\/\d{1,2}/g).map((d) => d.split('/').map(Number))
      .filter(([dd, mm]) => dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12)
      .map(([dd, mm]) => `${doisDigitos(dd)}/${doisDigitos(mm)}`);
    if (!datas.length) return msg.reply(`Não entendi a data 🤔 Ex.: *#agendalistade ${m[1]} folga 25/12 01/01*`);
    const a = getAgenda(chatId);
    const foraDoDia = datas.filter((d) => {
      const [dd, mm] = d.split('/').map(Number);
      return new Date(Date.UTC(new Date(ordemDaData(d)).getUTCFullYear(), mm - 1, dd)).getUTCDay() !== a.dia_jogo;
    });
    if (foraDoDia.length) return msg.reply(`${foraDoDia.join(', ')} não ${foraDoDia.length > 1 ? 'caem' : 'cai'} numa ${DIAS[a.dia_jogo]} 🤔 A folga é a data do jogo.`);
    const tirar = Boolean(folga[2]);
    for (const d of datas) {
      if (tirar) db.prepare('DELETE FROM agenda_folgas WHERE chat_id = ? AND data_jogo = ?').run(chatId, d);
      else db.prepare('INSERT OR IGNORE INTO agenda_folgas (chat_id, data_jogo) VALUES (?, ?)').run(chatId, d);
    }
    const jaAbertas = tirar ? [] : datas.filter((d) => pelada.listasDoGrupo(chatId).some((l) => l.data_jogo === d && l.status === 'aberta'));
    return msg.reply(`${tirar ? `↩️ ${datas.join(', ')} volta${datas.length > 1 ? 'm' : ''} a ter jogo.` : `🏖️ Sem jogo em ${datas.join(', ')}: a agenda não abre lista ${datas.length > 1 ? 'nessas datas' : 'nessa data'}.`}` +
      `${jaAbertas.length ? `\n⚠️ A lista de ${jaAbertas.join(', ')} já está aberta: cancela com *#cancelarlistade ${m[1]}*.` : ''}` +
      `\n\n📅 ${descrever(getAgenda(chatId))}${vemAi()}`);
  }
  // Data especial: "dia 20/11 17 mensal 5 Sexta 3h" · "dia 20/11 off"
  const dia = resto.match(/^dia\s+(\d{1,2})\/(\d{1,2})\s+(.+)$/i);
  if (dia) {
    const dataJogo = `${doisDigitos(Number(dia[1]))}/${doisDigitos(Number(dia[2]))}`;
    // "dia 04/12 abre 16h": só nessa semana a lista abre mais tarde · "abre off" volta
    const abre = dia[3].trim().match(/^abre\s+(?:[àa]s\s+)?(.+)$/i);
    if (abre) {
      const a = getAgenda(chatId);
      if (!a) return msg.reply(`*${nomeGrupo}* não tem agenda.`);
      if (/^(off|tirar|remover|normal)$/i.test(abre[1].trim())) {
        db.prepare('DELETE FROM agenda_aberturas WHERE chat_id = ? AND data_jogo = ?').run(chatId, dataJogo);
        return msg.reply(`⏰ A lista de *${dataJogo}* volta a abrir no horário de sempre (${horaTexto(a.hora, a.minuto)}).\n\n📅 ${descrever(getAgenda(chatId))}${vemAi()}`);
      }
      const h = lerHora(abre[1]);
      if (!h) return msg.reply(`Não entendi a hora 🤔 Ex.: *#agendalistade ${m[1]} dia ${dataJogo} abre 16h*`);
      if (h.hora * 60 + h.minuto <= a.hora * 60 + a.minuto) {
        return msg.reply(`A agenda já abre às ${horaTexto(a.hora, a.minuto)} — dá pra atrasar uma semana, não adiantar. Pra adiantar, abre na mão com *#abrirlistade*.`);
      }
      if (pelada.listasDoGrupo(chatId).some((l) => l.data_jogo === dataJogo)) return msg.reply(`A lista de *${dataJogo}* já existe — não tem mais o que atrasar.`);
      db.prepare(`INSERT INTO agenda_aberturas (chat_id, data_jogo, hora, minuto) VALUES (?, ?, ?, ?)
        ON CONFLICT(chat_id, data_jogo) DO UPDATE SET hora = excluded.hora, minuto = excluded.minuto`).run(chatId, dataJogo, h.hora, h.minuto);
      return msg.reply(`⏰ Só nessa semana: a lista de *${dataJogo}* abre às *${horaTexto(h.hora, h.minuto)}*. Nas outras continua ${horaTexto(a.hora, a.minuto)}.\n\n📅 ${descrever(getAgenda(chatId))}${vemAi()}`);
    }
    if (/^(off|tirar|remover)$/i.test(dia[3].trim())) {
      const r2 = db.prepare('DELETE FROM agenda_especiais WHERE chat_id = ? AND data_jogo = ?').run(chatId, dataJogo);
      return msg.reply(r2.changes ? `📌 ${dataJogo} volta a abrir como uma ${DIAS[getAgenda(chatId)?.dia_jogo ?? 5]} qualquer.` : `${dataJogo} não tinha nada especial.`);
    }
    const e = dia[3].match(/^(?:r\$\s*)?(\d{1,4}(?:[.,]\d{1,2})?)(?:\s+mensal(?:istas?)?\s*\+?\s*(?:r\$\s*)?(\d{1,4}(?:[.,]\d{1,2})?))?(?:\s+(.+))?$/i);
    if (!e) return msg.reply(`Não entendi 🤔 Ex.: *#agendalistade ${m[1]} dia 20/11 17 mensal 5 Sexta 3h*`);
    if (!getAgenda(chatId)) return msg.reply(`*${nomeGrupo}* não tem agenda — a data especial só vale pra lista que a agenda abre.`);
    const especial = { valor: paraCentavos(e[1]), nome: (e[3] || '').trim() || null, complemento: e[2] ? paraCentavos(e[2]) : 0 };
    db.prepare(`INSERT INTO agenda_especiais (chat_id, data_jogo, valor, nome, complemento) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(chat_id, data_jogo) DO UPDATE SET valor = excluded.valor, nome = excluded.nome, complemento = excluded.complemento`)
      .run(chatId, dataJogo, especial.valor, especial.nome, especial.complemento);
    const jaAberta = pelada.listasDoGrupo(chatId).some((l) => l.data_jogo === dataJogo);
    return msg.reply(`📌 Lista de *${dataJogo}* vai abrir com ${formatarReais(especial.valor)} por pessoa${especial.nome ? `, nome "${especial.nome}"` : ''}${especial.complemento ? `, e cada mensalista completa ${formatarReais(especial.complemento)}` : ''}.${jaAberta ? '\n⚠️ Só que essa lista já está aberta: usa *#valorlistade* e *#complementode*.' : ''}\n\n📅 ${descrever(getAgenda(chatId))}`);
  }

  if (/^(off|desligar|parar)$/i.test(resto)) {
    if (!getAgenda(chatId)) return msg.reply(`*${nomeGrupo}* não tem agenda.`);
    salvarAgenda(chatId, { ativo: 0 });
    return msg.reply(`⚪ Agenda de *${nomeGrupo}* desligada. A lista volta a ser aberta na mão.`);
  }

  const p = resto.match(/^(\S+)\s+(\S+)\s+(\S+)(?:\s+[uú]ltima\s+(?:r\$\s*)?(\d{1,4}(?:[.,]\d{1,2})?)(?:\s+(.+))?)?$/i);
  const diaAbertura = p ? lerDia(p[1]) : -1;
  const hora = p ? lerHora(p[2]) : null;
  const diaJogo = p ? lerDia(p[3]) : -1;
  if (diaAbertura < 0 || !hora || diaJogo < 0) return msg.reply(`Não entendi 🤔 Ex.: ${exemplo}`);

  const a = salvarAgenda(chatId, {
    dia_abertura: diaAbertura, hora: hora.hora, minuto: hora.minuto, dia_jogo: diaJogo, ativo: 1,
    valor_ultima: p[4] ? paraCentavos(p[4]) : null, nome_ultima: p[4] ? (p[5] || '').trim() || null : null,
  });
  const c = cicloAtual(a, relogio.agora(), folgasDo(chatId));
  const proxima = !c.jaPassou && !c.folga && a.ultima_data !== c.dataJogo && !pelada.listasDoGrupo(chatId).some((l) => l.data_jogo === c.dataJogo)
    ? `\n⚠️ A abertura desta semana já passou e a lista de *${c.dataJogo}* não existe: eu abro ela no próximo minuto.`
    : '';
  return msg.reply(`📅 Agenda de *${nomeGrupo}* ligada: ${descrever(a)}.${proxima}`);
});

module.exports = { comandos: [agendaDe], verificar, cicloAtual, lerDia, lerHora, getAgenda, salvarAgenda, descrever, especialDe, folgasDo, programacao, relogio };
