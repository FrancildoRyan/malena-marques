/* ============================================================================
   Aplicativo Malena Marques — PWA + Supabase
   Estratégia: os dados moram no Supabase (nuvem). O navegador só é a janela.
   - Agenda: marca a cliente, o valor e o pagamento (com taxa do cartão).
   - Financeiro: relatório por período + despesas.
   - Ajustes: taxas do cartão e procedimentos.
   Sem internet: modo somente leitura (não deixa salvar e avisa).
   ============================================================================ */
(function () {
  'use strict';

  var CFG = window.CONFIG || {};
  var SNAP_KEY = 'clinica_snapshot_v2';
  var sb = null;
  var usuario = null;

  var state = {
    clientes: [],
    agendamentos: [],
    lancamentos: [],
    procedimentos: [],
    produtos: [],
    vendas: [],
    itensAgenda: [],
    itensVenda: [],
    filtroAgenda: 'agendados',
    diaAgenda: null,
    ajustes: null,
    filtroMes: '',
    filtroReceb: 'todos',
    mesProdutos: null,
    online: navigator.onLine,
    pronto: false
  };

  // ------------------------------ utilidades ------------------------------
  function $(id) { return document.getElementById(id); }

  // Rejeita depois de ms se a promessa não terminar. A nuvem pode "pendurar"
  // quando o projeto está fora do ar; sem limite, o app ficava em branco.
  function comTempoLimite(promessa, ms) {
    return Promise.race([
      promessa,
      new Promise(function (_, rejeitar) { setTimeout(function () { rejeitar(new Error('tempo esgotado')); }, ms); })
    ]);
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function brl(centavos) {
    var neg = centavos < 0, v = Math.abs(Math.round(centavos || 0));
    var reais = String(Math.floor(v / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    var cents = String(v % 100).padStart(2, '0');
    return (neg ? '-R$ ' : 'R$ ') + reais + ',' + cents;
  }
  function parseMoeda(txt) {
    var s = String(txt || '').replace(/[^\d,.-]/g, '').trim();
    if (!s) return 0;
    var neg = s.charAt(0) === '-';
    s = s.replace('-', '').replace(/\./g, '').replace(',', '.');
    var n = parseFloat(s);
    if (!isFinite(n)) return 0;
    return Math.round((neg ? -n : n) * 100);
  }
  function parseNum(txt) {
    var s = String(txt == null ? '' : txt).replace(/[^\d,.-]/g, '').trim();
    if (!s) return 0;
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }
  function numFmt(n) {
    n = Math.round((Number(n) || 0) * 100) / 100;
    return String(n).replace('.', ',');
  }
  function moedaInput(centavos) {
    if (!centavos) return '';
    return (centavos / 100).toFixed(2).replace('.', ',');
  }
  function hojeISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function brData(iso) {
    if (!iso) return '';
    var p = String(iso).substring(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
  }
  function brMes(ym) {
    if (!ym) return '';
    var p = String(ym).substring(0, 7).split('-');
    return p.length >= 2 ? p[1] + '/' + p[0] : ym;
  }
  function durFmt(m) {
    m = parseInt(m, 10) || 0;
    if (!m) return '';
    var h = Math.floor(m / 60), r = m % 60;
    if (!h) return m + ' min';
    return h + 'h' + (r ? String(r).padStart(2, '0') : '');
  }
  function mesDe(d) { return String(d || '').substring(0, 7); }
  var DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  var MESES_LONGO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  function rotulo(ym) {
    var p = String(ym).split('-');
    var m = parseInt(p[1], 10) - 1;
    return (MESES_LONGO[m] || p[1]) + '/' + p[0];
  }
  function rotuloMesLongo(ym) {
    var p = String(ym).split('-');
    var m = parseInt(p[1], 10) - 1;
    return (MESES_LONGO[m] || p[1]) + ' de ' + p[0];
  }
  function isoDe(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function maisDias(iso, n) {
    var d = new Date((iso || hojeISO()) + 'T12:00:00');
    d.setDate(d.getDate() + n);
    return isoDe(d);
  }
  function deslocarMes(ym, n) {
    var p = String(ym || mesDe(hojeISO())).split('-');
    var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1 + n, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  function rotuloDia(iso) {
    if (!iso) return '(sem data)';
    var h = hojeISO();
    if (iso === h) return 'Hoje';
    if (iso === maisDias(h, 1)) return 'Amanhã';
    if (iso === maisDias(h, -1)) return 'Ontem';
    var d = new Date(iso + 'T12:00:00');
    return DIAS_SEMANA[d.getDay()] + ', ' + d.getDate() + ' de ' + MESES_LONGO[d.getMonth()];
  }
  // Dia escolhido na agenda. null = ainda não escolheu (usa hoje); '' = todos.
  function diaSelecionado() {
    if (state.diaAgenda == null) state.diaAgenda = hojeISO();
    return state.diaAgenda;
  }

  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('oculto');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.add('oculto'); }, ms || 2600);
  }

  function confirmar(msg, onOk) {
    $('modal-msg').textContent = msg;
    $('modal').classList.remove('oculto');
    $('modal-ok').onclick = function () { $('modal').classList.add('oculto'); onOk(); };
    $('modal-nao').onclick = function () { $('modal').classList.add('oculto'); };
  }

  // ---------------------- gravação segura na nuvem ------------------------
  // Problema real: logo após o login, o supabase-js pode levar um instante para
  // propagar o token — a primeira gravação ia sem autenticação e o banco
  // recusava ("row-level security"). Resultado: a cliente salvava e "não ficava".
  // Aqui garantimos uma sessão válida e, se o banco recusar por autenticação,
  // renovamos e tentamos de novo uma vez.
  async function sessaoValida() {
    try {
      var s = await comTempoLimite(sb.auth.getSession(), 8000);
      var sess = s && s.data ? s.data.session : null;
      if (sess && sess.access_token) return sess;
    } catch (e) { /* tenta renovar abaixo */ }
    try {
      var r = await comTempoLimite(sb.auth.refreshSession(), 8000);
      var rs = r && r.data ? r.data.session : null;
      if (rs && rs.access_token) return rs;
    } catch (e) { /* ignora */ }
    return null;
  }
  function erroDeAuth(err) {
    if (!err) return false;
    var s = ((err.code || '') + ' ' + (err.message || '')).toLowerCase();
    return /42501|row-level security|jwt|401|unauthor|not authenticated|no api key/.test(s);
  }
  async function gravar(exec) {
    await sessaoValida();
    var r = await exec();
    if (r && r.error && erroDeAuth(r.error)) {
      await sessaoValida();
      await new Promise(function (res) { setTimeout(res, 400); });
      r = await exec();
    }
    return r;
  }

  function mostrarTela(id) {
    ['tela-carregando', 'tela-config', 'tela-nuvem', 'tela-login', 'tela-app'].forEach(function (t) {
      $(t).classList.toggle('oculto', t !== id);
    });
  }

  function aplicarTema() {
    var r = document.documentElement.style;
    r.setProperty('--cor', CFG.COR_PRINCIPAL || '#F3B6B6');
    r.setProperty('--cor-escura', CFG.COR_PRINCIPAL_ESCURA || '#DE9CA4');
    r.setProperty('--dourado', CFG.COR_DOURADO || '#C9A24B');
    r.setProperty('--cor-texto', CFG.COR_TEXTO_BOTAO || '#5A2E34');
    r.setProperty('--fundo', CFG.COR_FUNDO || '#FBF6F3');
    var nome = CFG.APP_NOME || 'Minha Clínica';
    var sub = CFG.APP_SUBTITULO || 'Agenda, clientes e financeiro';
    var inicial = nome.trim().charAt(0).toUpperCase() || 'C';
    document.title = nome;
    var metaTheme = document.querySelector('meta[name=theme-color]');
    if (metaTheme) metaTheme.setAttribute('content', CFG.COR_PRINCIPAL || '#F3B6B6');
    $('app-nome').textContent = nome;
    $('app-sub').textContent = sub;
    $('app-inicial').textContent = inicial;
    $('login-nome').textContent = nome;
    $('login-sub').textContent = sub;
    $('login-inicial').textContent = inicial;
  }

  // ------------------------- taxas do cartão ------------------------------
  // Aceita tanto o formato novo { debito, credito: { 1:.., 2:.. } }
  // quanto o antigo { debito, credito_vista, credito_parcela }.
  function taxasCartao() {
    var base = CFG.TAXAS_CARTAO || {};
    var t = (state.ajustes && state.ajustes.taxas_cartao) || {};
    var baseCred = (base.credito && typeof base.credito === 'object') ? base.credito : {};
    var tCred = (t.credito && typeof t.credito === 'object') ? t.credito : null;
    var credito = {};
    (CFG.PARCELAS || [1]).forEach(function (n) {
      var padrao = numero(baseCred[n],
        numero(base.credito_vista, 0) + (n - 1) * numero(base.credito_parcela, 0));
      var v;
      if (tCred) v = numero(tCred[n], padrao);
      else if (t.credito_vista != null || t.credito_parcela != null)
        v = numero(t.credito_vista, padrao) + (n - 1) * numero(t.credito_parcela, 0);
      else v = padrao;
      credito[n] = v;
    });
    return {
      debito: numero(t.debito, numero(base.debito, 0)),
      credito: credito
    };
  }
  function numero(v, def) {
    var n = (typeof v === 'number') ? v : parseFloat(String(v == null ? '' : v).replace(',', '.'));
    return isFinite(n) ? n : (isFinite(def) ? def : 0);
  }
  function ehDebito(f) { return /d[ée]bito/i.test(f || ''); }
  function ehCredito(f) { return /cr[ée]dito/i.test(f || ''); }
  function ehCartao(f) { return ehDebito(f) || ehCredito(f); }

  function pctTaxa(forma, parcelas) {
    var t = taxasCartao();
    if (ehDebito(forma)) return t.debito;
    if (ehCredito(forma)) {
      var n = parcelas || 1;
      var pct = t.credito[n];
      if (pct == null) pct = t.credito[1];
      return numero(pct, 0);
    }
    return 0;
  }
  function calcularTaxa(forma, parcelas, valorCentavos) {
    var pct = pctTaxa(forma, parcelas);
    var taxa = Math.round((valorCentavos || 0) * pct / 100);
    return { pct: pct, taxa: taxa, liquido: (valorCentavos || 0) - taxa };
  }

  // ---------------------- recebimento (direto x salão) --------------------
  function ehSalao(rec) { return /sal[ãa]o/i.test(rec || ''); }
  function comissaoSalao() {
    var t = (state.ajustes && state.ajustes.comissao_salao);
    return numero(t, numero(CFG.COMISSAO_SALAO, 30));
  }

  // ------------------------------ quinzena --------------------------------
  // 1ª quinzena: dias 1 a 15. 2ª quinzena: dias 16 ao fim do mês.
  function quinzenaDe(data) {
    if (!data) return '';
    var dia = parseInt(String(data).substring(8, 10), 10);
    return String(data).substring(0, 7) + '-' + (dia <= 15 ? '1' : '2');
  }
  function rotuloQuinzena(q) {
    if (!q) return '';
    var p = q.split('-');
    return (p[2] === '1' ? '1ª quinzena' : '2ª quinzena') + ' de ' + brMes(p[0] + '-' + p[1]);
  }

  // --------------------------- selects / opções ---------------------------
  function op(value, texto) { var o = document.createElement('option'); o.value = value; o.textContent = texto; return o; }

  function preencherSelects() {
    var forma = $('agenda-forma');
    forma.innerHTML = '';
    (CFG.FORMAS || []).forEach(function (f) { forma.appendChild(op(f, f)); });

    var par = $('agenda-parcelas');
    par.innerHTML = '';
    (CFG.PARCELAS || [1]).forEach(function (n) { par.appendChild(op(String(n), n + 'x')); });

    var rec = $('agenda-recebimento');
    rec.innerHTML = '';
    rec.appendChild(op('Direto', 'Direto (a cliente paga pra mim)'));
    rec.appendChild(op('Salão', 'Pelo salão (repassa na quinzena)'));

    var sit = $('agenda-situacao');
    sit.innerHTML = '';
    (CFG.STATUS_ATEND || ['Agendado', 'Atendido', 'Cancelado']).forEach(function (s) { sit.appendChild(op(s, s)); });

    var prof = $('fin-profissional');
    prof.innerHTML = '';
    prof.appendChild(op('', '—'));
    (CFG.PROFISSIONAIS || []).forEach(function (p) { prof.appendChild(op(p, p)); });

    var f2 = $('fin-forma');
    f2.innerHTML = '';
    f2.appendChild(op('', '—'));
    (CFG.FORMAS || []).forEach(function (f) { f2.appendChild(op(f, f)); });

    var st = $('fin-status');
    st.innerHTML = '';
    (CFG.STATUS_FIN || ['Pendente', 'Pago', 'Cancelado']).forEach(function (s) { st.appendChild(op(s, s)); });

    atualizarCategoriasFin();
  }

  function atualizarCategoriasFin() {
    var lista = ($('fin-tipo').value === 'Receita') ? (CFG.CATEGORIAS_RECEITA || []) : (CFG.CATEGORIAS_DESPESA || []);
    var sel = $('fin-categoria');
    sel.innerHTML = '';
    lista.forEach(function (c) { sel.appendChild(op(c, c)); });
  }

  function clientePorId(id) { return state.clientes.find(function (c) { return c.id === id; }); }

  function filtrarClientes(f) {
    f = (f || '').trim().toLowerCase();
    var lista = state.clientes.slice().sort(function (a, b) { return (a.nome || '').localeCompare(b.nome || ''); });
    if (f) {
      lista = lista.filter(function (c) {
        return (c.nome || '').toLowerCase().indexOf(f) >= 0 ||
          (c.telefone || '').toLowerCase().indexOf(f) >= 0 ||
          (c.instagram || '').toLowerCase().indexOf(f) >= 0;
      });
    }
    return lista.slice(0, 50);
  }

  function mostrarListaClientes() {
    var box = $('agenda-cliente-lista');
    var lista = filtrarClientes($('agenda-cliente-busca').value);
    if (!lista.length) box.innerHTML = '<div class="vazio">Nenhuma cliente encontrada.</div>';
    else {
      box.innerHTML = lista.map(function (c) {
        var sub = [c.telefone, c.instagram].filter(Boolean).join('  •  ');
        return '<div class="opcao" data-cliente="' + c.id + '">' + esc(c.nome) +
          (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</div>';
      }).join('');
    }
    box.classList.remove('oculto');
  }

  function selecionarCliente(id) {
    var c = clientePorId(id); if (!c) return;
    $('agenda-cliente').value = c.id;
    $('agenda-cliente-busca').value = c.nome || '';
    $('agenda-cliente-lista').classList.add('oculto');
  }

  function limparClienteBusca() {
    $('agenda-cliente').value = '';
    $('agenda-cliente-busca').value = '';
    $('agenda-cliente-lista').classList.add('oculto');
  }

  // Mantém o nome exibido em dia (ex.: após renomear a cliente).
  function sincronizarClienteCombo() {
    var id = $('agenda-cliente').value;
    if (!id) return;
    var c = clientePorId(id);
    if (c) $('agenda-cliente-busca').value = c.nome || '';
    else $('agenda-cliente').value = '';
  }

  function ligarComboboxCliente() {
    var busca = $('agenda-cliente-busca');
    busca.onfocus = mostrarListaClientes;
    busca.oninput = function () {
      var nome = this.value.trim().toLowerCase();
      var exato = state.clientes.find(function (c) { return (c.nome || '').toLowerCase() === nome; });
      $('agenda-cliente').value = exato ? exato.id : '';
      mostrarListaClientes();
    };
    busca.onkeydown = function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var lista = filtrarClientes(this.value);
        if (lista.length) selecionarCliente(lista[0].id);
      } else if (e.key === 'Escape') {
        $('agenda-cliente-lista').classList.add('oculto');
      }
    };
    busca.onblur = function () {
      var box = $('agenda-cliente-lista');
      setTimeout(function () { box.classList.add('oculto'); }, 180);
    };
  }

  function procedimentoPor(nome) {
    return state.procedimentos.find(function (p) { return p.nome === nome; });
  }
  function procedimentoDur(nome) { var p = procedimentoPor(nome); return p ? durFmt(p.duracao_min) : ''; }

  // Itens (procedimentos) de um atendimento. Compatível com os antigos, que tinham só um.
  function itensDe(a) {
    if (a && Array.isArray(a.itens) && a.itens.length) {
      return a.itens.map(function (i) {
        var q = parseInt(i && i.qtd, 10);
        return {
          nome: (i && i.nome) || '', valor_centavos: (i && i.valor_centavos) || 0,
          pessoa: (i && i.pessoa) || '', qtd: (q > 0 ? q : 1)
        };
      });
    }
    if (a && (a.procedimento || a.valor_bruto_centavos || a.valor_centavos)) {
      var v = (a.valor_bruto_centavos != null) ? a.valor_bruto_centavos : (a.valor_centavos || 0);
      return [{ nome: a.procedimento || '', valor_centavos: v, pessoa: '', qtd: 1 }];
    }
    return [];
  }
  // Valor de uma linha do atendimento (valor da unidade × quantidade).
  function valorLinha(i) { return (i.valor_centavos || 0) * (i.qtd || 1); }
  function nomesItens(a) {
    return itensDe(a).map(function (i) { return i.nome; }).filter(Boolean).join(' + ');
  }
  // Comanda: pessoas atendidas num mesmo atendimento (ex.: mãe e filha).
  function pessoasDe(a) {
    var vistos = {}, out = [];
    itensDe(a).forEach(function (i) {
      var p = (i.pessoa || '').trim();
      if (p && !vistos[p]) { vistos[p] = 1; out.push(p); }
    });
    return out;
  }
  function ehComanda(a) { return pessoasDe(a).length > 1; }
  // Nome do item já com a quantidade quando ela é maior que 1 (ex.: "Reposição de unha (2x)").
  function nomeItemTxt(i) {
    var q = i.qtd || 1;
    return (i.nome || '') + (q > 1 ? ' (' + q + 'x)' : '');
  }
  // Texto dos procedimentos. Se for comanda, agrupa por pessoa.
  function itensTxt(a) {
    var its = itensDe(a);
    if (!its.length) return '';
    var temPessoa = its.some(function (i) { return (i.pessoa || '').trim(); });
    if (!temPessoa) return its.map(nomeItemTxt).filter(Boolean).join(' + ');
    var principal = (a.cliente_nome || '').trim();
    var grupos = {};
    its.forEach(function (i) {
      var k = (i.pessoa || '').trim() || principal || '—';
      (grupos[k] = grupos[k] || []).push(nomeItemTxt(i));
    });
    return Object.keys(grupos).map(function (k) {
      return k + ': ' + grupos[k].filter(Boolean).join(', ');
    }).join('  •  ');
  }
  function duracaoItens(a) {
    var total = 0;
    itensDe(a).forEach(function (i) { var p = procedimentoPor(i.nome); if (p && p.duracao_min) total += p.duracao_min * (i.qtd || 1); });
    return total;
  }

  function filtrarProcedimentos(f) {
    f = (f || '').trim().toLowerCase();
    var lista = state.procedimentos.slice().sort(function (a, b) { return (a.nome || '').localeCompare(b.nome || ''); });
    if (f) lista = lista.filter(function (p) { return (p.nome || '').toLowerCase().indexOf(f) >= 0; });
    return lista.slice(0, 50);
  }

  function mostrarListaProcedimentos() {
    var box = $('agenda-procedimento-lista');
    var lista = filtrarProcedimentos($('agenda-procedimento-busca').value);
    if (!lista.length) box.innerHTML = '<div class="vazio">Nenhum procedimento encontrado.</div>';
    else {
      box.innerHTML = lista.map(function (p) {
        var det = [p.duracao_min ? durFmt(p.duracao_min) : '', p.valor_centavos ? brl(p.valor_centavos) : ''].filter(Boolean).join('  •  ');
        return '<div class="opcao" data-procedimento="' + esc(p.nome) + '">' + esc(p.nome) +
          (det ? '<span class="sub">' + det + '</span>' : '') + '</div>';
      }).join('');
    }
    box.classList.remove('oculto');
  }

  function somaItens() {
    return state.itensAgenda.reduce(function (s, i) { return s + valorLinha(i); }, 0);
  }

  // Mostra o "= R$ X" da linha (só quando a quantidade é maior que 1).
  function refrescarSubtotal(t, idx) {
    var i = state.itensAgenda[idx];
    if (!i) return;
    var row = (t && t.parentNode) || null;
    var sub = row ? row.querySelector('.ip-sub') : null;
    if (!sub) return;
    var q = i.qtd || 1;
    sub.textContent = q > 1 ? '= ' + brl(valorLinha(i)) : '';
    sub.style.display = q > 1 ? '' : 'none';
  }

  function renderItensAgenda() {
    var box = $('agenda-itens');
    if (!state.itensAgenda.length) { box.innerHTML = ''; return; }
    box.innerHTML = state.itensAgenda.map(function (i, idx) {
      var q = i.qtd || 1;
      return '<div class="item-proc">' +
        '<span class="ip-nome">' + esc(i.nome) + '</span>' +
        '<input class="ip-pessoa" data-pessoa="' + idx + '" list="lista-pessoas" value="' + esc(i.pessoa || '') +
          '" placeholder="para quem?" autocomplete="off" title="Comanda (mais de uma pessoa): escreva de quem é cada procedimento">' +
        '<input class="ip-qtd" data-qtd="' + idx + '" inputmode="numeric" value="' + q +
          '" title="Quantidade — ex.: 2 unhas, 3 unhas (o valor soma sozinho)">' +
        '<input class="ip-valor" data-idx="' + idx + '" inputmode="decimal" value="' + moedaInput(i.valor_centavos) + '" title="Valor de cada unidade">' +
        '<span class="ip-sub" style="' + (q > 1 ? '' : 'display:none') + '">' + (q > 1 ? '= ' + brl(valorLinha(i)) : '') + '</span>' +
        '<button type="button" class="ip-x" data-remover-proc="' + idx + '" title="Remover">&times;</button>' +
        '</div>';
    }).join('');
  }

  function sincronizarTotal() {
    if (!state.itensAgenda.length) return;
    $('agenda-valor').value = moedaInput(somaItens());
    atualizarTaxaInfo();
  }

  function adicionarItem(nome) {
    nome = (nome || '').trim();
    if (!nome) return;
    var p = procedimentoPor(nome);
    // Comanda: se já há uma pessoa em andamento, o próximo procedimento herda
    // essa pessoa (ela só troca quando for de outra pessoa).
    var ultimaPessoa = '';
    for (var i = state.itensAgenda.length - 1; i >= 0; i--) {
      var pz = (state.itensAgenda[i].pessoa || '').trim();
      if (pz) { ultimaPessoa = pz; break; }
    }
    state.itensAgenda.push({ nome: p ? p.nome : nome, valor_centavos: p ? (p.valor_centavos || 0) : 0, pessoa: ultimaPessoa, qtd: 1 });
    $('agenda-procedimento').value = '';
    $('agenda-procedimento-busca').value = '';
    $('agenda-procedimento-lista').classList.add('oculto');
    renderItensAgenda();
    sincronizarTotal();
  }

  function removerItem(idx) {
    state.itensAgenda.splice(idx, 1);
    renderItensAgenda();
    sincronizarTotal();
    atualizarTaxaInfo();
  }

  function atualizarValorItem(idx, centavos) {
    if (!state.itensAgenda[idx]) return;
    state.itensAgenda[idx].valor_centavos = centavos;
    $('agenda-valor').value = moedaInput(somaItens());
    atualizarTaxaInfo();
  }

  function atualizarQtdItem(idx, q, el, arrumar) {
    if (!state.itensAgenda[idx]) return;
    q = parseInt(q, 10);
    if (!(q > 0)) q = 1;
    if (q > 99) q = 99;
    state.itensAgenda[idx].qtd = q;
    if (el && arrumar) el.value = q;
    refrescarSubtotal(el, idx);
    $('agenda-valor').value = moedaInput(somaItens());
    atualizarTaxaInfo();
  }

  function limparProcedimentoBusca() {
    $('agenda-procedimento').value = '';
    $('agenda-procedimento-busca').value = '';
    $('agenda-procedimento-lista').classList.add('oculto');
  }

  function ligarComboboxProcedimento() {
    var busca = $('agenda-procedimento-busca');
    busca.onfocus = mostrarListaProcedimentos;
    busca.oninput = function () { mostrarListaProcedimentos(); };
    busca.onkeydown = function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var lista = filtrarProcedimentos(this.value);
        if (lista.length) adicionarItem(lista[0].nome);
        else if (this.value.trim()) adicionarItem(this.value.trim());
      } else if (e.key === 'Escape') {
        $('agenda-procedimento-lista').classList.add('oculto');
      }
    };
    busca.onblur = function () {
      var box = $('agenda-procedimento-lista');
      setTimeout(function () { box.classList.add('oculto'); }, 180);
    };
    $('agenda-proc-add').onclick = function () { adicionarItem($('agenda-procedimento-busca').value); };
    var itensBox = $('agenda-itens');
    itensBox.oninput = function (e) {
      var t = e.target;
      if (!t || !t.classList) return;
      if (t.classList.contains('ip-valor')) {
        atualizarValorItem(parseInt(t.dataset.idx, 10), parseMoeda(t.value));
        refrescarSubtotal(t, parseInt(t.dataset.idx, 10));
      } else if (t.classList.contains('ip-qtd')) {
        atualizarQtdItem(parseInt(t.dataset.qtd, 10), String(t.value).replace(/\D+/g, ''), t, false);
      } else if (t.classList.contains('ip-pessoa')) {
        var i = parseInt(t.dataset.pessoa, 10);
        if (state.itensAgenda[i]) state.itensAgenda[i].pessoa = t.value;
      }
    };
    // Ao sair do campo de quantidade, "arruma" o número (ex.: vazio volta a 1).
    itensBox.onchange = function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains('ip-qtd')) {
        atualizarQtdItem(parseInt(t.dataset.qtd, 10), t.value, t, true);
      }
    };
    itensBox.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('[data-remover-proc]') : null;
      if (b) { e.preventDefault(); removerItem(parseInt(b.dataset.removerProc, 10)); }
    };
    itensBox.onkeydown = function (e) { if (e.key === 'Enter') e.preventDefault(); };
  }

  function renderListaProcedimentos() {
    var lista = state.procedimentos.slice().sort(function (a, b) { return (a.nome || '').localeCompare(b.nome || ''); });
    var el = $('lista-procedimentos');
    if (!lista.length) { el.innerHTML = '<div class="vazio">Nenhum procedimento cadastrado.</div>'; return; }
    el.innerHTML = lista.map(function (p) {
      var detalhes = [p.valor_centavos ? brl(p.valor_centavos) : 'sem valor', p.duracao_min ? durFmt(p.duracao_min) : 'sem tempo'];
      return '<div class="item"><div class="info">' +
        '<div class="nome">' + esc(p.nome) + '</div>' +
        '<div class="meta">' + detalhes.join('  •  ') + '</div>' +
        '</div><div class="acoes">' +
        '<button class="btn-mini verde" data-editar-procedimento="' + p.id + '">Editar</button>' +
        '<button class="btn-mini vermelho" data-excluir-procedimento="' + p.id + '">Excluir</button>' +
        '</div></div>';
    }).join('');
  }

  // ------------------------------ render ----------------------------------
  function renderClientes() {
    var busca = ($('cliente-busca').value || '').toLowerCase();
    var lista = state.clientes.filter(function (c) {
      return (c.nome || '').toLowerCase().indexOf(busca) >= 0 ||
        (c.telefone || '').toLowerCase().indexOf(busca) >= 0 ||
        (c.instagram || '').toLowerCase().indexOf(busca) >= 0;
    }).sort(function (a, b) { return (a.nome || '').localeCompare(b.nome || ''); });

    var el = $('lista-clientes');
    if (!lista.length) { el.innerHTML = '<div class="vazio">Nenhuma cliente cadastrada.</div>'; return; }
    el.innerHTML = lista.map(function (c) {
      var extra = [c.telefone, c.instagram].filter(Boolean).join('  •  ');
      return '<div class="item"><div class="info">' +
        '<div class="nome">' + esc(c.nome) + '</div>' +
        (extra ? '<div class="meta">' + esc(extra) + '</div>' : '') +
        (c.obs ? '<div class="obs">' + esc(c.obs) + '</div>' : '') +
        '</div><div class="acoes">' +
        '<button class="btn-mini verde" data-editar-cliente="' + c.id + '">Editar</button>' +
        '<button class="btn-mini vermelho" data-excluir-cliente="' + c.id + '">Excluir</button>' +
        '</div></div>';
    }).join('');
  }

  function valorTxt(a) {
    if (a.desconto_centavos > 0) {
      return '<s>' + brl(a.valor_bruto_centavos || 0) + '</s> ' + brl(a.valor_centavos || 0) +
        ' <span class="obs">(−' + numFmt(a.desconto_pct) + '%)</span>';
    }
    return brl(a.valor_centavos || 0);
  }

  function infoPagamento(a) {
    var partes = [];
    if (ehSalao(a.recebimento)) partes.push('Pelo salão');
    if (a.forma_pagamento) partes.push(esc(a.forma_pagamento) + (ehCredito(a.forma_pagamento) && (a.parcelas || 1) > 1 ? ' ' + a.parcelas + 'x' : ''));
    if (a.status === 'Cancelado') return '<div class="pagamento">' + partes.join(' &bull; ') + '</div>';
    var pre = partes.length ? partes.join(' &bull; ') + ' &bull; ' : '';
    var taxa = a.taxa_centavos || 0, com = a.comissao_centavos || 0;
    var liq = (a.valor_liquido != null ? a.valor_liquido : (a.valor_centavos || 0) - taxa - com);
    var abate = '';
    if (com > 0) abate = ' &bull; salão fica ' + brl(com);
    else if (taxa > 0) abate = ' &bull; taxa ' + brl(taxa);
    if (a.pago) {
      return '<div class="pagamento">' + pre + valorTxt(a) + abate + ' &rarr; <span class="liquido">recebe ' + brl(liq) + '</span></div>';
    }
    return '<div class="pagamento">' + pre + valorTxt(a) + abate + ' &bull; <span class="liquido">recebe ' + brl(liq) + '</span> <b>(a receber)</b></div>';
  }

  function cabecalhoDia(iso) {
    return '<div class="dia-cabecalho' + (iso === hojeISO() ? ' hoje' : '') + '">' + esc(rotuloDia(iso)) + '</div>';
  }

  function itemAgendaHTML(a) {
    var cls = 'et-' + String(a.status || 'agendado').toLowerCase();
    var dur = duracaoItens(a);
    return '<div class="item"><div class="info">' +
      '<div class="nome">' + esc(a.cliente_nome || '(sem cliente)') +
        (ehComanda(a) ? ' <span class="comanda-badge">comanda</span>' : '') + '</div>' +
      '<div class="meta">' + esc(itensTxt(a)) + (dur ? ' (' + durFmt(dur) + ')' : '') +
        '  •  ' + brData(a.data) + ' às ' + esc((a.horario || '').substring(0, 5)) + '</div>' +
      infoPagamento(a) +
      (a.obs ? '<div class="obs">' + esc(a.obs) + '</div>' : '') +
      '</div><span class="etiqueta ' + cls + '">' + esc(a.status || 'Agendado') + '</span>' +
      '<div class="acoes">' +
      (a.pago ? '' : '<button class="btn-mini verde" data-pagar-agenda="' + a.id + '">Receber</button>') +
      '<button class="btn-mini verde" data-editar-agenda="' + a.id + '">Editar</button>' +
      '<button class="btn-mini vermelho" data-excluir-agenda="' + a.id + '">Excluir</button>' +
      '</div></div>';
  }

  function renderAgenda() {
    var busca = ($('agenda-busca').value || '').toLowerCase();
    var filtro = state.filtroAgenda || 'agendados';
    var dia = diaSelecionado();
    function ehAtendido(a) { return (a.status || '') === 'Atendido'; }
    function ehCancelado(a) { return (a.status || '') === 'Cancelado'; }
    function combina(a) {
      return (a.cliente_nome || '').toLowerCase().indexOf(busca) >= 0 ||
        (a.procedimento || '').toLowerCase().indexOf(busca) >= 0 ||
        nomesItens(a).toLowerCase().indexOf(busca) >= 0 ||
        pessoasDe(a).join(' ').toLowerCase().indexOf(busca) >= 0;
    }

    // Contadores das abas (consideram tudo, ignorando a busca).
    var cAg = $('cont-agendados'), cAt = $('cont-atendidos'), cTo = $('cont-todos');
    if (cAg) cAg.textContent = state.agendamentos.filter(function (a) { return !ehAtendido(a) && !ehCancelado(a); }).length;
    if (cAt) cAt.textContent = state.agendamentos.filter(ehAtendido).length;
    if (cTo) cTo.textContent = state.agendamentos.length;

    // Marca a aba ativa.
    var box = $('agenda-filtro');
    if (box) [].forEach.call(box.querySelectorAll('.sub-aba'), function (b) {
      b.classList.toggle('ativa', b.getAttribute('data-filtro-agenda') === filtro);
    });

    // Navegação por dia.
    var inpDia = $('agenda-dia');
    if (inpDia) inpDia.value = dia || '';
    var bHoje = $('agenda-dia-hoje'), bAmanha = $('agenda-dia-amanha'), bTodos = $('agenda-dia-todos');
    if (bHoje) bHoje.classList.toggle('ativa', dia === hojeISO());
    if (bAmanha) bAmanha.classList.toggle('ativa', dia === maisDias(hojeISO(), 1));
    if (bTodos) bTodos.classList.toggle('ativa', !dia);

    var lista = state.agendamentos.filter(function (a) {
      if (!combina(a)) return false;
      if (filtro === 'atendidos') { if (!ehAtendido(a)) return false; }
      else if (filtro === 'agendados') { if (ehAtendido(a) || ehCancelado(a)) return false; }
      if (dia && (a.data || '') !== dia) return false;
      return true;
    });
    if (filtro === 'atendidos') {
      lista.sort(function (a, b) { return (b.data + (b.horario || '')).localeCompare(a.data + (a.horario || '')); });
    } else {
      lista.sort(function (a, b) { return (a.data + (a.horario || '')).localeCompare(b.data + (b.horario || '')); });
    }

    var el = $('lista-agenda');
    if (!lista.length) {
      el.innerHTML = '<div class="vazio">' + (dia
        ? ('Nada em ' + rotuloDia(dia) + '.') :
        (filtro === 'atendidos' ? 'Nenhum atendimento concluído.'
         : filtro === 'agendados' ? 'Nenhum atendimento por atender.'
         : 'Nenhum agendamento.')) + '</div>';
      return;
    }

    var html = dia ? cabecalhoDia(dia) : '';
    var diaAtual = dia || null;
    lista.forEach(function (a) {
      var d = a.data || '';
      if (!dia && d !== diaAtual) { diaAtual = d; html += cabecalhoDia(d); }
      html += itemAgendaHTML(a);
    });
    el.innerHTML = html;
  }

  function linhasRanking(obj, vazio) {
    var chaves = Object.keys(obj);
    if (!chaves.length) return '<div class="vazio">' + (vazio || 'Sem dados.') + '</div>';
    chaves.sort(function (a, b) { return obj[b] - obj[a]; });
    return chaves.slice(0, 15).map(function (k) {
      return '<div class="linha-detalhe"><span>' + esc(k) + '</span><b>' + brl(obj[k]) + '</b></div>';
    }).join('');
  }

  // Calcula todos os totais de um mês (ou de todos, quando f = ''). Fonte única
  // para os cartões, as listas e o fechamento impresso.
  function resumoDoMes(f) {
    function noPeriodo(d) { return !f || mesDe(d) === f; }
    var out = {
      bruto: 0, taxas: 0, comissoes: 0, liquido: 0, aReceber: 0, despesas: 0,
      qtdAtend: 0, descTotal: 0, descQtd: 0, ticket: 0,
      produtosVendidos: 0, comissoesProdutos: 0,
      porForma: {}, porCliente: {}, porProc: {}, porProduto: {}, receb: [], desp: []
    };
    function soma(dest, chave, v) { dest[chave] = (dest[chave] || 0) + v; }

    state.agendamentos.forEach(function (a) {
      if (a.status === 'Cancelado' || !noPeriodo(a.data)) return;
      var val = a.valor_centavos || 0;
      var com = a.comissao_centavos || 0, tax = a.taxa_centavos || 0;
      if (a.desconto_centavos > 0) { out.descTotal += a.desconto_centavos; out.descQtd++; }
      if (a.pago) {
        var liq = (a.valor_liquido != null ? a.valor_liquido : val - tax - com);
        out.bruto += val; out.taxas += tax; out.comissoes += com; out.liquido += liq;
        out.qtdAtend++;
        soma(out.porForma, a.forma_pagamento || 'Não informado', val);
        var its = itensDe(a);
        var totIt = its.reduce(function (s, i) { return s + valorLinha(i); }, 0);
        // Por pessoa (comanda) quando houver; o resto vai para o nome principal.
        var porP = {}, restante = 0;
        its.forEach(function (i) {
          var vi = totIt > 0 ? Math.round(valorLinha(i) * val / totIt) : 0;
          var k = (i.pessoa || '').trim();
          if (k) porP[k] = (porP[k] || 0) + vi; else restante += vi;
        });
        if (Object.keys(porP).length) {
          Object.keys(porP).forEach(function (k) { soma(out.porCliente, k, porP[k]); });
          if (restante > 0) soma(out.porCliente, a.cliente_nome || '(sem cliente)', restante);
        } else {
          soma(out.porCliente, a.cliente_nome || '(sem cliente)', val);
        }
        if (!its.length) soma(out.porProc, '(sem procedimento)', val);
        else its.forEach(function (i) {
          var vi2 = totIt > 0 ? Math.round(valorLinha(i) * val / totIt) : 0;
          soma(out.porProc, nomeItemTxt(i), vi2);
        });
      } else {
        out.aReceber += (a.valor_liquido != null && a.valor_liquido > 0) ? a.valor_liquido : val;
      }
      out.receb.push({ tipo: 'atendimento', obj: a });
    });

    state.lancamentos.forEach(function (l) {
      if (l.status === 'Cancelado' || !noPeriodo(l.data)) return;
      if (l.tipo === 'Receita') {
        if (l.status === 'Pago') {
          var v = l.valor_realizado || l.valor_previsto || 0;
          out.bruto += v; out.liquido += v;
          soma(out.porForma, l.forma_pagamento || 'Não informado', v);
          soma(out.porCliente, 'Avulsa — ' + (l.descricao || ''), v);
        } else { out.aReceber += (l.valor_previsto || 0); }
        out.receb.push({ tipo: 'receita', obj: l });
      } else {
        out.desp.push(l);
        if (l.status === 'Pago') out.despesas += (l.valor_realizado || l.valor_previsto || 0);
      }
    });

    // Vendas de produtos: a comissão (10%) é a receita dela; o resto é do salão.
    // Uma venda pode ter vários produtos (comanda) — a comissão entra por item.
    state.vendas.forEach(function (v) {
      if (!noPeriodo(v.data)) return;
      var com = v.comissao_centavos || 0;
      out.produtosVendidos += (v.valor_centavos || 0);
      out.comissoesProdutos += com;
      var pctV = (v.comissao_pct != null ? v.comissao_pct : comissaoProdutoPct());
      var its = itensDeVenda(v);
      if (its.length) {
        its.forEach(function (i) {
          soma(out.porProduto, i.nome || '(sem produto)', Math.round(valorLinhaVenda(i) * pctV / 100));
        });
      } else {
        soma(out.porProduto, v.produto_nome || '(sem produto)', com);
      }
      if (v.pago) {
        out.bruto += com; out.liquido += com;
        soma(out.porCliente, (v.cliente_nome || '').trim() || '(sem cliente)', com);
      } else {
        out.aReceber += com;
      }
      out.receb.push({ tipo: 'venda', obj: v });
    });

    out.lucro = out.liquido - out.despesas;
    out.ticket = out.qtdAtend ? Math.round(out.liquido / out.qtdAtend) : 0;
    return out;
  }
  function linhasFechamento(r) {
    return [
      ['Atendimentos pagos', r.qtdAtend + (r.qtdAtend === 1 ? ' atendimento' : ' atendimentos')],
      ['Faturado (bruto)', brl(r.bruto)],
      ['(–) Taxas do cartão', brl(r.taxas)],
      ['(–) Comissão do salão', brl(r.comissoes)],
      ['(=) Recebido (líquido)', brl(r.liquido)],
      ['A receber', brl(r.aReceber)],
      ['(–) Despesas pagas', brl(r.despesas)],
      ['(=) Lucro do mês', brl(r.lucro)],
      ['Produtos vendidos (mês)', brl(r.produtosVendidos)],
      ['Comissões de produtos', brl(r.comissoesProdutos)],
      ['Ticket médio (líquido)', brl(r.ticket)],
      ['Descontos concedidos', brl(r.descTotal) + (r.descQtd ? ' (' + r.descQtd + 'x)' : '')]
    ];
  }

  function renderFinanceiro() {
    var meses = {};
    state.agendamentos.forEach(function (a) { if (a.data) meses[mesDe(a.data)] = 1; });
    state.lancamentos.forEach(function (l) { if (l.data) meses[mesDe(l.data)] = 1; });
    meses[mesDe(hojeISO())] = 1;              // o mês atual sempre aparece, mesmo vazio
    if (state.filtroMes) meses[state.filtroMes] = 1;
    var listaMeses = Object.keys(meses).sort().reverse();

    var sel = $('fin-mes');
    sel.innerHTML = '';
    sel.appendChild(op('', 'Todos os meses'));
    listaMeses.forEach(function (m) { sel.appendChild(op(m, rotulo(m))); });
    sel.value = listaMeses.indexOf(state.filtroMes) >= 0 ? state.filtroMes : '';

    var f = state.filtroMes;
    var r = resumoDoMes(f);

    $('fin-bruto').textContent = brl(r.bruto);
    $('fin-taxas').textContent = brl(r.taxas);
    $('fin-comissao').textContent = brl(r.comissoes);
    $('fin-liquido').textContent = brl(r.liquido);
    $('fin-areceber').textContent = brl(r.aReceber);
    $('fin-despesas').textContent = brl(r.despesas);
    $('fin-lucro').textContent = brl(r.lucro);
    $('fin-lucro').style.color = r.lucro < 0 ? 'var(--vermelho)' : 'var(--verde)';

    $('fin-por-forma').innerHTML = linhasRanking(r.porForma, 'Nada recebido no período.');
    $('fin-por-cliente').innerHTML = linhasRanking(r.porCliente, 'Nada recebido no período.');
    $('fin-por-procedimento').innerHTML = linhasRanking(r.porProc, 'Nada recebido no período.');
    $('fin-descontos').innerHTML = r.descQtd
      ? '<div class="linha-detalhe"><span>' + r.descQtd + ' atendimento' + (r.descQtd > 1 ? 's' : '') + '</span><b>' + brl(r.descTotal) + '</b></div>'
      : '<div class="vazio">Nenhum desconto no período.</div>';

    renderQuinzenas();
    renderFechamento(f, r);

    // recebimentos (atendimentos + vendas + receitas avulsas), separando o
    // que já foi recebido do que ainda está a receber.
    function recebido(rr) {
      var o = rr.obj;
      if (rr.tipo === 'receita') return o.status === 'Pago';
      return !!o.pago;
    }
    var receb = r.receb.slice().sort(function (a, b) { return String(b.obj.data).localeCompare(String(a.obj.data)); });
    var nReceb = 0, nAReceb = 0;
    receb.forEach(function (rr) { if (recebido(rr)) nReceb++; else nAReceb++; });
    var cRT = $('cont-receb-todos'), cRA = $('cont-receb-areceber'), cRR = $('cont-receb-recebidos');
    if (cRT) cRT.textContent = receb.length;
    if (cRA) cRA.textContent = nAReceb;
    if (cRR) cRR.textContent = nReceb;
    var boxR = $('receb-filtro');
    if (boxR) [].forEach.call(boxR.querySelectorAll('.sub-aba'), function (b) {
      b.classList.toggle('ativa', b.getAttribute('data-filtro-receb') === state.filtroReceb);
    });
    var recebVer = state.filtroReceb === 'recebidos' ? receb.filter(recebido)
      : state.filtroReceb === 'areceber' ? receb.filter(function (rr) { return !recebido(rr); })
      : receb;
    var elR = $('lista-recebimentos');
    if (!recebVer.length) {
      elR.innerHTML = '<div class="vazio">' + (state.filtroReceb === 'recebidos' ? 'Nada recebido no período.'
        : state.filtroReceb === 'areceber' ? 'Nada a receber no período — tudo em dia!'
        : 'Nada no período.') + '</div>';
    }
    else {
      elR.innerHTML = recebVer.map(function (rr) {
        var o = rr.obj;
        if (rr.tipo === 'atendimento') {
          var cls = 'et-' + String(o.status || 'agendado').toLowerCase();
          return '<div class="item"><div class="info">' +
            '<div class="nome">' + esc(o.cliente_nome || '(sem cliente)') + (ehComanda(o) ? ' <span class="comanda-badge">comanda</span>' : '') + '</div>' +
            '<div class="meta">' + brData(o.data) + '  •  ' + esc(itensTxt(o)) + '</div>' +
            infoPagamento(o) +
            '</div><span class="etiqueta ' + cls + '">' + esc(o.status || 'Agendado') + '</span>' +
            '<div class="acoes">' +
            (o.pago ? '' : '<button class="btn-mini verde" data-pagar-agenda="' + o.id + '">Receber</button>') +
            '<button class="btn-mini verde" data-editar-agenda="' + o.id + '">Editar</button>' +
            '<button class="btn-mini vermelho" data-excluir-agenda="' + o.id + '">Excluir</button>' +
            '</div></div>';
        }
        if (rr.tipo === 'venda') {
          var prodTxt = itensDeVenda(o).map(function (i) {
            return esc(i.nome) + ((i.qtd || 1) > 1 ? ' \u00d7' + i.qtd : '');
          }).filter(Boolean).join(' + ');
          return '<div class="item"><div class="info">' +
            '<div class="nome">' + esc(o.cliente_nome || '(sem cliente)') + ' <span class="comanda-badge">venda</span></div>' +
            '<div class="meta">' + brData(o.data) + '  •  ' + (prodTxt || 'Produtos') + '</div>' +
            '<div class="pagamento">Venda ' + brl(o.valor_centavos || 0) + ' • <span class="liquido">comissão ' + brl(o.comissao_centavos || 0) + '</span>' + (o.pago ? ' (recebida)' : ' (a receber)') + '</div>' +
            '</div><span class="etiqueta ' + (o.pago ? 'et-pago' : 'et-pendente') + '">' + (o.pago ? 'Recebida' : 'A receber') + '</span>' +
            '<div class="acoes">' +
            (o.pago ? '' : '<button class="btn-mini verde" data-receber-venda="' + o.id + '">Receber</button>') +
            '<button class="btn-mini verde" data-editar-venda="' + o.id + '">Editar</button>' +
            '<button class="btn-mini vermelho" data-excluir-venda="' + o.id + '">Excluir</button>' +
            '</div></div>';
        }
        var cls2 = 'et-' + String(o.status || 'pendente').toLowerCase();
        var val = o.valor_realizado || o.valor_previsto || 0;
        return '<div class="item"><div class="info">' +
          '<div class="nome">' + esc(o.descricao || 'Receita') + '</div>' +
          '<div class="meta">' + brData(o.data) + '  •  Receita avulsa' + (o.forma_pagamento ? '  •  ' + esc(o.forma_pagamento) : '') + '</div>' +
          '<div class="meta valor receita">' + brl(val) + (o.status !== 'Pago' ? ' (a receber)' : '') + '</div>' +
          '</div><span class="etiqueta ' + cls2 + '">' + esc(o.status || 'Pendente') + '</span>' +
          '<div class="acoes">' +
          (o.status !== 'Pago' ? '<button class="btn-mini verde" data-pagar-fin="' + o.id + '">Pago</button>' : '') +
          '<button class="btn-mini verde" data-editar-fin="' + o.id + '">Editar</button>' +
          '<button class="btn-mini vermelho" data-excluir-fin="' + o.id + '">Excluir</button>' +
          '</div></div>';
      }).join('');
    }

    // despesas
    var desp = r.desp.slice().sort(function (a, b) { return String(b.data).localeCompare(String(a.data)); });
    var elD = $('lista-fin');
    if (!desp.length) { elD.innerHTML = '<div class="vazio">Nenhuma despesa no período.</div>'; }
    else {
      elD.innerHTML = desp.map(function (l) {
        var cls = 'et-' + String(l.status || 'pendente').toLowerCase();
        var val = l.valor_realizado || l.valor_previsto || 0;
        return '<div class="item"><div class="info">' +
          '<div class="nome">' + esc(l.descricao || '') + '</div>' +
          '<div class="meta">' + brData(l.data) + '  •  ' + esc(l.categoria || '') + (l.forma_pagamento ? '  •  ' + esc(l.forma_pagamento) : '') + '</div>' +
          '<div class="meta valor despesa">' + brl(val) + (l.status !== 'Pago' ? ' (a pagar)' : '') + '</div>' +
          '</div><span class="etiqueta ' + cls + '">' + esc(l.status || 'Pendente') + '</span>' +
          '<div class="acoes">' +
          (l.status !== 'Pago' ? '<button class="btn-mini verde" data-pagar-fin="' + l.id + '">Pago</button>' : '') +
          '<button class="btn-mini verde" data-editar-fin="' + l.id + '">Editar</button>' +
          '<button class="btn-mini vermelho" data-excluir-fin="' + l.id + '">Excluir</button>' +
          '</div></div>';
      }).join('');
    }
  }

  function renderFechamento(f, r) {
    var card = $('fin-fechamento');
    if (!card) return;
    if (!f) { card.classList.add('oculto'); state._resumoMes = null; return; }
    card.classList.remove('oculto');
    var encerrado = (f < mesDe(hojeISO()));
    $('fin-fech-titulo').textContent = 'Fechamento — ' + rotuloMesLongo(f);
    var tag = $('fin-fech-tag');
    if (tag) { tag.textContent = encerrado ? 'Mês encerrado' : 'Mês em andamento'; tag.className = 'etiqueta ' + (encerrado ? 'et-pago' : 'et-agendado'); }
    $('fin-fech-corpo').innerHTML = '<div class="fech-linhas">' + linhasFechamento(r).map(function (l) {
      return '<div class="fech-linha"><span>' + esc(l[0]) + '</span><b>' + esc(l[1]) + '</b></div>';
    }).join('') + '</div>';
    state._resumoMes = r;
    state._resumoMesRotulo = rotuloMesLongo(f);
  }

  function imprimirResumoMes() {
    var r = state._resumoMes, f = state.filtroMes;
    if (!f || !r) return toast('Escolha um mês para gerar o resumo.');
    function bloco(titulo, html) { return html ? '<h2>' + esc(titulo) + '</h2>' + html : ''; }
    function lista(obj) {
      var ks = Object.keys(obj);
      if (!ks.length) return '';
      ks.sort(function (a, b) { return obj[b] - obj[a]; });
      return ks.map(function (k) { return '<div class="l"><span>' + esc(k) + '</span><b>' + brl(obj[k]) + '</b></div>'; }).join('');
    }
    var corpo = linhasFechamento(r).map(function (l) {
      return '<div class="l"><span>' + esc(l[0]) + '</span><b>' + esc(l[1]) + '</b></div>';
    }).join('');
    var html = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">' +
      '<title>Fechamento ' + esc(state._resumoMesRotulo) + '</title>' +
      '<style>body{font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#3A2C2E;padding:28px;max-width:720px;margin:0 auto}' +
      'h1{font-size:21px;margin-bottom:2px}h2{font-size:14px;margin:20px 0 6px;border-bottom:1px solid #eee;padding-bottom:4px}' +
      '.t{color:#8C7A7A;font-size:12px;margin-bottom:16px}.l{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px dashed #eee}' +
      '</style></head><body>' +
      '<h1>Malena Marques — Fechamento</h1>' +
      '<div class="t">' + esc(state._resumoMesRotulo) + ' • emitido em ' + brData(hojeISO()) + '</div>' +
      bloco('Resumo', corpo) +
      bloco('Por cliente', lista(r.porCliente)) +
      bloco('Por procedimento', lista(r.porProc)) +
      bloco('Por forma de pagamento', lista(r.porForma)) +
      '<div class="t" style="margin-top:20px">Documento gerado pelo aplicativo.</div>' +
      '<script>window.onload=function(){setTimeout(function(){window.print()},350)}<\/script>' +
      '</body></html>';
    var w = window.open('', '_blank');
    if (!w) return toast('Não foi possível abrir a janela do resumo. Verifique se o navegador está bloqueando pop-ups.');
    w.document.open(); w.document.write(html); w.document.close();
  }

  function finIrMes(delta) {
    state.filtroMes = deslocarMes(state.filtroMes || mesDe(hojeISO()), delta);
    renderFinanceiro();
  }

  // ------------------------------ produtos --------------------------------
  function comissaoProdutoPct() { return (CFG.COMISSAO_PRODUTO != null ? CFG.COMISSAO_PRODUTO : 10); }
  function produtoPor(nome) { return state.produtos.find(function (p) { return p.nome === (nome || '').trim(); }); }
  function mesProdutosAtual() {
    if (!state.mesProdutos) state.mesProdutos = mesDe(hojeISO());
    return state.mesProdutos;
  }
  function abrirProdPane(pane) {
    document.querySelectorAll('[data-prod-pane]').forEach(function (b) { b.classList.toggle('ativa', b.dataset.prodPane === pane); });
    if ($('prod-pane-vendas')) $('prod-pane-vendas').classList.toggle('oculto', pane !== 'vendas');
    if ($('prod-pane-catalogo')) $('prod-pane-catalogo').classList.toggle('oculto', pane !== 'catalogo');
  }

  function renderProdutos() {
    if (!$('prod-mes')) return;
    var f = mesProdutosAtual();
    var meses = {};
    state.vendas.forEach(function (v) { if (v.data) meses[mesDe(v.data)] = 1; });
    meses[mesDe(hojeISO())] = 1;
    if (f) meses[f] = 1;
    var listaMeses = Object.keys(meses).sort().reverse();
    var sel = $('prod-mes');
    sel.innerHTML = '';
    listaMeses.forEach(function (m) { sel.appendChild(op(m, rotulo(m))); });
    sel.value = f;

    var doMes = state.vendas.filter(function (v) { return !f || mesDe(v.data) === f; });
    var vendido = 0, comissao = 0;
    doMes.forEach(function (v) { vendido += v.valor_centavos || 0; comissao += v.comissao_centavos || 0; });
    $('prod-vendido').textContent = brl(vendido);
    $('prod-comissao').textContent = brl(comissao);
    $('prod-salao').textContent = brl(vendido - comissao);
    if ($('cont-vendas')) $('cont-vendas').textContent = doMes.length;

    renderVendasMes();
    renderCatalogoProdutos();
    renderDatalistProdutos();
  }

  // ---- itens (produtos) de uma venda ----
  // Uma venda pode ter vários produtos (ex.: shampoo + 2 condicionadores), tudo
  // numa "comanda" só. Compatível com as vendas antigas, que tinham só um.
  function itensDeVenda(v) {
    if (v && Array.isArray(v.itens) && v.itens.length) {
      return v.itens.map(function (i) {
        var q = parseInt(i && i.qtd, 10);
        return { nome: (i && i.nome) || '', valor_centavos: (i && i.valor_centavos) || 0, qtd: q > 0 ? q : 1 };
      });
    }
    if (v && (v.produto_nome || v.valor_centavos)) {
      return [{ nome: v.produto_nome || '', valor_centavos: v.valor_centavos || 0, qtd: 1 }];
    }
    return [];
  }
  function valorLinhaVenda(i) { return (i.valor_centavos || 0) * (i.qtd || 1); }
  function nomesVendaTxt(v) {
    return itensDeVenda(v).map(function (i) {
      return (i.nome || '') + ((i.qtd || 1) > 1 ? ' (' + i.qtd + 'x)' : '');
    }).filter(Boolean).join(' + ');
  }
  function qtdItensVenda(v) {
    return itensDeVenda(v).reduce(function (s, i) { return s + (i.qtd || 1); }, 0);
  }
  function somaItensVenda() {
    return state.itensVenda.reduce(function (s, i) { return s + valorLinhaVenda(i); }, 0);
  }

  function renderVendasMes() {
    var el = $('lista-vendas');
    if (!el) return;
    var f = mesProdutosAtual();
    var busca = ($('venda-busca') ? $('venda-busca').value : '').trim().toLowerCase();
    var lista = state.vendas.filter(function (v) {
      if (f && mesDe(v.data) !== f) return false;
      if (busca && (nomesVendaTxt(v) + ' ' + String(v.cliente_nome || '')).toLowerCase().indexOf(busca) < 0) return false;
      return true;
    }).sort(function (a, b) { return String(b.data || '').localeCompare(String(a.data || '')); });
    if (!lista.length) { el.innerHTML = '<div class="vazio">Nenhuma venda no período.</div>'; return; }
    el.innerHTML = lista.map(function (v) {
      var its = itensDeVenda(v);
      var itensHtml = its.map(function (i) {
        return esc(i.nome) + ((i.qtd || 1) > 1 ? ' <span class="chip-prod">&times;' + i.qtd + '</span>' : '');
      }).filter(Boolean).join(' + ');
      var qit = qtdItensVenda(v);
      var meta = 'para <b>' + esc(v.cliente_nome || '(sem cliente)') + '</b> &bull; ' + brData(v.data);
      if (qit > 1) meta += ' &bull; ' + qit + ' itens';
      return '<div class="venda">' +
        '<div class="ico">🛍️</div>' +
        '<div class="corpo">' +
          '<div class="nome">' + (itensHtml || '&mdash;') + '</div>' +
          '<div class="meta">' + meta + '</div>' +
        '</div>' +
        '<div class="dir">' +
          '<div class="preco">' + brl(v.valor_centavos || 0) + '</div>' +
          '<div class="comis">comissão ' + brl(v.comissao_centavos || 0) + (v.pago ? ' &bull; recebido' : '') + '</div>' +
        '</div>' +
        '<div class="acoes">' +
          (v.pago ? '' : '<button class="btn-mini verde" data-receber-venda="' + v.id + '">Receber</button>') +
          '<button class="btn-mini verde" data-editar-venda="' + v.id + '">Editar</button>' +
          '<button class="btn-mini vermelho" data-excluir-venda="' + v.id + '">Excluir</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderCatalogoProdutos() {
    var el = $('lista-catalogo');
    if (!el) return;
    var lista = state.produtos.slice().sort(function (a, b) { return (a.nome || '').localeCompare(b.nome || ''); });
    if ($('cont-catalogo')) $('cont-catalogo').textContent = lista.length;
    if (!lista.length) { el.innerHTML = '<div class="vazio">Nenhum produto cadastrado. Cadastre acima o que você costuma vender.</div>'; return; }
    el.innerHTML = lista.map(function (p) {
      var com = Math.round((p.valor_centavos || 0) * comissaoProdutoPct() / 100);
      return '<div class="venda">' +
        '<div class="ico">🧴</div>' +
        '<div class="corpo"><div class="nome">' + esc(p.nome) + '</div>' +
        '<div class="meta">Sua comissão: ' + brl(com) + ' por unidade</div></div>' +
        '<div class="dir"><div class="preco">' + brl(p.valor_centavos || 0) + '</div></div>' +
        '<div class="acoes">' +
          '<button class="btn-mini verde" data-editar-cat="' + p.id + '">Editar</button>' +
          '<button class="btn-mini vermelho" data-excluir-cat="' + p.id + '">Excluir</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderDatalistProdutos() {
    var dl = $('lista-produtos');
    if (!dl) return;
    dl.innerHTML = state.produtos.map(function (p) { return '<option value="' + esc(p.nome) + '"></option>'; }).join('');
  }

  // ---- itens da venda na tela (linhas de produto) ----
  function refrescarSubtotalVenda(t, idx) {
    var i = state.itensVenda[idx];
    if (!i) return;
    var row = (t && t.parentNode) || null;
    var sub = row ? row.querySelector('.ip-sub') : null;
    if (!sub) return;
    var q = i.qtd || 1;
    sub.textContent = q > 1 ? '= ' + brl(valorLinhaVenda(i)) : '';
    sub.style.display = q > 1 ? '' : 'none';
  }
  function renderItensVenda() {
    var box = $('venda-itens');
    if (!box) return;
    if (!state.itensVenda.length) { box.innerHTML = ''; return; }
    box.innerHTML = state.itensVenda.map(function (i, idx) {
      var q = i.qtd || 1;
      return '<div class="item-proc">' +
        '<span class="ip-nome">' + esc(i.nome) + '</span>' +
        '<input class="ip-qtd" data-vqtd="' + idx + '" inputmode="numeric" value="' + q +
          '" title="Quantidade — ex.: 2 condicionadores (o valor soma sozinho)">' +
        '<input class="ip-valor" data-vidx="' + idx + '" inputmode="decimal" value="' + moedaInput(i.valor_centavos) + '" title="Valor de cada unidade">' +
        '<span class="ip-sub" style="' + (q > 1 ? '' : 'display:none') + '">' + (q > 1 ? '= ' + brl(valorLinhaVenda(i)) : '') + '</span>' +
        '<button type="button" class="ip-x" data-remover-vitem="' + idx + '" title="Remover">&times;</button>' +
        '</div>';
    }).join('');
  }
  function sincronizarTotalVenda() {
    $('venda-valor').value = state.itensVenda.length ? moedaInput(somaItensVenda()) : '';
    atualizarTaxaVenda();
  }
  function adicionarItemVenda(nome) {
    nome = (nome || '').trim();
    if (!nome) return;
    var p = produtoPor(nome);
    state.itensVenda.push({ nome: p ? p.nome : nome, valor_centavos: p ? (p.valor_centavos || 0) : 0, qtd: 1 });
    $('venda-produto').value = '';
    $('venda-produto-busca').value = '';
    $('venda-produto-lista').classList.add('oculto');
    renderItensVenda();
    sincronizarTotalVenda();
  }
  function removerItemVenda(idx) {
    state.itensVenda.splice(idx, 1);
    renderItensVenda();
    sincronizarTotalVenda();
  }
  function atualizarValorItemVenda(idx, centavos) {
    if (!state.itensVenda[idx]) return;
    state.itensVenda[idx].valor_centavos = centavos;
    sincronizarTotalVenda();
  }
  function atualizarQtdItemVenda(idx, q, el, arrumar) {
    if (!state.itensVenda[idx]) return;
    q = parseInt(q, 10);
    if (!(q > 0)) q = 1;
    if (q > 99) q = 99;
    state.itensVenda[idx].qtd = q;
    if (el && arrumar) el.value = q;
    refrescarSubtotalVenda(el, idx);
    sincronizarTotalVenda();
  }

  function filtrarProdutos(f) {
    f = (f || '').trim().toLowerCase();
    var lista = state.produtos.slice().sort(function (a, b) { return (a.nome || '').localeCompare(b.nome || ''); });
    if (f) lista = lista.filter(function (p) { return (p.nome || '').toLowerCase().indexOf(f) >= 0; });
    return lista.slice(0, 50);
  }
  function mostrarListaProdutos() {
    var box = $('venda-produto-lista');
    if (!box) return;
    var lista = filtrarProdutos($('venda-produto-busca').value);
    if (!lista.length) box.innerHTML = '<div class="vazio">Nenhum produto encontrado. Cadastre em "Meus produtos".</div>';
    else box.innerHTML = lista.map(function (p) {
      var det = p.valor_centavos ? brl(p.valor_centavos) : '';
      return '<div class="opcao" data-produto="' + esc(p.nome) + '">' + esc(p.nome) + (det ? '<span class="sub">' + det + '</span>' : '') + '</div>';
    }).join('');
    box.classList.remove('oculto');
  }
  function ligarComboboxProduto() {
    var busca = $('venda-produto-busca');
    if (!busca) return;
    busca.onfocus = mostrarListaProdutos;
    busca.oninput = function () { mostrarListaProdutos(); };
    busca.onkeydown = function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var lista = filtrarProdutos(this.value);
        if (lista.length) adicionarItemVenda(lista[0].nome);
        else if (this.value.trim()) adicionarItemVenda(this.value.trim());
      } else if (e.key === 'Escape') {
        $('venda-produto-lista').classList.add('oculto');
      }
    };
    busca.onblur = function () {
      var box = $('venda-produto-lista');
      setTimeout(function () { if (box) box.classList.add('oculto'); }, 180);
    };
    if ($('venda-prod-add')) $('venda-prod-add').onclick = function () { adicionarItemVenda($('venda-produto-busca').value); };
    if ($('venda-produto-lista')) $('venda-produto-lista').onclick = function (e) {
      var b = e.target.closest ? e.target.closest('[data-produto]') : null;
      if (b) { e.preventDefault(); adicionarItemVenda(b.getAttribute('data-produto')); }
    };
    var box = $('venda-itens');
    if (!box) return;
    box.oninput = function (e) {
      var t = e.target;
      if (!t || !t.classList) return;
      if (t.classList.contains('ip-valor')) {
        var idx = parseInt(t.dataset.vidx, 10);
        atualizarValorItemVenda(idx, parseMoeda(t.value));
        refrescarSubtotalVenda(t, idx);
      } else if (t.classList.contains('ip-qtd')) {
        atualizarQtdItemVenda(parseInt(t.dataset.vqtd, 10), String(t.value).replace(/\D+/g, ''), t, false);
      }
    };
    box.onchange = function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains('ip-qtd')) {
        atualizarQtdItemVenda(parseInt(t.dataset.vqtd, 10), t.value, t, true);
      }
    };
    box.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('[data-remover-vitem]') : null;
      if (b) { e.preventDefault(); removerItemVenda(parseInt(b.dataset.removerVitem, 10)); }
    };
    box.onkeydown = function (e) { if (e.key === 'Enter') e.preventDefault(); };
  }

  function limparFormVenda() {
    $('venda-id').value = '';
    $('form-venda').reset();
    $('venda-data').value = hojeISO();
    state.itensVenda = [];
    renderItensVenda();
    $('venda-form-titulo').textContent = 'Nova venda de produto';
    $('venda-salvar').textContent = 'Adicionar venda';
    $('venda-cancelar').classList.add('oculto');
    sincronizarTotalVenda();
  }
  function atualizarTaxaVenda() {
    var box = $('venda-taxa');
    if (!box) return;
    var total = somaItensVenda();
    if (total <= 0) { box.classList.add('oculto'); box.innerHTML = ''; return; }
    var pct = comissaoProdutoPct();
    var com = Math.round(total * pct / 100);
    box.classList.remove('oculto');
    box.innerHTML = 'Sua comissão <b>' + numFmt(pct) + '%</b> = <b>' + brl(com) + '</b> &bull; fica com o salão ' + brl(total - com);
  }
  async function salvarVenda(ev) {
    ev.preventDefault();
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    if (!state.itensVenda.length) return toast('Adicione pelo menos um produto.');
    var total = somaItensVenda();
    if (total <= 0) return toast('Coloque o valor dos produtos.');
    var id = $('venda-id').value;
    var pct = comissaoProdutoPct();
    var itens = state.itensVenda.map(function (i) {
      return { nome: i.nome, valor_centavos: i.valor_centavos || 0, qtd: i.qtd || 1 };
    });
    var nomes = itens.map(function (i) { return (i.nome || '') + ((i.qtd || 1) > 1 ? ' (' + i.qtd + 'x)' : ''); }).filter(Boolean).join(' + ');
    var dados = {
      data: $('venda-data').value || hojeISO(),
      produto_nome: nomes,
      cliente_nome: $('venda-cliente').value.trim(),
      qtd: itens.reduce(function (s, i) { return s + (i.qtd || 1); }, 0),
      valor_centavos: total,
      comissao_pct: pct,
      comissao_centavos: Math.round(total * pct / 100),
      itens: itens
    };
    var r = await gravar(function () {
      return id ? sb.from('vendas').update(dados).eq('id', id) : sb.from('vendas').insert(dados);
    });
    // Banco ainda sem a coluna "itens": grava sem ela (o nome e o total continuam guardados).
    if (r.error && (r.error.code === '42703' || /itens/i.test(r.error.message || ''))) {
      var alt = {}; for (var k in dados) { if (k !== 'itens') alt[k] = dados[k]; }
      r = await gravar(function () {
        return id ? sb.from('vendas').update(alt).eq('id', id) : sb.from('vendas').insert(alt);
      });
      if (!r.error) toast('Salvo. Rode o SQL (schema-produtos.sql) para guardar os vários produtos.');
    }
    if (r.error) {
      if (r.error.code === '42P01' || r.error.code === 'PGRST205' || /does not exist|relation|schema cache/i.test(r.error.message || ''))
        return toast('Falta criar a tabela de vendas. Rode o SQL (sql/schema-produtos.sql) no Supabase.');
      return toast('Erro ao salvar: ' + r.error.message);
    }
    var eraEdicao = !!id;
    limparFormVenda();
    await carregarTudo();
    state.mesProdutos = mesDe(dados.data);
    renderTudo();
    toast(eraEdicao ? 'Venda atualizada!' : 'Venda registrada!');
  }
  function editarVenda(id) {
    var v = state.vendas.find(function (x) { return x.id === id; }); if (!v) return;
    $('venda-id').value = v.id;
    $('venda-cliente').value = v.cliente_nome || '';
    $('venda-data').value = v.data || hojeISO();
    state.itensVenda = itensDeVenda(v).map(function (i) {
      return { nome: i.nome || '', valor_centavos: i.valor_centavos || 0, qtd: i.qtd || 1 };
    });
    renderItensVenda();
    sincronizarTotalVenda();
    $('venda-form-titulo').textContent = 'Editar venda';
    $('venda-salvar').textContent = 'Salvar alterações';
    $('venda-cancelar').classList.remove('oculto');
    abrirProdPane('vendas');
    abrirAba('produtos');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function excluirVenda(id) {
    confirmar('Excluir esta venda?', async function () {
      var r = await gravar(function () { return sb.from('vendas').delete().eq('id', id); });
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo(); toast('Venda excluída.');
    });
  }
  function marcarVendaPaga(id, pago) {
    gravar(function () { return sb.from('vendas').update({ pago: pago, recebido_em: pago ? hojeISO() : null }).eq('id', id); }).then(async function (r) {
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo();
      toast(pago ? 'Comissão recebida!' : 'Marcada como a receber.');
    });
  }
  function prodIrMes(delta) { state.mesProdutos = deslocarMes(mesProdutosAtual(), delta); renderProdutos(); }

  function limparFormProdutoCat() {
    $('prod-cat-id').value = '';
    $('form-prod-cat').reset();
    $('prod-cat-form-titulo').textContent = 'Novo produto';
    $('prod-cat-salvar').textContent = 'Salvar produto';
    $('prod-cat-cancelar').classList.add('oculto');
  }
  async function salvarProdutoCat(ev) {
    ev.preventDefault();
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    var nome = $('prod-cat-nome').value.trim();
    if (!nome) return toast('Dê um nome ao produto.');
    var id = $('prod-cat-id').value;
    var dados = { nome: nome, valor_centavos: parseMoeda($('prod-cat-valor').value) };
    var r = await gravar(function () {
      return id ? sb.from('produtos').update(dados).eq('id', id) : sb.from('produtos').insert(dados);
    });
    if (r.error) {
      if (r.error.code === '42P01' || /does not exist|relation|schema cache/i.test(r.error.message || ''))
        return toast('Falta criar a tabela de produtos. Rode o SQL (sql/schema-produtos.sql) no Supabase.');
      return toast('Erro ao salvar: ' + r.error.message);
    }
    var eraEdicao = !!id;
    limparFormProdutoCat();
    await carregarTudo(); renderTudo();
    toast(eraEdicao ? 'Produto atualizado!' : 'Produto salvo!');
  }
  function editarProdutoCat(id) {
    var p = state.produtos.find(function (x) { return x.id === id; }); if (!p) return;
    $('prod-cat-id').value = p.id;
    $('prod-cat-nome').value = p.nome || '';
    $('prod-cat-valor').value = moedaInput(p.valor_centavos || 0);
    $('prod-cat-form-titulo').textContent = 'Editar produto';
    $('prod-cat-salvar').textContent = 'Salvar alterações';
    $('prod-cat-cancelar').classList.remove('oculto');
    abrirProdPane('catalogo');
    abrirAba('produtos');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function excluirProdutoCat(id) {
    confirmar('Excluir este produto do cadastro? As vendas já lançadas continuam guardadas.', async function () {
      var r = await gravar(function () { return sb.from('produtos').delete().eq('id', id); });
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo(); toast('Produto excluído.');
    });
  }

  function renderQuinzenas() {
    var f = state.filtroMes;
    function noPeriodo(d) { return !f || mesDe(d) === f; }
    var grupos = {};
    state.agendamentos.forEach(function (a) {
      if (!ehSalao(a.recebimento) || a.pago || a.status === 'Cancelado' || !noPeriodo(a.data)) return;
      var q = quinzenaDe(a.data);
      if (!q) return;
      var g = grupos[q] || (grupos[q] = { total: 0, qtd: 0, vqtd: 0 });
      g.total += (a.valor_liquido != null && a.valor_liquido > 0) ? a.valor_liquido : (a.valor_centavos || 0);
      g.qtd++;
    });
    // Comissões de produtos também entram na quinzena (10% fica com ela).
    state.vendas.forEach(function (v) {
      if (v.pago || !noPeriodo(v.data)) return;
      var q = quinzenaDe(v.data);
      if (!q) return;
      var g = grupos[q] || (grupos[q] = { total: 0, qtd: 0, vqtd: 0 });
      g.total += (v.comissao_centavos || 0);
      g.vqtd++;
    });
    var chaves = Object.keys(grupos).sort().reverse();
    var el = $('lista-quinzenas');
    if (!chaves.length) { el.innerHTML = '<div class="vazio">Nada a receber do salão.</div>'; return; }
    el.innerHTML = chaves.map(function (q) {
      var g = grupos[q];
      var partes = [];
      if (g.qtd) partes.push(g.qtd + ' atendimento' + (g.qtd > 1 ? 's' : ''));
      if (g.vqtd) partes.push(g.vqtd + (g.vqtd > 1 ? ' vendas de produtos' : ' venda de produto'));
      return '<div class="item"><div class="info">' +
        '<div class="nome">' + rotuloQuinzena(q) + '</div>' +
        '<div class="meta">' + partes.join('  •  ') + '  •  a receber <b>' + brl(g.total) + '</b></div>' +
        '</div><div class="acoes"><button class="btn-mini verde" data-receber-quinzena="' + q + '">Receber</button></div></div>';
    }).join('');
  }

  function montarGradeCredito() {
    var g = $('aj-credito-grid');
    if (!g) return;
    g.innerHTML = '';
    (CFG.PARCELAS || [1]).forEach(function (n) {
      var div = document.createElement('div');
      var lab = document.createElement('label');
      lab.setAttribute('for', 'aj-credito-' + n);
      lab.textContent = n === 1 ? '1x (à vista)' : n + 'x';
      var inp = document.createElement('input');
      inp.type = 'text';
      inp.id = 'aj-credito-' + n;
      inp.inputMode = 'decimal';
      inp.placeholder = '0,00';
      div.appendChild(lab);
      div.appendChild(inp);
      g.appendChild(div);
    });
  }

  function renderAjustes() {
    var t = taxasCartao();
    $('aj-debito').value = numFmt(t.debito);
    $('aj-comissao').value = numFmt(comissaoSalao());
    (CFG.PARCELAS || [1]).forEach(function (n) {
      var el = $('aj-credito-' + n);
      if (el) el.value = numFmt(t.credito[n]);
    });
  }

  function renderDatalistPessoas() {
    var dl = $('lista-pessoas');
    if (!dl) return;
    var nomes = state.clientes.map(function (c) { return c.nome || ''; }).filter(Boolean)
      .sort(function (a, b) { return a.localeCompare(b); });
    dl.innerHTML = nomes.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('');
  }

  function renderTudo() {
    sincronizarClienteCombo();
    renderListaProcedimentos();
    renderClientes();
    renderDatalistPessoas();
    renderAgenda();
    renderProdutos();
    renderFinanceiro();
    $('backup-resumo').innerHTML =
      '<div class="meta">Clientes: <b>' + state.clientes.length + '</b></div>' +
      '<div class="meta">Procedimentos: <b>' + state.procedimentos.length + '</b></div>' +
      '<div class="meta">Produtos: <b>' + state.produtos.length + '</b></div>' +
      '<div class="meta">Vendas de produtos: <b>' + state.vendas.length + '</b></div>' +
      '<div class="meta">Atendimentos: <b>' + state.agendamentos.length + '</b></div>' +
      '<div class="meta">Despesas/receitas avulsas: <b>' + state.lancamentos.length + '</b></div>';
  }

  // --------------------------- modo somente leitura ------------------------
  function aplicarModoOffline() {
    var off = !state.online;
    $('aviso-offline').classList.toggle('oculto', !off);
    ['agenda-salvar', 'cliente-salvar', 'proc-salvar', 'venda-salvar', 'prod-cat-salvar', 'fin-salvar', 'aj-salvar', 'btn-exportar', 'btn-exportar-csv'].forEach(function (id) {
      if ($(id)) $(id).disabled = off;
    });
    $('importar-arquivo').disabled = off;
  }

  // --------------------------- snapshot local -----------------------------
  function salvarSnapshot() {
    try {
      localStorage.setItem(SNAP_KEY, JSON.stringify({
        clientes: state.clientes, agendamentos: state.agendamentos,
        lancamentos: state.lancamentos, procedimentos: state.procedimentos,
        produtos: state.produtos, vendas: state.vendas, ajustes: state.ajustes
      }));
    } catch (e) { /* ignora cota */ }
  }
  function carregarSnapshot() {
    try {
      var d = JSON.parse(localStorage.getItem(SNAP_KEY) || '{}');
      state.clientes = d.clientes || [];
      state.agendamentos = d.agendamentos || [];
      state.lancamentos = d.lancamentos || [];
      state.procedimentos = d.procedimentos || [];
      state.produtos = d.produtos || [];
      state.vendas = d.vendas || [];
      if (d.ajustes) state.ajustes = d.ajustes;
    } catch (e) { /* ignora */ }
  }

  // ------------------------------- dados ---------------------------------
  async function carregarTudo() {
    var res = await Promise.all([
      sb.from('clientes').select('*').order('nome', { ascending: true }),
      sb.from('agendamentos').select('*').order('data', { ascending: true }).order('horario', { ascending: true }),
      sb.from('lancamentos').select('*').order('data', { ascending: false }),
      sb.from('procedimentos').select('*').order('nome', { ascending: true }),
      // Produtos/vendas podem ainda não existir (antes de rodar o SQL). Não
      // deixamos isso derrubar o app: se a tabela não existir, fica vazio.
      sb.from('produtos').select('*').order('nome', { ascending: true }),
      sb.from('vendas').select('*').order('data', { ascending: false })
    ]);
    var erro = res.slice(0, 4).find(function (r) { return r.error; });
    if (erro) throw erro.error;
    state.clientes = res[0].data || [];
    state.agendamentos = res[1].data || [];
    state.lancamentos = res[2].data || [];
    state.procedimentos = res[3].data || [];
    state.produtos = (!res[4].error && res[4].data) ? res[4].data : [];
    state.vendas = (!res[5].error && res[5].data) ? res[5].data : [];
    if (!state.procedimentos.length && state.online) await semearProcedimentos();
    await carregarAjustes();
    salvarSnapshot();
  }

  // Primeira vez: cria os procedimentos sugeridos (sem valor/tempo) para ela editar.
  async function semearProcedimentos() {
    var seeds = (CFG.PROCEDIMENTOS || []).map(function (n) {
      return { nome: n, valor_centavos: 0, duracao_min: 0 };
    });
    if (!seeds.length) return;
    try {
      await sb.from('procedimentos').insert(seeds);
      var r = await sb.from('procedimentos').select('*').order('nome', { ascending: true });
      if (r.data) state.procedimentos = r.data;
      toast('Cadastre valor e tempo dos procedimentos na aba Procedimentos.', 4200);
    } catch (e) { /* ignora */ }
  }

  async function carregarAjustes() {
    var base = { taxas_cartao: Object.assign({}, CFG.TAXAS_CARTAO || {}) };
    try {
      var r = await sb.from('ajustes').select('*');
      if (r.error) throw r.error;
      if (r.data && r.data.length) { state.ajustes = r.data[0]; return; }
      var def = Object.assign({ user_id: usuario && usuario.id }, base);
      var ins = await sb.from('ajustes').insert(def).select();
      state.ajustes = (ins && ins.data && ins.data[0]) || def;
    } catch (e) {
      if (!state.ajustes) state.ajustes = base;
    }
  }

  // ------------------------------ clientes --------------------------------
  function limparFormCliente() {
    $('cliente-id').value = '';
    $('form-cliente').reset();
    $('cliente-form-titulo').textContent = 'Nova cliente';
    $('cliente-salvar').textContent = 'Salvar cliente';
    $('cliente-cancelar').classList.add('oculto');
  }
  async function salvarCliente(ev) {
    ev.preventDefault();
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    var id = $('cliente-id').value;
    var dados = {
      nome: $('cliente-nome').value.trim(),
      telefone: $('cliente-telefone').value.trim(),
      instagram: $('cliente-instagram').value.trim(),
      obs: $('cliente-obs').value.trim()
    };
    var r = await gravar(function () {
      return id ? sb.from('clientes').update(dados).eq('id', id)
                : sb.from('clientes').insert(dados);
    });
    if (r.error) return toast('Erro ao salvar: ' + r.error.message);
    limparFormCliente();
    await carregarTudo();
    renderTudo();
    toast(id ? 'Cliente atualizada!' : 'Cliente salva!');
  }

  // ---------------------------- procedimentos ------------------------------
  function limparFormProcedimento() {
    $('proc-id').value = '';
    $('form-procedimento').reset();
    $('proc-form-titulo').textContent = 'Novo procedimento';
    $('proc-salvar').textContent = 'Salvar procedimento';
    $('proc-cancelar').classList.add('oculto');
  }
  async function salvarProcedimento(ev) {
    ev.preventDefault();
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    var id = $('proc-id').value;
    var dados = {
      nome: $('proc-nome').value.trim(),
      valor_centavos: parseMoeda($('proc-valor').value),
      duracao_min: parseInt($('proc-duracao').value || '0', 10) || 0
    };
    var r = await gravar(function () {
      return id ? sb.from('procedimentos').update(dados).eq('id', id)
                : sb.from('procedimentos').insert(dados);
    });
    if (r.error) return toast('Erro ao salvar: ' + r.error.message);
    limparFormProcedimento();
    await carregarTudo();
    renderTudo();
    toast(id ? 'Procedimento atualizado!' : 'Procedimento salvo!');
  }

  // --------------------------- agenda / atendimento -----------------------
  function toggleParcelas() {
    var ehC = ehCredito($('agenda-forma').value);
    $('campo-parcelas').classList.toggle('oculto', !ehC);
  }
  function valorComDesconto() {
    var base = parseMoeda($('agenda-valor').value);
    var pct = Math.max(0, Math.min(100, parseNum($('agenda-desconto').value)));
    var desc = Math.round(base * pct / 100);
    return { base: base, pct: pct, desconto: desc, final: base - desc };
  }
  // Junta desconto + taxa do cartão (ou comissão do salão) num só lugar.
  function calcularRepasse() {
    var v = valorComDesconto();
    var para = ehSalao($('agenda-recebimento').value);
    var forma = $('agenda-forma').value;
    var parcelas = ehCredito(forma) ? parseInt($('agenda-parcelas').value || '1', 10) : 1;
    var comissaoPct = para ? comissaoSalao() : 0;
    var comissao = Math.round(v.final * comissaoPct / 100);
    var tx = (!para && ehCartao(forma)) ? calcularTaxa(forma, parcelas, v.final) : { pct: 0, taxa: 0, liquido: v.final };
    return { v: v, para: para, comissaoPct: comissaoPct, comissao: comissao, tx: tx, liquido: v.final - comissao - tx.taxa };
  }
  function atualizarTaxaInfo() {
    var partes = [];
    if (state.itensAgenda.length) {
      var nomes = state.itensAgenda.map(function (i) { return esc(nomeItemTxt(i)); }).join(' + ');
      var dur = 0;
      state.itensAgenda.forEach(function (i) { var p = procedimentoPor(i.nome); if (p && p.duracao_min) dur += p.duracao_min * (i.qtd || 1); });
      partes.push('<b>' + nomes + '</b>' + (dur ? ' &bull; ' + durFmt(dur) : ''));
    }
    var v = valorComDesconto();
    if (v.pct > 0) partes.push('Desconto ' + numFmt(v.pct) + '% = ' + brl(v.desconto) + ' &bull; total <b>' + brl(v.final) + '</b>');
    var r = calcularRepasse();
    if (r.v.final > 0) {
      if (r.para) {
        partes.push('Salão fica ' + numFmt(r.comissaoPct) + '% = ' + brl(r.comissao) + ' &bull; você recebe <b>' + brl(r.liquido) + '</b>');
      } else if (ehCartao($('agenda-forma').value)) {
        partes.push('Taxa ' + numFmt(r.tx.pct) + '% = ' + brl(r.tx.taxa) + ' &bull; você recebe <b>' + brl(r.liquido) + '</b>');
      } else {
        partes.push('Você recebe <b>' + brl(r.liquido) + '</b>');
      }
    }
    var box = $('agenda-taxa');
    if (!partes.length) { box.classList.add('oculto'); box.innerHTML = ''; return; }
    box.classList.remove('oculto');
    box.innerHTML = partes.join('<br>');
  }

  function limparFormAgenda() {
    $('agenda-id').value = '';
    $('form-agenda').reset();
    limparClienteBusca();
    limparProcedimentoBusca();
    state.itensAgenda = [];
    renderItensAgenda();
    $('agenda-situacao').value = 'Agendado';
    $('agenda-forma').value = 'Pix';
    $('agenda-recebimento').value = 'Direto';
    $('agenda-parcelas').value = '1';
    // Já deixa a data no dia que ela está vendo (facilita agendar para o dia 24).
    $('agenda-data').value = diaSelecionado() || hojeISO();
    $('agenda-form-titulo').textContent = 'Novo atendimento';
    $('agenda-salvar').textContent = 'Adicionar à agenda';
    $('agenda-cancelar').classList.add('oculto');
    toggleParcelas();
    atualizarTaxaInfo();
  }
  async function salvarAgenda(ev) {
    ev.preventDefault();
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    var id = $('agenda-id').value;
    var clienteId = $('agenda-cliente').value;
    var cliente = clienteId ? clientePorId(clienteId) : null;
    var nomeDigitado = $('agenda-cliente-busca').value.trim();
    if (!cliente && !nomeDigitado) return toast('Escolha ou digite a cliente.');
    var itens = state.itensAgenda.slice();
    if (!itens.length) {
      var texto = $('agenda-procedimento-busca').value.trim();
      if (!texto) return toast('Adicione pelo menos um procedimento.');
      itens = [{ nome: texto, valor_centavos: parseMoeda($('agenda-valor').value), qtd: 1 }];
    }
    var proc = itens.map(nomeItemTxt).join(' + ');
    var rep = calcularRepasse();
    var v = rep.v;
    var forma = $('agenda-forma').value;
    var parcelas = ehCredito(forma) ? parseInt($('agenda-parcelas').value || '1', 10) : 1;
    var dados = {
      cliente_id: cliente ? cliente.id : null,
      cliente_nome: cliente ? cliente.nome : nomeDigitado,
      procedimento: proc,
      itens: itens,
      data: $('agenda-data').value || null,
      horario: $('agenda-horario').value || '',
      valor_centavos: v.final,
      valor_bruto_centavos: v.base,
      desconto_pct: v.pct,
      desconto_centavos: v.desconto,
      forma_pagamento: forma,
      parcelas: parcelas,
      recebimento: rep.para ? 'Salão' : 'Direto',
      comissao_pct: rep.comissaoPct,
      comissao_centavos: rep.comissao,
      taxa_pct: rep.tx.pct,
      taxa_centavos: rep.tx.taxa,
      valor_liquido: rep.liquido,
      pago: $('agenda-pago').checked,
      status: $('agenda-situacao').value,
      obs: $('agenda-obs').value.trim()
    };
    var r = await gravar(function () {
      return id ? sb.from('agendamentos').update(dados).eq('id', id)
                : sb.from('agendamentos').insert(dados);
    });
    if (r.error && (r.error.code === '42703' || /itens/i.test(r.error.message || ''))) {
      // Banco ainda sem a coluna "itens" (rode o SQL para ativar os vários
      // procedimentos). Para não travar o salvamento, grava sem essa coluna —
      // os nomes continuam guardados juntos no campo "procedimento".
      var alt = {};
      for (var k in dados) { if (k !== 'itens') alt[k] = dados[k]; }
      r = await gravar(function () {
        return id ? sb.from('agendamentos').update(alt).eq('id', id)
                  : sb.from('agendamentos').insert(alt);
      });
      if (!r.error) toast('Salvo. Rode o SQL no Supabase para guardar os vários procedimentos.');
    }
    if (r.error) return toast('Erro ao salvar: ' + r.error.message);
    limparFormAgenda();
    await carregarTudo();
    // Mostra o atendimento salvo logo na aba e no dia certos.
    if (state.filtroAgenda !== 'todos') state.filtroAgenda = (dados.status === 'Atendido') ? 'atendidos' : 'agendados';
    state.diaAgenda = dados.data || hojeISO();
    renderTudo();
    toast(id ? 'Atendimento atualizado!' : 'Atendimento salvo!');
  }
  function pagarAgenda(id) {
    if (!state.online) return toast('Sem internet.');
    var a = state.agendamentos.find(function (x) { return x.id === id; }); if (!a) return;
    var dados = { pago: true, status: 'Atendido', recebido_em: hojeISO() };
    if (ehSalao(a.recebimento)) {
      var pct = numero(a.comissao_pct, comissaoSalao());
      dados.comissao_pct = pct;
      dados.comissao_centavos = Math.round((a.valor_centavos || 0) * pct / 100);
      dados.taxa_pct = 0; dados.taxa_centavos = 0;
      dados.valor_liquido = (a.valor_centavos || 0) - dados.comissao_centavos;
    } else {
      var parcelas = ehCredito(a.forma_pagamento) ? (a.parcelas || 1) : 1;
      var tx = calcularTaxa(a.forma_pagamento || 'Pix', parcelas, a.valor_centavos || 0);
      dados.taxa_pct = tx.pct; dados.taxa_centavos = tx.taxa; dados.valor_liquido = tx.liquido;
      dados.comissao_pct = 0; dados.comissao_centavos = 0;
    }
    gravar(function () { return sb.from('agendamentos').update(dados).eq('id', id); }).then(async function (r) {
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo();
      toast('Recebido! ' + brl(dados.valor_liquido) + (dados.taxa_centavos > 0 ? ' (taxa ' + brl(dados.taxa_centavos) + ')' : ''));
    });
  }
  function receberQuinzena(q) {
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    var ids = state.agendamentos.filter(function (a) {
      return ehSalao(a.recebimento) && !a.pago && a.status !== 'Cancelado' && quinzenaDe(a.data) === q;
    }).map(function (a) { return a.id; });
    var vIds = state.vendas.filter(function (v) {
      return !v.pago && quinzenaDe(v.data) === q;
    }).map(function (v) { return v.id; });
    if (!ids.length && !vIds.length) return;
    confirmar('Confirmar que o salão já pagou a ' + rotuloQuinzena(q) + '?', async function () {
      for (var i = 0; i < ids.length; i++) {
        var r = await gravar(function () { return sb.from('agendamentos').update({ pago: true, status: 'Atendido', recebido_em: hojeISO() }).eq('id', ids[i]); });
        if (r.error) return toast('Erro: ' + r.error.message);
      }
      for (var j = 0; j < vIds.length; j++) {
        var rv = await gravar(function () { return sb.from('vendas').update({ pago: true, recebido_em: hojeISO() }).eq('id', vIds[j]); });
        if (rv.error) return toast('Erro: ' + rv.error.message);
      }
      await carregarTudo(); renderTudo();
      toast('Quinzena recebida!');
    });
  }

  // ---------------------------- despesas ----------------------------------
  function limparFormFin() {
    $('fin-id').value = '';
    $('form-fin').reset();
    $('fin-data').value = hojeISO();
    $('fin-tipo').value = 'Despesa';
    atualizarCategoriasFin();
    $('fin-form-titulo').textContent = 'Nova despesa';
    $('fin-salvar').textContent = 'Salvar';
    $('fin-cancelar').classList.add('oculto');
  }
  async function salvarFin(ev) {
    ev.preventDefault();
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    var id = $('fin-id').value;
    var dados = {
      data: $('fin-data').value || null,
      tipo: $('fin-tipo').value,
      categoria: $('fin-categoria').value,
      descricao: $('fin-descricao').value.trim(),
      profissional: $('fin-profissional').value,
      forma_pagamento: $('fin-forma').value,
      valor_previsto: parseMoeda($('fin-previsto').value),
      valor_realizado: parseMoeda($('fin-realizado').value),
      status: $('fin-status').value,
      obs: $('fin-obs').value.trim()
    };
    var r = await gravar(function () {
      return id ? sb.from('lancamentos').update(dados).eq('id', id)
                : sb.from('lancamentos').insert(dados);
    });
    if (r.error) return toast('Erro ao salvar: ' + r.error.message);
    limparFormFin();
    await carregarTudo();
    renderTudo();
    toast(id ? 'Lançamento atualizado!' : 'Lançamento salvo!');
  }
  function pagarFin(id) {
    if (!state.online) return toast('Sem internet.');
    var l = state.lancamentos.find(function (x) { return x.id === id; }); if (!l) return;
    var dados = { status: 'Pago', valor_realizado: l.valor_realizado || l.valor_previsto || 0 };
    gravar(function () { return sb.from('lancamentos').update(dados).eq('id', id); }).then(async function (r) {
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo(); toast('Marcado como pago.');
    });
  }

  // ------------------------------ ajustes ----------------------------------
  async function salvarTaxas() {
    if (!state.online) return toast('Sem internet — não foi possível salvar.');
    var credito = {};
    (CFG.PARCELAS || [1]).forEach(function (n) {
      var el = $('aj-credito-' + n);
      credito[n] = el ? parseNum(el.value) : 0;
    });
    var taxas = { debito: parseNum($('aj-debito').value), credito: credito };
    var comissao = parseNum($('aj-comissao').value);
    var r = await gravar(function () { return sb.from('ajustes').upsert({ user_id: usuario && usuario.id, taxas_cartao: taxas, comissao_salao: comissao }); });
    if (r.error) return toast('Erro ao salvar: ' + r.error.message);
    state.ajustes = Object.assign({}, state.ajustes, { taxas_cartao: taxas, comissao_salao: comissao });
    renderAjustes(); atualizarTaxaInfo();
    toast('Taxas salvas!');
  }

  // ------------------------------- backup ---------------------------------
  function baixar(nome, conteudo, tipo) {
    var blob = new Blob([conteudo], { type: tipo || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = nome;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function exportarJSON() {
    var pacote = { app: CFG.APP_NOME || 'Clinica', versao: 4, geradoEm: new Date().toISOString(),
      clientes: state.clientes, procedimentos: state.procedimentos, produtos: state.produtos,
      agendamentos: state.agendamentos, vendas: state.vendas, lancamentos: state.lancamentos, ajustes: state.ajustes };
    baixar('backup-malena-' + hojeISO() + '.json', JSON.stringify(pacote, null, 2));
    toast('Backup exportado!');
  }
  function exportarCSV() {
    var linhas = [['origem', 'data', 'cliente', 'descricao', 'categoria', 'forma', 'bruto', 'taxa', 'liquido', 'status']];
    state.agendamentos.forEach(function (a) {
      linhas.push(['Atendimento', a.data || '', a.cliente_nome || '', a.procedimento || '', '', a.forma_pagamento || '',
        ((a.valor_centavos || 0) / 100).toFixed(2).replace('.', ','), ((a.taxa_centavos || 0) / 100).toFixed(2).replace('.', ','),
        ((a.valor_liquido || 0) / 100).toFixed(2).replace('.', ','), a.pago ? 'Pago' : (a.status || '')]);
    });
    state.lancamentos.forEach(function (l) {
      linhas.push([l.tipo || '', l.data || '', '', l.descricao || '', l.categoria || '', l.forma_pagamento || '',
        ((l.valor_previsto || 0) / 100).toFixed(2).replace('.', ','), '', ((l.valor_realizado || 0) / 100).toFixed(2).replace('.', ','), l.status || '']);
    });
    state.vendas.forEach(function (v) {
      linhas.push(['Venda de produto', v.data || '', v.cliente_nome || '', nomesVendaTxt(v) || v.produto_nome || '', 'Produto', '',
        ((v.valor_centavos || 0) / 100).toFixed(2).replace('.', ','), '', ((v.comissao_centavos || 0) / 100).toFixed(2).replace('.', ','), v.pago ? 'Pago' : 'A receber']);
    });
    var csv = linhas.map(function (c) { return c.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n');
    baixar('financeiro-malena-' + hojeISO() + '.csv', '\ufeff' + csv, 'text/csv');
    toast('CSV exportado!');
  }
  async function importarJSON(arquivo) {
    if (!state.online) return toast('Sem internet — não foi possível importar.');
    var texto = await arquivo.text();
    var d;
    try { d = JSON.parse(texto); } catch (e) { return toast('Arquivo inválido.'); }
    confirmar('Importar este backup? Os registros serão adicionados/atualizados na nuvem.', async function () {
      try {
        if ((d.clientes || []).length) { var r1 = await gravar(function () { return sb.from('clientes').upsert(d.clientes); }); if (r1.error) throw r1.error; }
        if ((d.procedimentos || []).length) { var rp = await gravar(function () { return sb.from('procedimentos').upsert(d.procedimentos); }); if (rp.error) throw rp.error; }
        if ((d.agendamentos || []).length) {
          var r2 = await gravar(function () { return sb.from('agendamentos').upsert(d.agendamentos); });
          if (r2.error && (r2.error.code === '42703' || /itens/i.test(r2.error.message || ''))) {
            // Banco ainda sem a coluna "itens": importa sem ela.
            var semItens = d.agendamentos.map(function (a) { var c = {}; for (var k in a) { if (k !== 'itens') c[k] = a[k]; } return c; });
            r2 = await gravar(function () { return sb.from('agendamentos').upsert(semItens); });
          }
          if (r2.error) throw r2.error;
        }
        if ((d.lancamentos || []).length) { var r3 = await gravar(function () { return sb.from('lancamentos').upsert(d.lancamentos); }); if (r3.error) throw r3.error; }
        // Produtos/vendas: só importa se as tabelas existirem (senão ignora).
        if ((d.produtos || []).length) { var rpr = await gravar(function () { return sb.from('produtos').upsert(d.produtos); }); if (rpr.error && rpr.error.code !== '42P01') throw rpr.error; }
        if ((d.vendas || []).length) { var rvd = await gravar(function () { return sb.from('vendas').upsert(d.vendas); }); if (rvd.error && rvd.error.code !== '42P01') throw rvd.error; }
        if (d.ajustes) { var r4 = await gravar(function () { return sb.from('ajustes').upsert(d.ajustes); }); if (r4.error) throw r4.error; }
        await carregarTudo(); renderTudo(); renderAjustes();
        toast('Backup importado!');
      } catch (e) { toast('Erro ao importar: ' + e.message); }
    });
  }

  // ------------------------------- eventos --------------------------------
  function abrirAba(nome) {
    var b = document.querySelector('.aba[data-tab="' + nome + '"]');
    if (!b) return;
    document.querySelectorAll('.aba').forEach(function (x) { x.classList.remove('ativa'); });
    b.classList.add('ativa');
    ['agenda', 'clientes', 'procedimentos', 'produtos', 'financeiro', 'ajustes', 'backup'].forEach(function (t) {
      if ($('tab-' + t)) $('tab-' + t).classList.toggle('oculto', t !== nome);
    });
  }

  function ligarEventos() {
    document.querySelectorAll('.aba').forEach(function (b) {
      b.onclick = function () { abrirAba(b.dataset.tab); };
    });

    $('form-cliente').onsubmit = salvarCliente;
    $('cliente-cancelar').onclick = limparFormCliente;
    $('cliente-busca').oninput = renderClientes;

    $('form-procedimento').onsubmit = salvarProcedimento;
    $('proc-cancelar').onclick = limparFormProcedimento;

    // produtos / vendas
    if ($('form-venda')) $('form-venda').onsubmit = salvarVenda;
    if ($('venda-cancelar')) $('venda-cancelar').onclick = limparFormVenda;
    if ($('venda-busca')) $('venda-busca').oninput = renderVendasMes;
    if ($('form-prod-cat')) $('form-prod-cat').onsubmit = salvarProdutoCat;
    if ($('prod-cat-cancelar')) $('prod-cat-cancelar').onclick = limparFormProdutoCat;
    if ($('prod-mes')) $('prod-mes').onchange = function () { state.mesProdutos = $('prod-mes').value; renderProdutos(); };
    if ($('prod-mes-ant')) $('prod-mes-ant').onclick = function () { prodIrMes(-1); };
    if ($('prod-mes-prox')) $('prod-mes-prox').onclick = function () { prodIrMes(1); };
    if ($('prod-filtro')) $('prod-filtro').addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-prod-pane]');
      if (b) abrirProdPane(b.dataset.prodPane);
    });

    $('form-agenda').onsubmit = salvarAgenda;
    $('agenda-cancelar').onclick = limparFormAgenda;
    $('agenda-busca').oninput = renderAgenda;
    $('agenda-forma').onchange = function () { toggleParcelas(); atualizarTaxaInfo(); };
    $('agenda-parcelas').onchange = atualizarTaxaInfo;
    $('agenda-valor').oninput = atualizarTaxaInfo;
    $('agenda-desconto').oninput = atualizarTaxaInfo;
    $('agenda-recebimento').onchange = atualizarTaxaInfo;

    // Navegação por dia na agenda.
    if ($('agenda-dia')) $('agenda-dia').onchange = function () { state.diaAgenda = $('agenda-dia').value || ''; renderAgenda(); };
    if ($('agenda-dia-ant')) $('agenda-dia-ant').onclick = function () { state.diaAgenda = maisDias(diaSelecionado() || hojeISO(), -1); renderAgenda(); };
    if ($('agenda-dia-prox')) $('agenda-dia-prox').onclick = function () { state.diaAgenda = maisDias(diaSelecionado() || hojeISO(), 1); renderAgenda(); };
    if ($('agenda-dia-hoje')) $('agenda-dia-hoje').onclick = function () { state.diaAgenda = hojeISO(); renderAgenda(); };
    if ($('agenda-dia-amanha')) $('agenda-dia-amanha').onclick = function () { state.diaAgenda = maisDias(hojeISO(), 1); renderAgenda(); };
    if ($('agenda-dia-todos')) $('agenda-dia-todos').onclick = function () { state.diaAgenda = ''; renderAgenda(); };

    $('form-fin').onsubmit = salvarFin;
    $('fin-cancelar').onclick = limparFormFin;
    $('fin-tipo').onchange = atualizarCategoriasFin;

    $('fin-mes').onchange = function () { state.filtroMes = $('fin-mes').value; renderFinanceiro(); };
    if ($('fin-mes-ant')) $('fin-mes-ant').onclick = function () { finIrMes(-1); };
    if ($('fin-mes-prox')) $('fin-mes-prox').onclick = function () { finIrMes(1); };
    if ($('fin-fechar-btn')) $('fin-fechar-btn').onclick = function () {
      if (!state.filtroMes) { state.filtroMes = mesDe(hojeISO()); renderFinanceiro(); }
      var c = $('fin-fechamento');
      if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    if ($('fin-fech-proximo')) $('fin-fech-proximo').onclick = function () { finIrMes(1); };
    if ($('fin-fech-imprimir')) $('fin-fech-imprimir').onclick = imprimirResumoMes;

    $('aj-salvar').onclick = salvarTaxas;

    $('btn-exportar').onclick = exportarJSON;
    $('btn-exportar-csv').onclick = exportarCSV;
    $('importar-arquivo').onchange = function (e) { if (e.target.files[0]) importarJSON(e.target.files[0]); e.target.value = ''; };

    $('btn-atualizar').onclick = async function () {
      try {
        await comTempoLimite(carregarTudo(), 15000);
        if (!state.online) { state.online = true; aplicarModoOffline(); }
        renderTudo(); renderAjustes();
        toast('Dados atualizados!');
      } catch (e) {
        toast(state.online ? ('Erro ao atualizar: ' + e.message) : 'Sem conexão com a nuvem. Tente de novo em instantes.');
      }
    };
    $('btn-sair').onclick = function () {
      confirmar('Sair da conta?', async function () { await sb.auth.signOut(); });
    };

    document.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!(t instanceof HTMLElement)) return;
      var d;
      var sub = t.closest && t.closest('[data-filtro-agenda]');
      if (sub) { state.filtroAgenda = sub.getAttribute('data-filtro-agenda'); renderAgenda(); return; }
      var subR = t.closest && t.closest('[data-filtro-receb]');
      if (subR) { state.filtroReceb = subR.getAttribute('data-filtro-receb'); renderFinanceiro(); return; }
      if ((d = t.dataset.cliente)) selecionarCliente(d);
      else if ((d = t.dataset.procedimento)) adicionarItem(d);
      else if ((d = t.dataset.editarCliente)) editarCliente(d);
      else if ((d = t.dataset.excluirCliente)) excluirCliente(d);
      else if ((d = t.dataset.editarProcedimento)) editarProcedimento(d);
      else if ((d = t.dataset.excluirProcedimento)) excluirProcedimento(d);
      else if ((d = t.dataset.editarAgenda)) editarAgenda(d);
      else if ((d = t.dataset.excluirAgenda)) excluirAgenda(d);
      else if ((d = t.dataset.pagarAgenda)) pagarAgenda(d);
      else if ((d = t.dataset.receberQuinzena)) receberQuinzena(d);
      else if ((d = t.dataset.editarFin)) editarFin(d);
      else if ((d = t.dataset.excluirFin)) excluirFin(d);
      else if ((d = t.dataset.pagarFin)) pagarFin(d);
      else if ((d = t.dataset.editarVenda)) editarVenda(d);
      else if ((d = t.dataset.excluirVenda)) excluirVenda(d);
      else if ((d = t.dataset.receberVenda)) marcarVendaPaga(d, true);
      else if ((d = t.dataset.editarCat)) editarProdutoCat(d);
      else if ((d = t.dataset.excluirCat)) excluirProdutoCat(d);
    });

    window.addEventListener('online', function () {
      state.online = true; aplicarModoOffline(); toast('Conectado!');
      if (state.pronto) carregarTudo().then(function () { renderTudo(); renderAjustes(); }).catch(function () {});
    });
    window.addEventListener('offline', function () { state.online = false; aplicarModoOffline(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || !state.pronto) return;
      // Sempre tenta buscar de novo ao voltar para o app: se a nuvem voltou
      // (ex.: projeto reativado), ele se reconecta sozinho.
      comTempoLimite(carregarTudo(), 15000).then(function () {
        if (!state.online) { state.online = true; aplicarModoOffline(); toast('Conectado!'); }
        renderTudo(); renderAjustes();
      }).catch(function () {});
    });
  }

  function editarCliente(id) {
    var c = state.clientes.find(function (x) { return x.id === id; }); if (!c) return;
    $('cliente-id').value = c.id;
    $('cliente-nome').value = c.nome || '';
    $('cliente-telefone').value = c.telefone || '';
    $('cliente-instagram').value = c.instagram || '';
    $('cliente-obs').value = c.obs || '';
    $('cliente-form-titulo').textContent = 'Editar cliente';
    $('cliente-salvar').textContent = 'Atualizar cliente';
    $('cliente-cancelar').classList.remove('oculto');
    abrirAba('clientes');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function excluirCliente(id) {
    if (!state.online) return toast('Sem internet.');
    confirmar('Excluir esta cliente?', async function () {
      var r = await sb.from('clientes').delete().eq('id', id);
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo(); toast('Cliente excluída.');
    });
  }
  function editarProcedimento(id) {
    var p = state.procedimentos.find(function (x) { return x.id === id; }); if (!p) return;
    $('proc-id').value = p.id;
    $('proc-nome').value = p.nome || '';
    $('proc-valor').value = moedaInput(p.valor_centavos);
    $('proc-duracao').value = p.duracao_min || '';
    $('proc-form-titulo').textContent = 'Editar procedimento';
    $('proc-salvar').textContent = 'Atualizar procedimento';
    $('proc-cancelar').classList.remove('oculto');
    abrirAba('procedimentos');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function excluirProcedimento(id) {
    if (!state.online) return toast('Sem internet.');
    confirmar('Excluir este procedimento?', async function () {
      var r = await sb.from('procedimentos').delete().eq('id', id);
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo(); toast('Procedimento excluído.');
    });
  }
  function editarAgenda(id) {
    var a = state.agendamentos.find(function (x) { return x.id === id; }); if (!a) return;
    $('agenda-id').value = a.id;
    var cli = a.cliente_id ? clientePorId(a.cliente_id) : null;
    $('agenda-cliente').value = cli ? cli.id : '';
    $('agenda-cliente-busca').value = cli ? (cli.nome || '') : (a.cliente_nome || '');
    state.itensAgenda = itensDe(a).map(function (i) { return { nome: i.nome || '', valor_centavos: i.valor_centavos || 0, pessoa: i.pessoa || '', qtd: i.qtd || 1 }; });
    $('agenda-procedimento').value = '';
    $('agenda-procedimento-busca').value = '';
    renderItensAgenda();
    $('agenda-data').value = (a.data || '').substring(0, 10);
    $('agenda-horario').value = (a.horario || '').substring(0, 5);
    $('agenda-valor').value = moedaInput(a.valor_bruto_centavos || a.valor_centavos);
    $('agenda-desconto').value = a.desconto_pct ? numFmt(a.desconto_pct) : '';
    $('agenda-recebimento').value = ehSalao(a.recebimento) ? 'Salão' : 'Direto';
    $('agenda-forma').value = a.forma_pagamento || 'Pix';
    $('agenda-parcelas').value = String(a.parcelas || 1);
    $('agenda-situacao').value = a.status || 'Agendado';
    $('agenda-pago').checked = !!a.pago;
    $('agenda-obs').value = a.obs || '';
    $('agenda-form-titulo').textContent = 'Editar atendimento';
    $('agenda-salvar').textContent = 'Atualizar atendimento';
    $('agenda-cancelar').classList.remove('oculto');
    toggleParcelas(); atualizarTaxaInfo();
    abrirAba('agenda');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function excluirAgenda(id) {
    if (!state.online) return toast('Sem internet.');
    confirmar('Excluir este atendimento?', async function () {
      var r = await sb.from('agendamentos').delete().eq('id', id);
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo(); toast('Atendimento excluído.');
    });
  }
  function editarFin(id) {
    var l = state.lancamentos.find(function (x) { return x.id === id; }); if (!l) return;
    $('fin-id').value = l.id;
    $('fin-tipo').value = l.tipo || 'Despesa';
    atualizarCategoriasFin();
    $('fin-categoria').value = l.categoria || '';
    $('fin-data').value = (l.data || '').substring(0, 10);
    $('fin-profissional').value = l.profissional || '';
    $('fin-forma').value = l.forma_pagamento || '';
    $('fin-status').value = l.status || 'Pendente';
    $('fin-previsto').value = moedaInput(l.valor_previsto);
    $('fin-realizado').value = moedaInput(l.valor_realizado);
    $('fin-descricao').value = l.descricao || '';
    $('fin-obs').value = l.obs || '';
    $('fin-form-titulo').textContent = 'Editar lançamento';
    $('fin-salvar').textContent = 'Atualizar';
    $('fin-cancelar').classList.remove('oculto');
    abrirAba('financeiro');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function excluirFin(id) {
    if (!state.online) return toast('Sem internet.');
    confirmar('Excluir este lançamento?', async function () {
      var r = await sb.from('lancamentos').delete().eq('id', id);
      if (r.error) return toast('Erro: ' + r.error.message);
      await carregarTudo(); renderTudo(); toast('Lançamento excluído.');
    });
  }

  // --------------------- nuvem fora do ar / última sessão ------------------
  // Chave onde o supabase-js guarda a sessão (sb-<projeto>-auth-token).
  function sessaoSalva() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || !/^sb-.*-auth-token$/.test(k)) continue;
        var d = JSON.parse(localStorage.getItem(k) || '{}');
        var u = d && (d.user || (d.currentSession && d.currentSession.user));
        if (u && u.email) return u;
      }
    } catch (e) { /* ignora */ }
    return null;
  }

  function temSnapshot() {
    try {
      var d = JSON.parse(localStorage.getItem(SNAP_KEY) || '{}');
      return !!(d && ((d.clientes || []).length || (d.agendamentos || []).length ||
        (d.procedimentos || []).length || (d.lancamentos || []).length));
    } catch (e) { return false; }
  }

  // Entra mostrando o que já está salvo no aparelho, sem depender da nuvem.
  // Evita a tela em branco quando o servidor não responde (ex.: projeto pausado).
  async function entrarSemNuvem() {
    usuario = sessaoSalva();
    if (!usuario || !temSnapshot()) { mostrarTela('tela-nuvem'); return; }
    state.online = false;
    $('app-usuario').textContent = usuario.email || '';
    mostrarTela('tela-app');
    carregarSnapshot();
    renderTudo();
    renderAjustes();
    limparFormAgenda();
    state.pronto = true;
    aplicarModoOffline();
    toast('Sem conexão com a nuvem — mostrando os últimos dados salvos. Toque em "Atualizar" quando voltar.', 6500);
  }

  function ligarTelaNuvem() {
    var b = $('nuvem-tentar');
    if (b) b.onclick = function () { b.disabled = true; b.textContent = 'Tentando...'; location.reload(); };
  }

  // -------------------------------- login ---------------------------------
  function ligarLogin() {
    // Lembra o e-mail do último acesso (guardado só no aparelho, nunca no site).
    try { var lembrado = localStorage.getItem('mm_email'); if (lembrado) $('login-email').value = lembrado; } catch (e) {}
    $('form-login').onsubmit = async function (ev) {
      ev.preventDefault();
      var msg = $('login-msg'); msg.classList.add('oculto');
      var email = $('login-email').value.trim();
      var btn = $('login-entrar'); btn.disabled = true; btn.textContent = 'Entrando...';
      var r = await sb.auth.signInWithPassword({ email: email, password: $('login-senha').value });
      btn.disabled = false; btn.textContent = 'Entrar';
      if (r.error) { msg.textContent = 'Não foi possível entrar: ' + r.error.message; msg.classList.remove('oculto'); }
      else { try { localStorage.setItem('mm_email', email); } catch (e) {} }
    };
  }

  async function aoEntrar(sessao) {
    usuario = sessao && sessao.user ? sessao.user : null;
    if (!usuario) { mostrarTela('tela-login'); return; }
    $('app-usuario').textContent = usuario.email || '';
    mostrarTela('tela-app');
    carregarSnapshot(); renderTudo();
    if (state.online) {
      try { await comTempoLimite(carregarTudo(), 15000); renderTudo(); } catch (e) { toast('Erro ao carregar: ' + e.message); }
    }
    renderAjustes();
    limparFormAgenda();
    state.pronto = true;
    aplicarModoOffline();
  }

  // ------------------------------ modo prévia ------------------------------
  // Ativado com ?demo na URL (ou window.FORCAR_DEMO): dados de exemplo, sem nuvem.
  function criarDemo() {
    var ajustes = {
      id: 'aj1', user_id: 'u1',
      taxas_cartao: { debito: 1.99, credito: { 1: 3.99, 2: 5.49, 3: 6.99 } },
      comissao_salao: 30
    };
    var dados = {
      procedimentos: [
        { id: 'p1', nome: 'Alongamento em gel', valor_centavos: 18000, duracao_min: 120 },
        { id: 'p2', nome: 'Alongamento acrílico', valor_centavos: 20000, duracao_min: 150 },
        { id: 'p3', nome: 'Manutenção de alongamento', valor_centavos: 9000, duracao_min: 75 },
        { id: 'p4', nome: 'Banho de gel', valor_centavos: 10000, duracao_min: 60 },
        { id: 'p5', nome: 'Blindagem', valor_centavos: 8000, duracao_min: 60 },
        { id: 'p6', nome: 'Esmaltação em gel', valor_centavos: 6000, duracao_min: 45 },
        { id: 'p7', nome: 'Francesinha', valor_centavos: 5000, duracao_min: 40 },
        { id: 'p8', nome: 'Decoração / nail art', valor_centavos: 3000, duracao_min: 20 },
        { id: 'p9', nome: 'Manicure simples', valor_centavos: 4000, duracao_min: 40 },
        { id: 'p10', nome: 'Pedicure', valor_centavos: 5000, duracao_min: 50 },
        { id: 'p11', nome: 'Pé e mão (combo)', valor_centavos: 8000, duracao_min: 80 },
        { id: 'p12', nome: 'Spa dos pés', valor_centavos: 9000, duracao_min: 60 },
        { id: 'p13', nome: 'Reposição de unha', valor_centavos: 2500, duracao_min: 15 }
      ],
      clientes: [
        { id: 'c1', nome: 'Maria Souza', telefone: '(85) 99911-2233', instagram: '@maria.souza', obs: '' },
        { id: 'c2', nome: 'Juliana Prado', telefone: '(85) 98822-3344', instagram: '@ju.prado', obs: 'Prefere rosa claro' },
        { id: 'c3', nome: 'Carla Nunes', telefone: '(85) 97733-4455', instagram: '@carlanunes', obs: '' },
        { id: 'c4', nome: 'Ana Beatriz', telefone: '(85) 99944-1122', instagram: '@anabeatriz', obs: '' },
        { id: 'c5', nome: 'Fernanda Lima', telefone: '(85) 98855-2233', instagram: '@fer.lima', obs: '' },
        { id: 'c6', nome: 'Patrícia Gomes', telefone: '(85) 97766-3344', instagram: '@patygomes', obs: '' },
        { id: 'c7', nome: 'Larissa Alves', telefone: '(85) 96677-4455', instagram: '@lari.alves', obs: '' },
        { id: 'c8', nome: 'Renata Dias', telefone: '(85) 95588-5566', instagram: '@renatadias', obs: '' },
        { id: 'c9', nome: 'Sofia Martins', telefone: '(85) 94499-6677', instagram: '@sofia.martins', obs: '' }
      ],
      agendamentos: [
        { id: 'a1', cliente_id: 'c1', cliente_nome: 'Maria Souza', procedimento: 'Alongamento em gel', data: '2026-11-12', horario: '14:00', valor_centavos: 16200, valor_bruto_centavos: 18000, desconto_pct: 10, desconto_centavos: 1800, forma_pagamento: 'Cartão de crédito', parcelas: 3, recebimento: 'Direto', taxa_pct: 6.99, taxa_centavos: 1132, comissao_pct: 0, comissao_centavos: 0, valor_liquido: 15068, pago: true, status: 'Atendido', obs: '' },
        { id: 'a2', cliente_id: 'c2', cliente_nome: 'Juliana Prado', procedimento: 'Manicure simples + Pedicure', itens: [{ nome: 'Manicure simples', valor_centavos: 4000, pessoa: 'Juliana Prado' }, { nome: 'Pedicure', valor_centavos: 5000, pessoa: 'Sofia Prado' }], data: '2026-11-13', horario: '10:00', valor_centavos: 9000, valor_bruto_centavos: 9000, forma_pagamento: 'Pix', parcelas: 1, recebimento: 'Direto', taxa_pct: 0, taxa_centavos: 0, comissao_pct: 0, comissao_centavos: 0, valor_liquido: 9000, pago: true, status: 'Atendido', obs: '' },
        { id: 'a3', cliente_id: 'c3', cliente_nome: 'Carla Nunes', procedimento: 'Pé e mão (combo)', data: '2026-11-14', horario: '16:30', valor_centavos: 12000, forma_pagamento: 'Cartão de débito', parcelas: 1, recebimento: 'Direto', taxa_pct: 1.99, taxa_centavos: 239, comissao_pct: 0, comissao_centavos: 0, valor_liquido: 11761, pago: false, status: 'Agendado', obs: '' },
        { id: 'a4', cliente_id: 'c1', cliente_nome: 'Maria Souza', procedimento: 'Banho de gel', data: '2026-11-10', horario: '11:00', valor_centavos: 10000, forma_pagamento: 'Dinheiro', parcelas: 1, recebimento: 'Salão', taxa_pct: 0, taxa_centavos: 0, comissao_pct: 30, comissao_centavos: 3000, valor_liquido: 7000, pago: false, status: 'Agendado', obs: '' },
        { id: 'a5', cliente_id: 'c2', cliente_nome: 'Juliana Prado', procedimento: 'Esmaltação em gel', data: '2026-11-05', horario: '09:30', valor_centavos: 6000, forma_pagamento: 'Pix', parcelas: 1, recebimento: 'Salão', taxa_pct: 0, taxa_centavos: 0, comissao_pct: 30, comissao_centavos: 1800, valor_liquido: 4200, pago: true, status: 'Atendido', obs: '' },
        { id: 'a6', cliente_id: 'c3', cliente_nome: 'Carla Nunes', procedimento: 'Pedicure', data: '2026-11-18', horario: '15:00', valor_centavos: 5000, forma_pagamento: 'Pix', parcelas: 1, recebimento: 'Salão', taxa_pct: 0, taxa_centavos: 0, comissao_pct: 30, comissao_centavos: 1500, valor_liquido: 3500, pago: false, status: 'Agendado', obs: '' },
        { id: 'a7', cliente_id: 'c4', cliente_nome: 'Ana Beatriz', procedimento: 'Reposição de unha (2x)', itens: [{ nome: 'Reposição de unha', valor_centavos: 2500, qtd: 2 }], data: '2026-11-19', horario: '10:00', valor_centavos: 5000, valor_bruto_centavos: 5000, forma_pagamento: 'Pix', parcelas: 1, recebimento: 'Direto', taxa_pct: 0, taxa_centavos: 0, comissao_pct: 0, comissao_centavos: 0, valor_liquido: 5000, pago: false, status: 'Agendado', obs: '' }
      ],
      lancamentos: [
        { id: 'l1', data: '2026-11-05', tipo: 'Despesa', categoria: 'Produtos e materiais', descricao: 'Compra de géis e tips', profissional: '', forma_pagamento: 'Pix', valor_previsto: 11500, valor_realizado: 11500, status: 'Pago', obs: '' },
        { id: 'l2', data: '2026-11-10', tipo: 'Despesa', categoria: 'Aluguel', descricao: 'Aluguel do espaço', profissional: '', forma_pagamento: '', valor_previsto: 80000, valor_realizado: 0, status: 'Pendente', obs: '' },
        { id: 'l3', data: '2026-11-14', tipo: 'Receita', categoria: 'Venda de produto', descricao: 'Venda de óleo para cutícula', profissional: 'Malena', forma_pagamento: 'Dinheiro', valor_previsto: 4500, valor_realizado: 4500, status: 'Pago', obs: '' }
      ],
      produtos: [
        { id: 'pr1', nome: 'Porcelana manutenção', valor_centavos: 23000 },
        { id: 'pr2', nome: 'Reposição de unha', valor_centavos: 3200 },
        { id: 'pr3', nome: 'Serum therapiste 30ml', valor_centavos: 6750 },
        { id: 'pr4', nome: 'Gloss absolu anti frizz', valor_centavos: 8330 },
        { id: 'pr5', nome: 'Masque extensioniste 200ml', valor_centavos: 8270 }
      ],
      vendas: [
        { id: 'v1', data: '2026-11-03', produto_nome: 'Serum therapiste 30ml', cliente_nome: 'Patrícia Gomes', qtd: 1, valor_centavos: 6750, comissao_pct: 10, comissao_centavos: 675, pago: false,
          itens: [{ nome: 'Serum therapiste 30ml', valor_centavos: 6750, qtd: 1 }] },
        { id: 'v2', data: '2026-11-05', produto_nome: 'Gloss absolu anti frizz', cliente_nome: 'Patrícia Gomes', qtd: 1, valor_centavos: 8330, comissao_pct: 10, comissao_centavos: 833, pago: false,
          itens: [{ nome: 'Gloss absolu anti frizz', valor_centavos: 8330, qtd: 1 }] },
        { id: 'v3', data: '2026-11-10', produto_nome: 'Porcelana manutenção', cliente_nome: 'Ana Beatriz', qtd: 1, valor_centavos: 23000, comissao_pct: 10, comissao_centavos: 2300, pago: true, recebido_em: '2026-11-15',
          itens: [{ nome: 'Porcelana manutenção', valor_centavos: 23000, qtd: 1 }] },
        { id: 'v4', data: '2026-11-12', produto_nome: 'Reposição de unha (2x)', cliente_nome: 'Ana Beatriz', qtd: 2, valor_centavos: 6400, comissao_pct: 10, comissao_centavos: 640, pago: false,
          itens: [{ nome: 'Reposição de unha', valor_centavos: 3200, qtd: 2 }] },
        { id: 'v5', data: '2026-11-18', produto_nome: 'Masque extensioniste 200ml', cliente_nome: 'Fernanda Lima', qtd: 1, valor_centavos: 8270, comissao_pct: 10, comissao_centavos: 827, pago: false,
          itens: [{ nome: 'Masque extensioniste 200ml', valor_centavos: 8270, qtd: 1 }] },
        { id: 'v6', data: '2026-11-20', produto_nome: 'Shampoo + Condicionador (2x)', cliente_nome: 'Carol Sombra', qtd: 3, valor_centavos: 9900, comissao_pct: 10, comissao_centavos: 990, pago: false,
          itens: [{ nome: 'Shampoo', valor_centavos: 3300, qtd: 1 }, { nome: 'Condicionador', valor_centavos: 3300, qtd: 2 }] }
      ],
      ajustes: [ajustes]
    };
    // Sincroniza a taxa dos atendimentos com a config atual (evita números "magicos")
    dados.agendamentos.forEach(function (a) {
      if (ehSalao(a.recebimento)) {
        var pct = (a.comissao_pct != null) ? a.comissao_pct : 30;
        a.comissao_pct = pct;
        a.comissao_centavos = Math.round((a.valor_centavos || 0) * pct / 100);
        a.taxa_pct = 0; a.taxa_centavos = 0;
        a.valor_liquido = (a.valor_centavos || 0) - a.comissao_centavos;
      } else {
        var tx = calcularTaxa(a.forma_pagamento, a.parcelas, a.valor_centavos);
        a.taxa_pct = tx.pct; a.taxa_centavos = tx.taxa;
        a.comissao_pct = 0; a.comissao_centavos = 0;
        a.valor_liquido = tx.liquido;
      }
    });

    var seq = 1000;
    function clone(o) { return JSON.parse(JSON.stringify(o)); }

    function from(nome) {
      var pendente = null, resultado = null;
      var api = {};
      api.select = function () { return api; };
      api.order = function () { return api; };
      api.insert = function (obj) {
        var item = Object.assign({ id: 'd' + (seq++) }, obj);
        dados[nome].push(item);
        resultado = { data: [item], error: null };
        return api;
      };
      api.upsert = function (entrada) {
        var lista = Array.isArray(entrada) ? entrada : [entrada];
        lista.forEach(function (o) {
          var i = dados[nome].findIndex(function (x) {
            return (o.id && x.id === o.id) || (o.user_id && x.user_id === o.user_id);
          });
          if (i >= 0) dados[nome][i] = Object.assign({}, dados[nome][i], o);
          else dados[nome].push(o);
        });
        return Promise.resolve({ data: null, error: null });
      };
      api.update = function (obj) { pendente = { tipo: 'u', payload: obj }; return api; };
      api.delete = function () { pendente = { tipo: 'd' }; return api; };
      api.eq = function (col, val) {
        if (pendente && pendente.tipo === 'u') {
          dados[nome].forEach(function (x) { if (x[col] === val) Object.assign(x, pendente.payload); });
        } else if (pendente && pendente.tipo === 'd') {
          dados[nome] = dados[nome].filter(function (x) { return x[col] !== val; });
        }
        return Promise.resolve({ data: null, error: null });
      };
      api.then = function (res) { return Promise.resolve(resultado || { data: clone(dados[nome]), error: null }).then(res); };
      return api;
    }

    return {
      auth: {
        getSession: function () { return Promise.resolve({ data: { session: { user: { id: 'u1', email: 'prévia' } } } }); },
        onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; },
        signInWithPassword: function () { return Promise.resolve({ data: {}, error: null }); },
        signOut: function () { location.reload(); return Promise.resolve({}); }
      },
      from: from
    };
  }

  // --------------------------------- init ---------------------------------
  async function init() {
    aplicarTema();
    aplicarModoOffline();
    preencherSelects();
    montarGradeCredito();
    ligarComboboxCliente();
    ligarComboboxProcedimento();
    ligarComboboxProduto();
    ligarLogin();
    ligarEventos();

    var qs = new URLSearchParams(location.search);
    var abaInicial = qs.get('aba');
    if (abaInicial) abrirAba(abaInicial);
    // Atalhos opcionais na URL: ?dia=hoje|amanha|todos|AAAA-MM-DD  e  ?mes=AAAA-MM
    if (qs.has('dia')) {
      var ped = qs.get('dia');
      state.diaAgenda = ped === 'todos' ? '' : ped === 'hoje' ? hojeISO() : ped === 'amanha' ? maisDias(hojeISO(), 1) : ped;
    }
    // Financeiro abre no mês atual (mais um "mês por página"); pode trocar para outro.
    state.filtroMes = qs.has('mes') ? (qs.get('mes') || '') : mesDe(hojeISO());
    if (qs.has('mesprod')) state.mesProdutos = qs.get('mesprod');
    if (qs.has('prodpane') && typeof abrirProdPane === 'function') abrirProdPane(qs.get('prodpane'));
    if (qs.has('filtro')) state.filtroAgenda = qs.get('filtro') || 'todos';
    // Atalho de prévia: ?receb=todos|areceber|recebidos (aba de Recebimentos).
    if (qs.has('receb')) state.filtroReceb = qs.get('receb') || 'todos';

    var demo = window.FORCAR_DEMO === true || qs.has('demo');
    if (demo) {
      sb = criarDemo();
      $('aviso-demo').classList.remove('oculto');
      await aoEntrar({ user: { id: 'u1', email: 'prévia' } });
      return;
    }

    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY || !window.supabase) {
      mostrarTela('tela-config');
      return;
    }
    ligarTelaNuvem();
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);

    // Lê a sessão salva tolerando a nuvem fora do ar: se o token venceu, o
    // supabase-js tenta renová-lo e lança erro — isso deixava o app em branco.
    // Agora caímos no modo offline (últimos dados salvos no aparelho).
    var sessao = null, nuvemOk = true;
    try {
      var s = await comTempoLimite(sb.auth.getSession(), 8000);
      sessao = (s && s.data) ? s.data.session : null;
    } catch (e) {
      nuvemOk = false;
    }
    if (!nuvemOk || (!sessao && sessaoSalva())) { await entrarSemNuvem(); return; }

    await aoEntrar(sessao);

    sb.auth.onAuthStateChange(function (_ev, sessao) { aoEntrar(sessao); });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    init().catch(function (e) {
      try { console.error('Falha ao iniciar:', e); } catch (_) {}
      // Nunca deixa a tela em branco: mostra os dados locais ou um aviso claro.
      if (sessaoSalva() && temSnapshot()) entrarSemNuvem();
      else mostrarTela('tela-nuvem');
    });
  });
})();
