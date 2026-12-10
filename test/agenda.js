// Agenda de abertura da lista: quando abre, qual data, a última sexta do mês,
// e que nunca abre duas vezes. Datas de verdade: quarta 21/10/2026 às 13h
// abre a sexta 23/10; a última sexta de outubro é 30/10.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'volei-agenda-'));
process.env.DB_PATH = path.join(pasta, 'teste.db');

const grupos = require('../src/modulos/grupos/repositorio');
const pelada = require('../src/modulos/pelada/repositorio');
const agenda = require('../src/modulos/pelada/agenda');
const mensalistas = require('../src/modulos/mensalistas/repositorio');
const { processarComandoAdmin } = require('../src/roteador');
const { fecharBanco } = require('../src/nucleo/banco');

let falhas = 0;
function caso(nome, fn) {
  try {
    fn();
    console.log(`  ok  ${nome}`);
  } catch (err) {
    falhas++;
    console.log(`  FALHOU  ${nome}\n          ${err.message}`);
  }
}

// "21/10 13:00" no horário de Brasília → instante
const br = (dia, mes, hora, minuto = 0, ano = 2026) => Date.UTC(ano, mes - 1, dia, hora + 3, minuto);
const QUARTA_13H_SEXTA = { dia_abertura: 3, hora: 13, minuto: 0, dia_jogo: 5 };

console.log('\nagenda da lista');

caso('quarta 21/10 12:59: ainda é o ciclo da sexta 16/10, que já passou', () => {
  const c = agenda.cicloAtual(QUARTA_13H_SEXTA, br(21, 10, 12, 59));
  assert.strictEqual(c.dataJogo, '16/10');
  assert.strictEqual(c.jaPassou, true);
});
caso('quarta 21/10 13:00: abre a sexta 23/10', () => {
  const c = agenda.cicloAtual(QUARTA_13H_SEXTA, br(21, 10, 13, 0));
  assert.strictEqual(c.dataJogo, '23/10');
  assert.strictEqual(c.jaPassou, false);
  assert.strictEqual(c.ultimaDoMes, false);
});
caso('sexta 23/10 22h (jogo rolando): ainda é o ciclo dela', () =>
  assert.strictEqual(agenda.cicloAtual(QUARTA_13H_SEXTA, br(23, 10, 22)).jaPassou, false));
caso('sábado 24/10: o jogo de 23/10 já passou', () =>
  assert.strictEqual(agenda.cicloAtual(QUARTA_13H_SEXTA, br(24, 10, 9)).jaPassou, true));
caso('quarta 28/10 13h: sexta 30/10 é a última do mês', () => {
  const c = agenda.cicloAtual(QUARTA_13H_SEXTA, br(28, 10, 13));
  assert.strictEqual(c.dataJogo, '30/10');
  assert.strictEqual(c.ultimaDoMes, true);
});
caso('virada de mês: quarta 30/12 abre a sexta 01/01', () =>
  assert.strictEqual(agenda.cicloAtual(QUARTA_13H_SEXTA, br(30, 12, 14)).dataJogo, '01/01'));
caso('folga em 25/12 e 01/01: a sexta 18/12 vira a última do mês', () => {
  const sem = agenda.cicloAtual(QUARTA_13H_SEXTA, br(16, 12, 13));
  assert.strictEqual(sem.dataJogo, '18/12');
  assert.strictEqual(sem.ultimaDoMes, false);
  const com = agenda.cicloAtual(QUARTA_13H_SEXTA, br(16, 12, 13), ['25/12', '01/01']);
  assert.strictEqual(com.ultimaDoMes, true);
  assert.strictEqual(com.proximoJogo, '08/01');
  assert.strictEqual(com.folga, false);
});
caso('quarta 23/12: o ciclo é a 25/12, de folga', () => {
  const c = agenda.cicloAtual(QUARTA_13H_SEXTA, br(23, 12, 13), ['25/12', '01/01']);
  assert.strictEqual(c.dataJogo, '25/12');
  assert.strictEqual(c.folga, true);
});
caso('folga no meio do mês não mexe na última', () =>
  assert.strictEqual(agenda.cicloAtual(QUARTA_13H_SEXTA, br(2, 12, 13), ['11/12']).ultimaDoMes, false));
caso('dias e horas por extenso', () => {
  assert.strictEqual(agenda.lerDia('quarta'), 3);
  assert.strictEqual(agenda.lerDia('Quarta-feira'), 3);
  assert.strictEqual(agenda.lerDia('sábado'), 6);
  assert.strictEqual(agenda.lerDia('sex'), 5);
  assert.strictEqual(agenda.lerDia('xyz'), -1);
  assert.deepStrictEqual(agenda.lerHora('13h'), { hora: 13, minuto: 0 });
  assert.deepStrictEqual(agenda.lerHora('13:30'), { hora: 13, minuto: 30 });
  assert.deepStrictEqual(agenda.lerHora('13h30'), { hora: 13, minuto: 30 });
  assert.strictEqual(agenda.lerHora('25h'), null);
});

async function fluxo() {
  const G = 'pelada@g.us';
  grupos.registrarGrupoSeNovo(G, 'Vôlei no Riachuelo');
  grupos.ativarGrupo(G);
  grupos.setarValorPadraoGrupo(G, 1200);
  const velha = pelada.criarLista(G, '16/10').lista;

  const respostas = [];
  const enviados = [];
  const portaAdmin = (texto) => ({
    body: texto, origem: 'grupoadmin', chatId: 'adm@g.us',
    reply: async (t) => respostas.push(t),
    enviarPara: async (chatId, t) => enviados.push({ chatId, t }),
    enviarFigurinhaPara: async () => {},
  });
  const admin = (texto) => processarComandoAdmin(portaAdmin(texto));
  // O que o main.js faz: o próprio #abrirlistade
  const abertas = [];
  const abrir = async (a, { dataJogo, valor, nome, complemento }) => {
    abertas.push({ dataJogo, valor, nome, ...(complemento !== undefined ? { complemento } : {}) });
    const reais = (c) => (c / 100).toString().replace('.', ',');
    const doMensal = complemento ? ` mensal+${reais(complemento)}` : '';
    const especial = valor != null ? ` ${reais(valor)}${doMensal}${nome ? ` ${nome}` : ''}` : '';
    await processarComandoAdmin(portaAdmin(`#abrirlistade ${a.chat_id} ${dataJogo}${especial}`));
  };

  await admin('#agendalistade riachuelo quarta 13h sexta ultima 17 Sexta 3h');
  caso('#agendalistade liga e descreve', () =>
    assert.match(respostas.at(-1), /ligada: 🟢 toda \*quarta\* às \*13h\* abre a lista da \*sexta\* · na última sexta do mês: R\$ 17,00 "Sexta 3h"/));

  await agenda.verificar(abrir, br(21, 10, 12, 59));
  caso('12:59: não abre nada', () => assert.strictEqual(abertas.length, 0));

  await agenda.verificar(abrir, br(21, 10, 13, 0));
  caso('13:00: abre a lista de 23/10 com o valor de sempre', () => {
    assert.deepStrictEqual(abertas, [{ dataJogo: '23/10', valor: null, nome: null }]);
    const nova = pelada.getListaMaisRecente(G);
    assert.strictEqual(nova.data_jogo, '23/10');
    assert.strictEqual(nova.valor_centavos, 1200);
  });
  caso('e anuncia no grupo, igual ao #abrirlistade', () =>
    assert.ok(enviados.some((m) => m.chatId === G && /Lista aberta pro dia \*23\/10\*/.test(m.t))));
  caso('e fecha a da semana passada que ficou aberta', () => assert.strictEqual(pelada.getLista(velha.id).status, 'encerrada'));

  await agenda.verificar(abrir, br(21, 10, 13, 1));
  await agenda.verificar(abrir, br(22, 10, 9));
  caso('os minutos seguintes não abrem de novo', () => assert.strictEqual(abertas.length, 1));

  await admin(`#cancelarlistade riachuelo`);
  await agenda.verificar(abrir, br(21, 10, 15));
  caso('cancelada por um admin: a agenda não reabre', () => {
    assert.strictEqual(abertas.length, 1);
    assert.ok(!pelada.listasDoGrupo(G).some((l) => l.data_jogo === '23/10'));
  });

  // Semana seguinte: o bot estava fora às 13h e volta às 18h
  await agenda.verificar(abrir, br(28, 10, 18));
  caso('bot fora às 13h da última quarta do mês: abre quando volta, com R$ 17 "Sexta 3h"', () => {
    assert.deepStrictEqual(abertas.at(-1), { dataJogo: '30/10', valor: 1700, nome: 'Sexta 3h' });
    const l = pelada.getListaMaisRecente(G);
    assert.strictEqual(l.valor_centavos, 1700);
    assert.strictEqual(l.nome, 'Sexta 3h');
  });

  // Admin abriu na mão antes: a agenda não duplica
  pelada.criarLista(G, '06/11');
  await agenda.verificar(abrir, br(4, 11, 13));
  caso('lista já aberta na mão: a agenda só anota, não abre outra', () => assert.notStrictEqual(abertas.at(-1).dataJogo, '06/11'));

  await admin('#agendalistade riachuelo off');
  await agenda.verificar(abrir, br(11, 11, 13));
  caso('desligada: não abre mais', () => assert.notStrictEqual(abertas.at(-1).dataJogo, '13/11'));
  await admin('#agendalistade riachuelo');
  caso('#agendalistade sem nada mostra a agenda (desligada)', () => assert.match(respostas.at(-1), /desligada/));
  await admin('#agendalistade riachuelo toda hora');
  caso('formato errado: explica', () => assert.match(respostas.at(-1), /Não entendi/));

  // Feriado de 20/11/2026: sexta de 3h fora da última do mês, e a mensalidade
  // não cobre — cada mensalista completa R$ 5
  console.log('\ndata especial e complemento do mensal');
  const M1 = '5521911111111@c.us';
  const M2 = '5521922222222@c.us';
  mensalistas.adicionarMensalista(G, 'Marcel', M1);
  mensalistas.adicionarMensalista(G, 'Bianca', M2);
  mensalistas.marcarMesPagoPorPosicao(G, 1, true, 4100);
  mensalistas.marcarMesPagoPorPosicao(G, 2, true, 4100);
  await admin('#agendalistade riachuelo quarta 13h sexta ultima 17 Sexta 3h');
  await admin('#agendalistade riachuelo dia 20/11 17 mensal 5 Sexta 3h');
  caso('#agendalistade ... dia 20/11: confirma e mostra na agenda', () => {
    assert.match(respostas.at(-1), /\*20\/11\* vai abrir com R\$ 17,00 por pessoa, nome "Sexta 3h", e cada mensalista completa R\$ 5,00/);
    assert.match(respostas.at(-1), /📌 \*20\/11\*: R\$ 17,00 "Sexta 3h" · mensalistas completam R\$ 5,00/);
  });
  enviados.length = 0;
  await agenda.verificar(abrir, br(18, 11, 13));
  const feriado = pelada.getListaMaisRecente(G);
  caso('quarta 18/11 13h: abre a 20/11 como Sexta 3h, R$ 17, complemento R$ 5', () => {
    assert.deepStrictEqual(abertas.at(-1), { dataJogo: '20/11', valor: 1700, nome: 'Sexta 3h', complemento: 500 });
    assert.strictEqual(feriado.data_jogo, '20/11');
    assert.strictEqual(feriado.valor_centavos, 1700);
    assert.strictEqual(feriado.nome, 'Sexta 3h');
    assert.strictEqual(feriado.complemento_mensal_centavos, 500);
  });
  caso('o anúncio avisa do complemento', () =>
    assert.ok(enviados.some((m) => m.chatId === G && /Sexta 3h\* aberta pro dia \*20\/11\* — R\$ 17,00/.test(m.t) && /Mensalistas completam \*R\$ 5,00\*/.test(m.t)), enviados.map((m) => m.t).join('\n---\n')));
  caso('a data especial some depois de usada', () => assert.strictEqual(agenda.especialDe(G, '20/11'), undefined));
  caso('mês pago não basta: os dois aparecem devendo "(+R$ 5,00)"', () =>
    assert.deepStrictEqual(pelada.resumoPagamentos(feriado.id).pendentes.sort(), ['Bianca (+R$ 5,00)', 'Marcel (+R$ 5,00)']));
  pelada.marcarPagoPorNumero(feriado.id, M1, true);
  caso('➕ do Marcel: em dia, e entra no caixa como R$ 5', () => {
    const r = pelada.resumoPagamentos(feriado.id);
    assert.deepStrictEqual(r.pendentes, ['Bianca (+R$ 5,00)']);
    assert.strictEqual(r.arrecadadoCentavos, 500);
    assert.match(pelada.montarListaFormatada(feriado.id, '20/11'), /Marcel — Mensal ✅ ➕/);
  });
  await admin('#complementode riachuelo 0');
  caso('#complementode 0 tira: mês pago volta a bastar', () =>
    assert.deepStrictEqual(pelada.resumoPagamentos(feriado.id).pendentes, []));
  await admin('#complementode riachuelo 5');
  caso('#complementode 5 põe de volta', () => {
    assert.match(respostas.at(-1), /cada mensalista completa R\$ 5,00/);
    assert.strictEqual(pelada.getLista(feriado.id).complemento_mensal_centavos, 500);
  });
  await agenda.verificar(abrir, br(25, 11, 13));
  caso('27/11 (última do mês) abre Sexta 3h normal, sem complemento', () => {
    assert.deepStrictEqual(abertas.at(-1), { dataJogo: '27/11', valor: 1700, nome: 'Sexta 3h' });
    assert.strictEqual(pelada.getListaMaisRecente(G).complemento_mensal_centavos, 0);
  });

  // Dezembro/2026: só 3 sextas (04, 11, 18); sem jogo em 25/12 e 01/01; volta 08/01
  console.log('\nfolgas de fim de ano');
  agenda.relogio.agora = () => br(1, 12, 10);
  await admin('#agendalistade riachuelo folga 25/12 01/01');
  caso('#agendalistade ... folga 25/12 01/01: confirma e mostra as próximas semanas', () => {
    const t = respostas.at(-1);
    assert.match(t, /🏖️ Sem jogo em 25\/12, 01\/01: a agenda não abre lista nessas datas/);
    assert.match(t, /🏖️ \*25\/12\*: sem jogo/);
    assert.match(t, /• \*04\/12\* — R\$ 12,00 · abre quarta 02\/12/);
    assert.match(t, /• \*11\/12\* — R\$ 12,00/);
    assert.match(t, /• \*18\/12\* — Sexta 3h R\$ 17,00 \(última do mês\) · abre quarta 16\/12/);
    assert.match(t, /• \*25\/12\* — 🏖️ sem jogo\n• \*01\/01\* — 🏖️ sem jogo\n• \*08\/01\* — R\$ 12,00 · abre quarta 06\/01/);
  });
  await admin('#agendalistade riachuelo folga 24/12');
  caso('folga fora de sexta: explica', () => assert.match(respostas.at(-1), /24\/12 não cai numa sexta/));
  await admin('#agendalistade riachuelo');
  caso('#agendalistade sem nada também mostra as folgas e as próximas semanas', () => {
    assert.match(respostas.at(-1), /🏖️ \*01\/01\*: sem jogo/);
    assert.match(respostas.at(-1), /Próximas semanas/);
  });

  const folgas = [];
  const aoFolgar = async (a, info) => folgas.push(info);
  // 02/12: mensalistas abrem 13h, a lista da semana só às 16h
  await admin('#agendalistade riachuelo dia 04/12 abre 16h');
  caso('#agendalistade ... dia 04/12 abre 16h: só nessa semana', () => {
    const t = respostas.at(-1);
    assert.match(t, /Só nessa semana: a lista de \*04\/12\* abre às \*16h\*\. Nas outras continua 13h/);
    assert.match(t, /⏰ \*04\/12\*: a lista abre às 16h/);
    assert.match(t, /• \*04\/12\* — R\$ 12,00 · abre quarta 02\/12 16h/);
    assert.match(t, /• \*11\/12\* — R\$ 12,00 · abre quarta 09\/12 13h/);
  });
  await admin('#agendalistade riachuelo dia 11/12 abre 10h');
  caso('adiantar não pode: explica', () => assert.match(respostas.at(-1), /dá pra atrasar uma semana, não adiantar/));
  const vinteSete = pelada.getListaMaisRecente(G);
  const antesDe16h = abertas.length;
  await agenda.verificar(abrir, br(2, 12, 13), aoFolgar);
  await agenda.verificar(abrir, br(2, 12, 15, 59), aoFolgar);
  caso('13h e 15:59: ainda não abre, e a de 27/11 segue aberta', () => {
    assert.strictEqual(abertas.length, antesDe16h);
    assert.strictEqual(pelada.getLista(vinteSete.id).status, 'aberta');
  });
  await agenda.verificar(abrir, br(2, 12, 16), aoFolgar);
  caso('16h: abre a 04/12', () => assert.strictEqual(abertas.at(-1).dataJogo, '04/12'));
  caso('e o horário especial some', () => assert.doesNotMatch(agenda.descrever(agenda.getAgenda(G)), /⏰/));
  await agenda.verificar(abrir, br(9, 12, 13), aoFolgar);
  caso('04/12 e 11/12 abrem normais', () =>
    assert.deepStrictEqual(abertas.slice(-2), [{ dataJogo: '04/12', valor: null, nome: null }, { dataJogo: '11/12', valor: null, nome: null }]));
  await agenda.verificar(abrir, br(16, 12, 13), aoFolgar);
  caso('18/12 abre como Sexta 3h, R$ 17 (a última antes da folga)', () =>
    assert.deepStrictEqual(abertas.at(-1), { dataJogo: '18/12', valor: 1700, nome: 'Sexta 3h' }));
  const dezoito = pelada.getListaMaisRecente(G);
  const antes = abertas.length;
  await agenda.verificar(abrir, br(23, 12, 13), aoFolgar);
  await agenda.verificar(abrir, br(23, 12, 14), aoFolgar);
  caso('quarta 23/12: não abre nada, avisa uma vez só e fecha a de 18/12', () => {
    assert.strictEqual(abertas.length, antes);
    assert.deepStrictEqual(folgas, [{ dataJogo: '25/12', proximoJogo: '08/01' }]);
    assert.strictEqual(pelada.getLista(dezoito.id).status, 'encerrada');
    assert.ok(!pelada.listasDoGrupo(G).some((l) => l.data_jogo === '25/12'));
  });
  caso('a folga usada some', () => assert.deepStrictEqual(agenda.folgasDo(G), ['01/01']));
  await agenda.verificar(abrir, br(30, 12, 13), aoFolgar);
  caso('quarta 30/12: 01/01 também é folga', () => {
    assert.strictEqual(abertas.length, antes);
    assert.deepStrictEqual(folgas.at(-1), { dataJogo: '01/01', proximoJogo: '08/01' });
  });
  await agenda.verificar(abrir, br(6, 1, 13, 0, 2027), aoFolgar);
  caso('quarta 06/01/2027: volta, a 08/01 abre normal', () =>
    assert.deepStrictEqual(abertas.at(-1), { dataJogo: '08/01', valor: null, nome: null }));
  await admin('#agendalistade riachuelo folga 15/01');
  await admin('#agendalistade riachuelo folga 15/01 off');
  caso('folga ... off devolve o jogo', () => {
    assert.match(respostas.at(-1), /↩️ 15\/01 volta a ter jogo/);
    assert.deepStrictEqual(agenda.folgasDo(G), []);
  });

  // 10/12/2026: a sexta de 2h virou de 3h com a lista aberta e gente já paga
  console.log('\npreço subiu depois do ✅');
  const ANA = '5521955555555@c.us';
  const sub = pelada.criarLista(G, '22/01').lista;
  pelada.adicionarEntrada(sub.id, 'Ana', ANA);
  pelada.marcarPagoPorNumero(sub.id, ANA, true);
  caso('Ana paga os R$ 12 e fica em dia', () => assert.ok(!pelada.resumoPagamentos(sub.id).pendentes.includes('Ana')));
  pelada.setarValorLista(sub.id, 1700);
  pelada.setarComplementoMensal(sub.id, 500);
  caso('virou R$ 17 com complemento R$ 5: Ana e os mensalistas devem "(+R$ 5,00)"', () =>
    assert.deepStrictEqual(pelada.resumoPagamentos(sub.id).pendentes.sort(), ['Ana (+R$ 5,00)', 'Bianca (+R$ 5,00)', 'Marcel (+R$ 5,00)']));
  caso('a lista mostra "Ana ✅ (falta R$ 5,00)"', () =>
    assert.match(pelada.montarListaFormatada(sub.id, '22/01'), /Ana ✅ \(falta R\$ 5,00\)/));
  pelada.marcarPagoPorNumero(sub.id, ANA, true);
  pelada.marcarPagoPorNumero(sub.id, M1, true);
  caso('Ana paga a diferença e o Marcel o ➕: os dois em dia, caixa R$ 17 + R$ 5', () => {
    const r = pelada.resumoPagamentos(sub.id);
    assert.deepStrictEqual(r.pendentes, ['Bianca (+R$ 5,00)']);
    assert.strictEqual(r.arrecadadoCentavos, 2200);
    assert.doesNotMatch(pelada.montarListaFormatada(sub.id, '22/01'), /falta/);
  });
}

fluxo()
  .catch((err) => {
    falhas++;
    console.log(`  FALHOU  ${err.stack}`);
  })
  .finally(() => {
    fecharBanco();
    fs.rmSync(pasta, { recursive: true, force: true });
    console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo ok');
    process.exit(falhas ? 1 : 0);
  });
