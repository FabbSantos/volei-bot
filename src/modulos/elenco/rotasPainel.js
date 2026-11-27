// Rotas do painel sobre o elenco: jogadores, votação por fundamento, nota do
// dia, evolução e o montador de times.
const mensalistas = require('../mensalistas/repositorio');
const pelada = require('../pelada/repositorio');
const elenco = require('./repositorio');
const times = require('./times');
const perfis = require('./perfis');
const { VOTANTES } = require('./seed');

// Quem avalia além dos 4 da planilha (o seed fica como está: a ordem dele é
// a das colunas da planilha antiga)
const VOTANTES_DO_PAINEL = [...VOTANTES, 'Kamila'];

function rotasPainel(api, deps = {}) {
  api.get('/elenco', (req, res) => {
    const grupo = req.query.grupo;
    const semana = elenco.elencoDaSemana(grupo);
    // Votantes: os da planilha + quem já votou por aqui (sem repetir)
    const votantes = [...new Set([...VOTANTES_DO_PAINEL, ...elenco.listarVotantes(grupo)])]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    res.json({
      fundamentos: elenco.FUNDAMENTOS,
      categorias: elenco.CATEGORIAS,
      alturas: elenco.ALTURAS,
      votantes,
      jogadores: elenco.listarJogadores(grupo),
      // A mesma lista que o #timesde usa — o painel espelha o bot
      listaAtual: semana.lista
        ? { id: semana.lista.id, data_jogo: semana.lista.data_jogo, nome: semana.lista.nome, status: semana.lista.status }
        : null,
      preListaAberta: mensalistas.resumoMensalistas(grupo).preListaAberta,
      idsNaSemana: semana.naLista.map((j) => j.id),
      novosNaSemana: semana.novos,
      naEspera: semana.naEspera,
      // O que a aba Times pré-seleciona (a semana já é só principal)
      nomesPrincipal: semana.naLista.map((j) => j.nome),
      // Aba Perfis (a planilha do Diego): opções e o perfil de cada um
      roles: perfis.ROLES,
      saques: perfis.SAQUES,
      perfis: Object.fromEntries(perfis.perfisDoGrupo(grupo)),
    });
  });

  // Uma célula da aba Perfis por vez: role1, role2, saque ou menina
  api.post('/perfil', (req, res) => {
    const { jogador_id, ...campos } = req.body || {};
    if (!jogador_id) return res.status(400).json({ erro: 'jogador_id é obrigatório' });
    const r = perfis.salvarPerfil(parseInt(jogador_id, 10), campos);
    if (r.erro) return res.status(400).json({ erro: 'Valor inválido pro perfil.' });
    res.json(r);
  });

  api.post('/jogador', (req, res) => {
    const { grupo, nome, numero } = req.body || {};
    if (!grupo || !nome?.trim()) {
      return res.status(400).json({ erro: 'grupo e nome são obrigatórios' });
    }
    res.json(elenco.upsertJogador(grupo, nome, numero?.trim() || null));
  });

  api.post('/jogador/renomear', (req, res) => {
    const { jogador_id, nome } = req.body || {};
    if (!jogador_id || !nome) return res.status(400).json({ erro: 'jogador_id e nome são obrigatórios' });
    const resultado = elenco.renomearJogador(jogador_id, nome);
    if (resultado.erro === 'nome_ocupado') return res.status(400).json({ erro: 'Já existe alguém com esse nome no elenco.' });
    if (resultado.erro) return res.status(400).json(resultado);
    res.json(resultado);
  });

  api.delete('/jogador/:id', (req, res) => {
    res.json({ ok: elenco.removerJogador(parseInt(req.params.id, 10)) });
  });

  // "Esse nome da lista é o fulano do elenco" — vale retroativo (presença,
  // notas) e daqui pra frente
  api.post('/apelido', (req, res) => {
    const { jogador_id, apelido } = req.body || {};
    if (!jogador_id || !apelido?.trim()) {
      return res.status(400).json({ erro: 'jogador_id e apelido são obrigatórios' });
    }
    const resultado = elenco.adicionarApelido(jogador_id, apelido);
    if (resultado.erro) return res.status(400).json(resultado);
    res.json({ ok: true });
  });

  api.delete('/apelido', (req, res) => {
    const { jogador_id, apelido } = req.query;
    elenco.removerApelido(parseInt(jogador_id, 10), apelido);
    res.json({ ok: true });
  });

  api.post('/altura', (req, res) => {
    const { jogador_id, altura } = req.body || {};
    if (!jogador_id) return res.status(400).json({ erro: 'jogador_id é obrigatório' });
    res.json(elenco.definirAltura(jogador_id, altura || null));
  });

  // Categoria de impacto (1 puts · 2 de boa · 3 joga bem · 4 desequilibra);
  // categoria null apaga o voto
  api.post('/impacto', (req, res) => {
    const { jogador_id, votante, categoria } = req.body || {};
    if (!jogador_id || !votante?.trim()) {
      return res.status(400).json({ erro: 'jogador_id e votante são obrigatórios' });
    }
    const r = elenco.votarImpacto(jogador_id, votante, categoria == null ? null : parseInt(categoria, 10));
    if (r.erro) return res.status(400).json(r);
    const jogador = elenco.listarJogadores(req.body.grupo || '').find((j) => j.id === jogador_id)
      || { nome: '', apelidos: [] };
    res.json({ ok: true, emSiMesmo: elenco.votaEmSiMesmo(votante, jogador, jogador.apelidos || []) });
  });

  api.post('/voto', (req, res) => {
    const { jogador_id, votante, fundamento, nota } = req.body || {};
    if (!jogador_id || !votante?.trim()) {
      return res.status(400).json({ erro: 'jogador_id e votante são obrigatórios' });
    }
    const resultado = elenco.votarHabilidade(jogador_id, votante, fundamento, parseFloat(nota));
    if (resultado.erro) return res.status(400).json(resultado);
    res.json({ ok: true });
  });

  api.get('/listas', (req, res) => {
    res.json(elenco.listasRecentesComEntradas(req.query.grupo));
  });

  api.post('/notadia', (req, res) => {
    const { jogador_id, lista_id, nota, observacao } = req.body || {};
    if (!jogador_id || !lista_id) {
      return res.status(400).json({ erro: 'jogador_id e lista_id são obrigatórios' });
    }
    const resultado = elenco.darNotaDoDia(jogador_id, lista_id, parseFloat(nota), observacao?.trim() || null);
    if (resultado.erro) return res.status(400).json(resultado);
    res.json({ ok: true });
  });

  api.get('/evolucao', (req, res) => {
    res.json(elenco.evolucaoJogadores(req.query.grupo));
  });

  // Monta E salva na lista atual — a montagem tem que sobreviver a F5
  api.post('/times', (req, res) => {
    const { grupo, quantidade, nomes, metodo } = req.body || {};
    if (!grupo || !Array.isArray(nomes) || nomes.length === 0) {
      return res.status(400).json({ erro: 'grupo e nomes são obrigatórios' });
    }
    const n = Math.min(6, Math.max(2, parseInt(quantidade, 10) || 3));
    const participantes = nomes.map((nome) => ({ nome, numero: null }));
    const montados = times.montarPorMetodo(metodo, grupo, n, participantes);
    const lista = pelada.getListaMaisRecente(grupo);
    if (lista) times.salvarTimes(lista.id, montados, metodo);
    res.json(montados);
  });

  // Os dois montadores com a mesma gente, lado a lado — não salva nada
  api.post('/times/comparar', (req, res) => {
    const { grupo, quantidade, nomes } = req.body || {};
    if (!grupo || !Array.isArray(nomes) || nomes.length === 0) {
      return res.status(400).json({ erro: 'grupo e nomes são obrigatórios' });
    }
    const n = Math.min(6, Math.max(2, parseInt(quantidade, 10) || 3));
    const participantes = nomes.map((nome) => ({ nome, numero: null }));
    res.json(Object.fromEntries(times.METODOS_COMPARAVEIS.map((m) => [m, times.montarPorMetodo(m, grupo, n, participantes)])));
  });

  api.get('/times/salvos', (req, res) => {
    const lista = pelada.getListaMaisRecente(req.query.grupo);
    if (!lista) return res.json({ lista: null, times: [], atualizadoEm: null });
    const salvos = times.getTimesSalvos(lista.id);
    res.json({
      lista: { id: lista.id, data_jogo: lista.data_jogo, nome: lista.nome },
      times: salvos?.times || [],
      metodo: salvos?.metodo || null,
      atualizadoEm: salvos?.atualizadoEm || null,
    });
  });

  // Salva a edição manual (troca de time, substituição de última hora)
  api.post('/times/salvar', (req, res) => {
    const { grupo, times: editados, metodo } = req.body || {};
    if (!grupo || !Array.isArray(editados)) {
      return res.status(400).json({ erro: 'grupo e times são obrigatórios' });
    }
    const lista = pelada.getListaMaisRecente(grupo);
    if (!lista) return res.status(400).json({ erro: 'grupo sem lista' });
    res.json(times.salvarTimes(lista.id, editados, metodo));
  });

  api.delete('/times/salvos', (req, res) => {
    const lista = pelada.getListaMaisRecente(req.query.grupo);
    if (lista) times.apagarTimesSalvos(lista.id);
    res.json({ ok: true });
  });

  // O "#timesde <grupo> simular" disparado de fora (painel/scripts): responde
  // SÓ no grupo dos admins, nunca no grupo da pelada. Nada é salvo
  api.post('/times/simular', async (req, res) => {
    const { grupo, quantidade, metodo } = req.body || {};
    if (!deps.enviarPara || !deps.enviarImagemHtmlPara) {
      return res.status(503).json({ erro: 'Envio indisponível (bot desconectado?).' });
    }
    if (!grupo) return res.status(400).json({ erro: 'grupo é obrigatório' });
    const destino = require('../grupos/repositorio').listarGruposAdmin()[0];
    if (!destino) return res.status(400).json({ erro: 'Nenhum grupo de admins cadastrado.' });
    const n = Math.min(6, Math.max(2, parseInt(quantidade, 10) || 3));
    const mt = times.METODOS.includes(metodo) ? metodo : 'perfil';
    const { processarComandoAdmin } = require('../../roteador'); // tarde: o roteador carrega este módulo
    const paraAdmins = (texto) => deps.enviarPara(destino, texto);
    try {
      await processarComandoAdmin({
        body: `#timesde ${grupo} ${n} ${mt} simular`,
        origem: 'grupoadmin',
        chatId: destino,
        autor: 'painel',
        reply: paraAdmins,
        enviarImagemHtml: (html, legenda) => deps.enviarImagemHtmlPara(destino, html, legenda),
        // simular não usa estes, mas nada daqui pode cair no grupo da pelada
        enviarPara: (_chat, texto) => paraAdmins(texto),
        enviarImagemHtmlPara: (_chat, html, legenda) => deps.enviarImagemHtmlPara(destino, html, legenda),
      });
      res.json({ ok: true, destino });
    } catch (err) {
      res.status(502).json({ erro: `Falha ao simular: ${err.message}` });
    }
  });

  // Publica no grupo EXATAMENTE os times montados/ajustados na página —
  // mesmo texto do #timesde enviar: tecnologia da NASA, zero pistas do método
  api.post('/times/anunciar', async (req, res) => {
    // simulacao: true → sai com cara de 🧪 teste ("os que valem já foram enviados")
    const { grupo, dataJogo, times: montados, metodo, simulacao } = req.body || {};
    if (!deps.enviarPara) {
      return res.status(503).json({ erro: 'Envio pro grupo indisponível (bot desconectado?).' });
    }
    if (!grupo || !Array.isArray(montados) || montados.length === 0) {
      return res.status(400).json({ erro: 'grupo e times são obrigatórios' });
    }
    // Revezamento: "Tamara 🔄 Vinicius Pavani" também no anúncio do painel
    const lista = pelada.getListaMaisRecente(grupo);
    const comReveza = lista ? pelada.nomeComReveza(lista.id) : (n) => n;
    try {
      const como = await times.anunciarNoGrupo({
        enviarImagemHtml: deps.enviarImagemHtmlPara && ((html, legenda) => deps.enviarImagemHtmlPara(grupo, html, legenda)),
        enviarTexto: (texto) => deps.enviarPara(grupo, texto),
      }, dataJogo, montados.map((t) => (t.jogadores || []).map(comReveza)), times.METODOS.includes(metodo) ? metodo : 'notas', { simulacao: simulacao === true });
      res.json({ ok: true, como });
    } catch (err) {
      res.status(502).json({ erro: `Falha ao mandar no grupo: ${err.message}` });
    }
  });
}

module.exports = { rotasPainel };
