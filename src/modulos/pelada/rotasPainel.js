// Rotas do painel sobre a lista semanal
const pelada = require('./repositorio');

function rotasPainel(api, deps = {}) {
  // A agenda (com as próximas semanas) no grupo de ADMINS — nunca no da pelada
  api.post('/agenda/enviar', async (req, res) => {
    const { grupo } = req.body || {};
    if (!deps.enviarPara) return res.status(503).json({ erro: 'Envio indisponível (bot desconectado?).' });
    if (!grupo) return res.status(400).json({ erro: 'grupo é obrigatório' });
    const destino = require('../grupos/repositorio').listarGruposAdmin()[0];
    if (!destino) return res.status(400).json({ erro: 'Nenhum grupo de admins cadastrado.' });
    const { processarComandoAdmin } = require('../../roteador'); // tarde: o roteador carrega este módulo
    const paraAdmins = (texto) => deps.enviarPara(destino, texto);
    try {
      await processarComandoAdmin({
        body: `#agendalistade ${grupo}`, origem: 'grupoadmin', chatId: destino, autor: 'painel',
        reply: paraAdmins, enviarPara: (_chat, texto) => paraAdmins(texto),
      });
      res.json({ ok: true, destino });
    } catch (err) {
      res.status(502).json({ erro: `Falha ao enviar: ${err.message}` });
    }
  });

  // Encerrar/reabrir a lista sem mandar nada no grupo
  api.post('/lista/status', (req, res) => {
    const { grupo, aberta } = req.body || {};
    if (!grupo) return res.status(400).json({ erro: 'grupo é obrigatório' });
    const lista = pelada.getListaMaisRecente(grupo);
    if (!lista) return res.status(400).json({ erro: 'grupo sem lista' });
    if (aberta) pelada.reabrirLista(lista.id); else pelada.encerrarLista(lista.id);
    res.json({ data_jogo: lista.data_jogo, status: aberta ? 'aberta' : 'encerrada' });
  });
}

module.exports = { rotasPainel };
