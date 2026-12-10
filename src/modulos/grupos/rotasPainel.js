// Rotas do painel sobre grupos
const grupos = require('./repositorio');

function rotasPainel(api, deps = {}) {
  // Qualquer comando de admin, como se tivesse sido digitado no grupo dos
  // admins: a resposta vai pra lá; anúncio, cobrança e figurinha vão pro grupo
  // que o próprio comando escolher — exatamente como no WhatsApp
  api.post('/comando', async (req, res) => {
    const texto = String(req.body?.texto || '').trim();
    if (!deps.enviarPara) return res.status(503).json({ erro: 'Envio indisponível (bot desconectado?).' });
    if (!texto.startsWith('#')) return res.status(400).json({ erro: 'texto tem que ser um comando (#...)' });
    const destino = grupos.listarGruposAdmin()[0];
    if (!destino) return res.status(400).json({ erro: 'Nenhum grupo de admins cadastrado.' });
    const { processarComandoAdmin } = require('../../roteador'); // tarde: o roteador carrega este módulo
    const respostas = [];
    try {
      const tratado = await processarComandoAdmin({
        body: texto, origem: 'grupoadmin', chatId: destino, autor: 'painel',
        reply: (t) => { respostas.push(t); return deps.enviarPara(destino, t); },
        enviarPara: deps.enviarPara,
        enviarImagemHtml: deps.enviarImagemHtmlPara && ((html, legenda) => deps.enviarImagemHtmlPara(destino, html, legenda)),
        enviarImagemHtmlPara: deps.enviarImagemHtmlPara,
        enviarFigurinhaPara: deps.enviarFigurinhaPara,
        getMembrosDoGrupo: deps.getMembrosDoGrupo,
      });
      res.json({ ok: true, tratado: tratado !== false, respostas });
    } catch (err) {
      res.status(502).json({ erro: `Falha no comando: ${err.message}`, respostas });
    }
  });

  api.get('/grupos', (req, res) => {
    // Sem votantes_ignorados: quem conta nas médias é decisão do dono do
    // bot, só no privado — o painel é aberto pra todos os admins
    res.json(grupos.listarGrupos()
      .filter((g) => g.ativo && !g.eh_admin)
      .map(({ votantes_ignorados, ...g }) => g));
  });
}

module.exports = { rotasPainel };
