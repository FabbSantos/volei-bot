// Rotas do painel sobre mensalistas
const mensalistas = require('./repositorio');

function rotasPainel(api, deps = {}) {
  // Publica o quadro de mensalistas NO GRUPO (é o #mensalistasde <grupo>
  // enviar); a confirmação vai pros admins
  api.post('/mensalistas/enviar', async (req, res) => {
    const { grupo } = req.body || {};
    if (!deps.enviarPara) return res.status(503).json({ erro: 'Envio indisponível (bot desconectado?).' });
    if (!grupo) return res.status(400).json({ erro: 'grupo é obrigatório' });
    const destino = require('../grupos/repositorio').listarGruposAdmin()[0];
    if (!destino) return res.status(400).json({ erro: 'Nenhum grupo de admins cadastrado.' });
    const { processarComandoAdmin } = require('../../roteador'); // tarde: o roteador carrega este módulo
    try {
      await processarComandoAdmin({
        body: `#mensalistasde ${grupo} enviar`, origem: 'grupoadmin', chatId: destino, autor: 'painel',
        reply: (texto) => deps.enviarPara(destino, texto),
        enviarPara: (chatId, texto, opcoes) => deps.enviarPara(chatId, texto, opcoes),
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ erro: `Falha ao enviar: ${err.message}` });
    }
  });

  // Abre/fecha as inscrições de mensalista SEM anunciar no grupo — o painel é
  // a superfície silenciosa (o comando do bot avisa a galera de propósito)
  api.post('/prelista', (req, res) => {
    const { grupo, aberta } = req.body || {};
    if (!grupo) return res.status(400).json({ erro: 'grupo é obrigatório' });
    const ok = mensalistas.abrirPreLista(grupo, Boolean(aberta));
    if (!ok) return res.status(400).json({ erro: 'grupo não encontrado' });
    res.json({ aberta: Boolean(aberta) });
  });
}

module.exports = { rotasPainel };
