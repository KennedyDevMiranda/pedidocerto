/* ===================================================================
   Menu Central — Script do Formulário de Pedido
   API: /api/checkout/convidado, /api/produtos, /api/categorias
   API_BASE definido em config.js
   =================================================================== */

const ENDPOINTS = {
    criarPedido: `${API_BASE}/api/checkout/convidado`,
    cotarCupom: `${API_BASE}/api/checkout/convidado/cupom`,
    acompanhar: `${API_BASE}/api/checkout/convidado/acompanhar`,
    smsFidelidade: `${API_BASE}/api/checkout/convidado/fidelidade`,
    avaliar: `${API_BASE}/api/checkout/convidado/avaliar`,
    listarProdutos: (busca = '') => {
        const q = busca ? `?busca=${encodeURIComponent(busca)}` : '';
        return `${API_BASE}/api/produtos${q}`;
    },
    listarCategorias: `${API_BASE}/api/categorias`,

};

/* ---------- Mapa de enums do backend ---------- */

const FORMAS_PAGAMENTO = {
    1: 'Dinheiro',
    3: 'Crédito no recebimento',
    4: 'Débito no recebimento'
};

/* ---------- Cache Local (site acessível offline) ---------- */

const CACHE_KEYS = {
    produtos: 'dm_cache_produtos',
    categorias: 'dm_cache_categorias',
    status: 'dm_cache_status',
    cupons: 'dm_cache_cupons'
};

function salvarCache(key, data) {
    try { localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data })); } catch {}
}

function lerCache(key) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        return JSON.parse(raw).data;
    } catch { return null; }
}

/* ---------- Estado global ---------- */

const FILTRO_OFERTAS = -1;
const CATALOGO_REFRESH_MS = 60_000;
let produtoDetalhado = null;
let detalheEmEnvio = false;

const state = {
    step: 1,
    produtos: [],
    categorias: [],
    categoriaFiltro: 0, // 0 = Todas
    catalogoVerificado: false,
    totalOfertasCatalogo: 0,
    catalogoBusca: '',
    carrinho: [],
    sistemaOnline: null,
    pedidoEmEnvio: false,
    pedidoRegistrado: false,
    lojaAberta: null,
    estadoLoja: null,       // 'aberta', 'fechada', 'pausada', 'agendamento'
    aceitaPedidos: null,    // true/false — definido pela API
    mensagemLoja: '',       // mensagem personalizada do admin
    horarioTexto: '',
    checkoutConvidado: false,
    cuponsCheckout: false,
    cupom: null,
    tentativa: null,
    taxaEntrega: null,
    zonasEntrega: [],
    cliente: { nome: '', telefone: '' },
    modoEntrega: 'retirada',
    enderecoLoja: '',
    endereco: {
        cep: '',
        logradouro: '',
        numero: '',
        bairro: '',
        cidade: '',
        uf: '',
        complemento: '',
        referencia: ''
    },
    formaPagamento: 0,
    trocoPara: 0,
    observacao: ''
};

function resetarPedido() {
    state.pedidoRegistrado = false;
    atualizarBloqueioHorario();
    state.carrinho = [];
    invalidarCupom();
    document.getElementById('codigoCupom').value = '';
    estadoCupom('');
    state.modoEntrega = 'retirada';
    state.tentativa = null;
    state.cliente = { nome: '', telefone: '' };
    registrarTrocaDeIdentidade(state.cliente);
    document.getElementById('lembrarEndereco').checked = false;
    document.getElementById('lembrarIdentificacao').checked = false;
    document.getElementById('avisoIdentificacaoLocal').textContent = '';
    document.querySelectorAll('[data-prev]').forEach(b => b.disabled = false);
    state.endereco = { cep: '', logradouro: '', numero: '', bairro: '', cidade: '', uf: '', complemento: '', referencia: '' };
    state.formaPagamento = 0;
    state.trocoPara = 0;
    state.observacao = '';
    // Limpar campos de formulário
    ['nomeCliente','telefoneCliente','cep','logradouro','numero','bairro','cidade','uf','complemento'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const ref = document.getElementById('referencia');
    if (ref) ref.value = '';
    const obs = document.getElementById('observacao');
    if (obs) obs.value = '';
    const troco = document.getElementById('trocoPara');
    if (troco) troco.value = '';
    const trocoGroup = document.getElementById('trocoGroup');
    if (trocoGroup) trocoGroup.style.display = 'none';
    document.querySelectorAll('.payment-option').forEach(x => { x.classList.remove('active'); x.setAttribute('aria-pressed','false'); });
    document.getElementById('formaPagamento').value = '0';

    renderCarrinho();
    irParaEtapa(1);
}

/* ---------- Referências DOM ---------- */

const steps = Array.from(document.querySelectorAll('.step-card'));
const listaProdutos = document.getElementById('listaProdutos');
const produtoBusca = document.getElementById('produtoBusca');
const itensPedido = document.getElementById('itensPedido');
const carrinhoVazio = document.getElementById('carrinhoVazio');

/* ===================================================================
   UTILITÁRIOS
   =================================================================== */

function showToast(msg, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = `toast ${type} show`;
    setTimeout(() => toast.classList.remove('show'), 3500);
}

function formatCurrency(value) {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function escaparHtml(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function onlyDigits(value) {
    return (value || '').replace(/\D/g, '');
}

/* ===================================================================
   PRODUTOS (GET /api/produtos?busca=)
   =================================================================== */

// Carregar cache de produtos imediatamente para exibição rápida
(function carregarProdutosDoCache() {
    const cached = lerCache(CACHE_KEYS.produtos);
    if (cached && cached.length && !state.produtos.length) {
        state.produtos = cached;
        renderProdutos();
    }
})();

let ultimaConsultaCatalogo = 0;
async function carregarProdutos(busca = '') {
    const consulta = ++ultimaConsultaCatalogo;
    try {
        const resp = await fetch(ENDPOINTS.listarProdutos(busca), { cache: 'no-store' });
        if (!resp.ok) throw new Error();
        const dados = await resp.json();
        if (!Array.isArray(dados)) throw new Error();
        if (consulta !== ultimaConsultaCatalogo || busca !== produtoBusca.value.trim()) return;
        const mudou = !state.catalogoVerificado || busca !== state.catalogoBusca ||
            JSON.stringify(dados) !== JSON.stringify(state.produtos);
        state.catalogoVerificado = true;
        state.catalogoBusca = busca;
        state.produtos = dados;
        if (!busca) {
            state.totalOfertasCatalogo = dados.filter(ofertaVigente).length;
            salvarCache(CACHE_KEYS.produtos, dados);
        }
        if (mudou) {
            renderCategoriasTabs();
            renderProdutos();
        }
    } catch {
        if (consulta !== ultimaConsultaCatalogo || busca !== produtoBusca.value.trim()) return;
        state.catalogoVerificado = false;
        state.catalogoBusca = busca;
        // Sem dados recentes, o catálogo em cache não anuncia preços promocionais.
        const cached = !busca ? lerCache(CACHE_KEYS.produtos) : null;
        state.produtos = Array.isArray(cached) ? cached : [];
        renderCategoriasTabs();
        if (Array.isArray(cached) && cached.length) {
            renderProdutos();
            return;
        }
        listaProdutos.innerHTML = '<div class="empty-state">Não foi possível carregar o cardápio.</div>';
    }
}

let buscaTimeout;
produtoBusca.addEventListener('input', (e) => {
    clearTimeout(buscaTimeout);
    buscaTimeout = setTimeout(() => carregarProdutos(e.target.value.trim()), 300);
});

/* ===================================================================
   CATEGORIAS (GET /api/categorias)
   =================================================================== */

async function carregarCategorias() {
    try {
        const resp = await fetch(ENDPOINTS.listarCategorias);
        if (!resp.ok) throw new Error();
        const dados = await resp.json();
        state.categorias = Array.isArray(dados) ? dados : [];
        salvarCache(CACHE_KEYS.categorias, state.categorias);
    } catch {
        const cached = lerCache(CACHE_KEYS.categorias);
        if (cached && cached.length) state.categorias = cached;
    }
    renderCategoriasTabs();
}

function ofertaVigente(p) {
    return state.catalogoVerificado && p.ofertaAtiva === true && p.estoque > 0 &&
        Number.isFinite(p.preco) && Number.isFinite(p.precoPromocional) &&
        p.precoPromocional > 0 && p.precoPromocional < p.preco;
}

function renderCategoriasTabs() {
    const container = document.getElementById('categoriasTabs');
    if (!container) return;

    const cats = state.categorias.filter(c => Number.isSafeInteger(c.id) && c.id > 0 && c.totalProdutos > 0);
    const ofertas = state.produtos.filter(ofertaVigente).length;
    // Durante a busca, mantenha a aba acessivel mesmo sem correspondencias.
    const exibirOfertas = state.categoriaFiltro === FILTRO_OFERTAS || ofertas > 0 ||
        (state.catalogoVerificado && state.catalogoBusca && state.totalOfertasCatalogo > 0);
    if (!cats.length && !exibirOfertas) {
        container.innerHTML = '';
        return;
    }

    const aba = (id, rotulo, contagem = null, destaque = '') => {
        const ativa = state.categoriaFiltro === id;
        const badge = Number.isSafeInteger(contagem) ? ` <span class="cat-count">${contagem}</span>` : '';
        return `<button type="button" class="cat-tab${destaque}${ativa ? ' active' : ''}" data-cat-id="${id}" aria-pressed="${ativa}" aria-controls="listaProdutos">${rotulo}${badge}</button>`;
    };
    const foco = document.activeElement;
    const focoId = foco?.parentElement === container ? foco.dataset.catId : undefined;
    container.innerHTML = aba(0, 'Todas') +
        (exibirOfertas ? aba(FILTRO_OFERTAS, 'Ofertas', ofertas, ' cat-tab--ofertas') : '') +
        cats.map(c => aba(c.id, escaparHtml(c.nome), c.totalProdutos)).join('');

    const botoes = Array.from(container.querySelectorAll('.cat-tab'));
    if (focoId !== undefined) (botoes.find(btn => btn.dataset.catId === focoId) ?? botoes[0])?.focus({ preventScroll: true });
    botoes.forEach(btn => {
        btn.addEventListener('click', () => {
            state.categoriaFiltro = Number(btn.dataset.catId);
            botoes.forEach(b => {
                b.classList.toggle('active', b === btn);
                b.setAttribute('aria-pressed', String(b === btn));
            });
            renderProdutos();
        });
    });
}

function renderProdutos() {
    const somenteOfertas = state.categoriaFiltro === FILTRO_OFERTAS;
    const filtrados = somenteOfertas
        ? state.produtos.filter(ofertaVigente)
        : state.categoriaFiltro > 0
            ? state.produtos.filter(p => p.categoriaId === state.categoriaFiltro)
            : state.produtos;

    if (!filtrados.length) {
        const mensagem = somenteOfertas
            ? (state.catalogoBusca ? 'Nenhuma oferta encontrada nessa busca.' : 'Nenhuma oferta ativa no momento.')
            : (state.produtos.length ? 'Nenhum produto nesta categoria.' : 'Nenhum produto encontrado.');
        listaProdutos.innerHTML = `<div class="empty-state">${mensagem}</div>`;
        return;
    }

    // Agrupar por categoria
    const grupos = Object.create(null);
    filtrados.forEach(p => {
        const cat = p.categoriaNome || 'Outros';
        if (!grupos[cat]) grupos[cat] = [];
        grupos[cat].push(p);
    });

    const categoriasOrdenadas = Object.keys(grupos).sort((a, b) => {
        if (a === 'Outros') return 1;
        if (b === 'Outros') return -1;
        return a.localeCompare(b, 'pt-BR');
    });

    let html = '';
    categoriasOrdenadas.forEach(cat => {
        html += `<div class="categoria-grupo">
            <h3 class="categoria-titulo">${escaparHtml(cat)}</h3>
            <div class="categoria-produtos">`;

        html += grupos[cat].map(p => {
            const temOferta = ofertaVigente(p);
            const precoExibido = temOferta ? p.precoPromocional : p.preco;
            const badgeOferta = temOferta && p.tipoOfertaNome
                ? `<span class="offer-badge">${escaparHtml(p.tipoOfertaNome)}</span>` : '';
            const precoHtml = temOferta
                ? `<div class="product-price-wrap">
                       ${badgeOferta}
                       <span class="product-price-old">${formatCurrency(p.preco)}</span>
                       <span class="product-price-new">${formatCurrency(precoExibido)}</span>
                       ${Number.isFinite(p.percentualDesconto) && p.percentualDesconto > 0 ? `<span class="product-discount-badge">-${p.percentualDesconto}%</span>` : ''}
                   </div>`
                : `<div class="product-price">${formatCurrency(p.preco)}</div>`;

            return `
            <article class="product-card${temOferta ? ' product-card--promo' : ''}">
                ${p.imagemUrl
                    ? `<img src="${API_BASE}${escaparHtml(p.imagemUrl)}" alt="" loading="lazy" decoding="async" class="product-img">`
                    : `<div class="product-img-placeholder" aria-hidden="true">📦</div>`}
                <div class="product-info">
                    <h4>${escaparHtml(p.nome)}</h4>
                    ${p.descricao ? `<p class="product-descricao">${escaparHtml(p.descricao)}</p>` : ''}
                </div>
                <div class="product-meta">
                    ${precoHtml}
                    <div class="product-acoes">
                    <button type="button" class="product-detalhes" data-detalhes-id="${Number(p.id)}" aria-label="Detalhes de ${escaparHtml(p.nome)}">Detalhes</button>
                    <button type="button" class="product-adicionar" data-produto-id="${Number(p.id)}" aria-label="Adicionar ${escaparHtml(p.nome)}"${podeEnviarPedido() && p.estoque > 0 ? '' : ' disabled'}>Adicionar</button>
                    </div>
                </div>
            </article>`;
        }).join('');

        html += `</div></div>`;
    });

    listaProdutos.innerHTML = html;
}

/* ===================================================================
   CARRINHO
   =================================================================== */

async function confirmarCarrinhoDisponivel() {
    if (podeEnviarPedido()) await verificarStatusLoja();
    if (podeEnviarPedido()) return true;
    showToast('Pedidos indisponíveis no momento. Você ainda pode consultar o cardápio.', 'error');
    return false;
}

async function adicionarAoCarrinho(produtoId, escolha = null) {
    if (!await confirmarCarrinhoDisponivel()) return;
    const p = state.produtos.find(x => x.id === produtoId);
    if (!p || !(p.estoque > 0)) return false;

    if (Array.isArray(p.combo) && p.combo.length && !escolha) {
        abrirDetalhesProduto(produtoId);
        return false;
    }
    if (escolha && !(escolha = MenuCombo.ler(p.combo, escolha.escolhas))) {
        showToast('Confira os sabores disponíveis para este combo.', 'error');
        return false;
    }
    const chave = JSON.stringify(escolha?.escolhas ?? null);
    const existente = state.carrinho.find(i => i.produtoId === produtoId && JSON.stringify(i.escolhasCombo ?? null) === chave);
    if (existente) {
        if (existente.quantidade >= p.estoque) {
            showToast(`Quantidade máxima disponível de "${escaparHtml(p.nome)}": ${p.estoque}`, 'error');
            return;
        }
        existente.quantidade += 1;
    } else {
        const temOferta = ofertaVigente(p);
        const precoEfetivo = temOferta ? p.precoPromocional : p.preco;
        state.carrinho.push({
            produtoId: p.id,
            ...(escolha ? {linhaId: Math.min(0,...state.carrinho.map(x=>x.linhaId||0))-1,
                escolhasCombo:escolha.escolhas, detalhesCombo:escolha.detalhes} : {}),
            nome: p.nome,
            preco: precoEfetivo,
            precoOriginal: p.preco,
            estoque: p.estoque,
            imagemUrl: p.imagemUrl || '',
            ofertaAtiva: temOferta,
            quantidade: 1
        });
    }
    renderCarrinho();
    animarCarrinhoFlutuante();
    showToast(`${p.nome} adicionado.`, 'success');
    return true;
}

async function alterarQuantidade(produtoId, delta) {
    if (delta > 0 && !await confirmarCarrinhoDisponivel()) return;
    const item = state.carrinho.find(i => (i.linhaId ?? i.produtoId) === produtoId);
    if (!item) return;
    const novo = item.quantidade + delta;
    if (novo <= 0) { removerDoCarrinho(produtoId); return; }
    if (novo > item.estoque) { showToast(`Disponível: ${item.estoque} unidade(s)`, 'error'); return; }
    item.quantidade = novo;
    renderCarrinho();
}

function removerDoCarrinho(produtoId) {
    state.carrinho = state.carrinho.filter(i => (i.linhaId ?? i.produtoId) !== produtoId);
    renderCarrinho();
}

function getResumo() {
    const itens = state.carrinho.length;
    const quantidade = state.carrinho.reduce((a, i) => a + i.quantidade, 0);
    const subtotal = state.carrinho.reduce((a, i) => a + i.quantidade * i.preco, 0);
    const taxaEntrega = state.modoEntrega === 'retirada' ? 0 : (state.taxaEntrega ?? 0);
    const desconto = cupomAtual()?.desconto ?? 0;
    const total = Math.round((subtotal + taxaEntrega - desconto) * 100) / 100;
    return { itens, quantidade, subtotal, taxaEntrega, desconto, total };
}

function renderCarrinho() {
    const { itens, quantidade, subtotal, total } = getResumo();
    const qtdFlutuante = document.getElementById('carrinhoFlutuanteQtd');
    const valorFlutuante = document.getElementById('carrinhoFlutuanteTotal');
    qtdFlutuante.textContent = quantidade;
    valorFlutuante.textContent = formatCurrency(subtotal);
    valorFlutuante.hidden = !quantidade;
    atualizarBloqueioHorario();

    document.getElementById('resumoItens').textContent = itens;
    document.getElementById('resumoQuantidade').textContent = quantidade;
    document.getElementById('resumoTotal').textContent = formatCurrency(total);

    if (!state.carrinho.length) {
        carrinhoVazio.style.display = 'block';
        itensPedido.innerHTML = '';
        return;
    }
    carrinhoVazio.style.display = 'none';

    itensPedido.innerHTML = state.carrinho.map(item => {
        const nome = escaparHtml(item.nome);
        const id = Number(item.linhaId ?? item.produtoId);
        return `
        <article class="cart-item">
            ${item.imagemUrl
                ? `<img src="${API_BASE}${escaparHtml(item.imagemUrl)}" alt="" loading="lazy" decoding="async" class="cart-item-img">`
                : `<div class="cart-item-img-placeholder" aria-hidden="true">📦</div>`}
            <div class="cart-item-info">
                <h3>${nome}</h3>
                ${item.detalhesCombo ? `<small class="combo-resumo">${escaparHtml(item.detalhesCombo)}</small>` : ''}
                <small>${formatCurrency(item.preco)} cada</small>
            </div>
            <div class="cart-item-valores">
                <div class="qty-box" role="group" aria-label="Quantidade de ${nome}">
                    <button type="button" class="qty-btn" aria-label="Diminuir quantidade de ${nome}" onclick="alterarQuantidade(${id}, -1)">−</button>
                    <strong>${item.quantidade}</strong>
                    <button type="button" class="qty-btn" data-acrescentar-item aria-label="Aumentar quantidade de ${nome}" onclick="alterarQuantidade(${id}, 1)"${podeEnviarPedido() ? '' : ' disabled'}>+</button>
                </div>
                <strong class="cart-item-subtotal">${formatCurrency(item.quantidade * item.preco)}</strong>
            </div>
            <button type="button" class="icon-btn cart-item-remover" aria-label="Remover ${nome}" onclick="removerDoCarrinho(${id})">×</button>
        </article>`;
    }).join('');
}

/* ===================================================================
   ENDEREÇO — concatena campos em string única para EnderecoEntrega
   =================================================================== */


const ENDERECOS_LOCAIS = 'mc_enderecos_checkout_v1';
const VALIDADE_ENDERECO_MS = 90 * 24 * 60 * 60 * 1000;
const CAMPOS_ENDERECO_SALVO = ['cep','logradouro','numero','bairro','cidade','uf','complemento'];
let leituraEnderecos = 0;
let identidadeEmUso = '';

function textoEnderecoNormal(valor) {
    return String(valor ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function identidadeEndereco(cliente) {
    const nome = textoEnderecoNormal(cliente?.nome);
    const telefone = onlyDigits(cliente?.telefone).replace(/^55(?=\d{10,11}$)/,'');
    return nome && /^[1-9][1-9](?:9\d{8}|[2-5]\d{7})$/.test(telefone) ? nome + '|' + telefone : '';
}

async function chaveEnderecoLocal(identidade) {
    if (!identidade || !globalThis.crypto?.subtle) return null;
    const dados = new TextEncoder().encode('Menu Central checkout|'+identidade);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',dados))]
        .map(n=>n.toString(16).padStart(2,'0')).join('');
}

function registrarTrocaDeIdentidade(cliente) {
    const nova=identidadeEndereco(cliente);
    if (identidadeEmUso && identidadeEmUso !== nova) {
        for (const id of [...CAMPOS_ENDERECO_SALVO,'referencia']) document.getElementById(id).value='';
        document.getElementById('lembrarEndereco').checked=false;
        limparSugestoesDeRua();
        leituraEnderecos++;
    }
    identidadeEmUso=nova;
}

function limparEnderecoLocal(a) {
    if (!a || typeof a !== 'object') return null;
    const e=Object.fromEntries(CAMPOS_ENDERECO_SALVO.map(c=>[c, typeof a[c]==='string' ? a[c].trim().slice(0,120) : '']));
    if (!/^\d{5}-?\d{3}$/.test(e.cep) || !/^[A-Z]{2}$/.test(e.uf) ||
        !e.logradouro || !e.numero || !e.bairro || !e.cidade) return null;
    return e;
}

function chaveDaRuaSalva(e) {
    const abreviacoes={R:'RUA',AV:'AVENIDA',TV:'TRAVESSA',TRAV:'TRAVESSA',ROD:'RODOVIA',EST:'ESTRADA',PCA:'PRACA'};
    const via=textoEnderecoNormal(e.logradouro).replace(/^\S+/,p=>abreviacoes[p]??p);
    return [via,e.numero,e.complemento,e.bairro,e.cidade,e.uf].map(textoEnderecoNormal).join('|');
}

function lerPerfisEnderecos() {
    try {
        const lista=JSON.parse(localStorage.getItem(ENDERECOS_LOCAIS) || '[]');
        return Array.isArray(lista) ? lista.slice(0,6).filter(p=>p && /^[0-9a-f]{64}$/.test(p.id) && Array.isArray(p.enderecos))
            .map(p=>({ id:p.id, enderecos:p.enderecos.slice(0,5)
                .filter(e=>e && Number.isFinite(e.em) && Date.now()-e.em<VALIDADE_ENDERECO_MS && Date.now()>=e.em && limparEnderecoLocal(e.dados)) }))
            .filter(p=>p.enderecos.length) : [];
    } catch { return []; }
}

function guardarPerfisEnderecos(perfis) {
    try {
        if (perfis.length) localStorage.setItem(ENDERECOS_LOCAIS,JSON.stringify(perfis.slice(0,6)));
        else localStorage.removeItem(ENDERECOS_LOCAIS);
    } catch {}
}

function memoriaEnderecoDoPedido(payload) {
    if (payload.modoEntrega!=='novo' || !document.getElementById('lembrarEndereco')?.checked) return null;
    const endereco=limparEnderecoLocal(state.endereco);
    const identidade=identidadeEndereco(payload);
    return endereco && identidade ? { endereco, identidade } : null;
}

async function lembrarEnderecoAposPedido(memoria) {
    if (!memoria) return;
    try {
        const id=await chaveEnderecoLocal(memoria.identidade);
        if (!id) return;
        const perfis=lerPerfisEnderecos();
        const perfil=perfis.find(p=>p.id===id);
        const chave=chaveDaRuaSalva(memoria.endereco);
        const enderecos=[{ dados:memoria.endereco,em:Date.now() },
            ...(perfil?.enderecos??[]).filter(e=>chaveDaRuaSalva(e.dados)!==chave)].slice(0,5);
        guardarPerfisEnderecos([{id,enderecos},...perfis.filter(p=>p.id!==id)]);
    } catch {}
}

function usarEnderecoSalvo(e) {
    limparSugestoesDeRua();
    for (const c of CAMPOS_ENDERECO_SALVO) document.getElementById(c).value=e[c];
    document.getElementById('referencia').value='';
    document.getElementById('cepStatus').textContent='Confira o endereço escolhido antes de continuar.';
    capturarEndereco();
    atualizarTaxaEntrega();
}

async function mostrarEnderecosSalvos() {
    const painel=document.getElementById('enderecosDesteNavegador');
    const lista=document.getElementById('listaEnderecosDesteNavegador');
    const consulta=++leituraEnderecos;
    painel.hidden=true;
    lista.replaceChildren();
    const id=await chaveEnderecoLocal(identidadeEndereco(state.cliente)).catch(()=>null);
    if (!id || consulta!==leituraEnderecos || state.modoEntrega!=='novo') return;
    const perfil=lerPerfisEnderecos().find(p=>p.id===id);
    if (!perfil?.enderecos.length) return;
    for (const item of perfil.enderecos) {
        const e=limparEnderecoLocal(item.dados);
        if (!e) continue;
        const b=document.createElement('button');
        b.type='button'; b.className='endereco-opcao';
        b.textContent=[e.logradouro+' nº '+e.numero,e.complemento,e.bairro,e.cidade+'/'+e.uf].filter(Boolean).join(' · ');
        b.addEventListener('click',()=>usarEnderecoSalvo(e));
        lista.append(b);
    }
    painel.hidden=!lista.childElementCount;
}

async function apagarEnderecosDesteNavegador() {
    const id=await chaveEnderecoLocal(identidadeEndereco(state.cliente)).catch(()=>null);
    if (!id) return;
    guardarPerfisEnderecos(lerPerfisEnderecos().filter(p=>p.id!==id));
    document.getElementById('lembrarEndereco').checked=false;
    await mostrarEnderecosSalvos();
}

let buscaRuaTimer;
let buscaRuaAbort;
let buscaCepAbort;
const cacheRuas = new Map();
function limparSugestoesDeRua() {
    clearTimeout(buscaRuaTimer);
    buscaRuaAbort?.abort();
    buscaCepAbort?.abort();
    document.getElementById('sugestoesRuas').replaceChildren();
    document.getElementById('ruaStatus').textContent='';
}

function cidadeUnicaDaEntrega() {
    const locais = new Map();
    for (const z of state.zonasEntrega ?? []) {
        if (typeof z?.cidade !== 'string' || typeof z?.uf !== 'string') continue;
        locais.set(textoEnderecoNormal(z.cidade)+'|'+textoEnderecoNormal(z.uf),z);
    }
    return locais.size===1 ? locais.values().next().value : null;
}

function sugerirCidadePadrao() {
    const local=cidadeUnicaDaEntrega();
    if (!local) return;
    const cid=document.getElementById('cidade'), uf=document.getElementById('uf');
    if (!cid.value && !uf.value) { cid.value=local.cidade; uf.value=local.uf; }
}

function aplicarRuaViaCep(d, aplicarCep = false) {
    if (!d || d.erro || typeof d.localidade !== 'string' || !/^[A-Z]{2}$/.test(d.uf || '')) return false;
    for (const [id,chave] of [['logradouro','logradouro'],['bairro','bairro'],['cidade','localidade'],['uf','uf']])
        if (typeof d[chave]==='string' && (aplicarCep || d[chave].trim())) document.getElementById(id).value=d[chave].slice(0,120);
    if (aplicarCep && /^\d{5}-\d{3}$/.test(d.cep ?? '')) document.getElementById('cep').value=d.cep;
    return true;
}

function agendarBuscaRuas() {
    limparSugestoesDeRua();
    if (state.modoEntrega!=='novo') return;
    const rua=document.getElementById('logradouro').value.trim();
    const cidade=document.getElementById('cidade').value.trim();
    const uf=document.getElementById('uf').value.trim().toUpperCase();
    const info=document.getElementById('ruaStatus');
    if (rua.length<4) return;
    if (!/^[A-Z]{2}$/.test(uf) || cidade.length<3) {
        info.textContent='Informe a cidade e a UF para ver sugestões de ruas.';
        return;
    }
    if (!/^[\p{L}\p{N} .'-]{4,90}$/u.test(rua) || !/^[\p{L} .'-]{3,80}$/u.test(cidade)) return;
    buscaRuaTimer=setTimeout(()=>buscarRuas(rua,cidade,uf),600);
}

async function buscarRuas(rua,cidade,uf) {
    const info=document.getElementById('ruaStatus'), lista=document.getElementById('sugestoesRuas');
    const ctrl=new AbortController(); buscaRuaAbort=ctrl;
    const timeout=setTimeout(()=>ctrl.abort(),5500);
    const uri='https://viacep.com.br/ws/'+uf+'/'+encodeURIComponent(cidade)+'/'+encodeURIComponent(rua)+'/json/';
    info.textContent='Buscando sugestões de ruas...';
    try {
        let dados=cacheRuas.get(uri);
        if (!dados) {
            const r=await fetch(uri,{signal:ctrl.signal,credentials:'omit',referrerPolicy:'no-referrer'});
            if (!r.ok) throw new Error('Busca indisponível.');
            const json=await r.json();
            if (!Array.isArray(json)) throw new Error('Resposta inválida.');
            dados=json.slice(0,25);
            if (cacheRuas.size>=40) cacheRuas.clear();
            cacheRuas.set(uri,dados);
        }
        if (ctrl.signal.aborted || buscaRuaAbort!==ctrl || state.modoEntrega!=='novo') return;
        const ceps=new Set();
        for (const item of dados) {
            if (!item || typeof item.logradouro!=='string' || !item.logradouro.trim() ||
                typeof item.localidade!=='string' || textoEnderecoNormal(item.localidade)!==textoEnderecoNormal(cidade) ||
                item.uf!==uf || !/^\d{5}-\d{3}$/.test(item.cep || '') || ceps.has(item.cep)) continue;
            ceps.add(item.cep);
            const b=document.createElement('button'); b.type='button'; b.className='endereco-opcao';
            b.textContent=[item.logradouro,typeof item.bairro==='string'?item.bairro:'',item.cep].filter(Boolean).join(' · ');
            b.addEventListener('click',()=>{
                limparSugestoesDeRua();
                if (aplicarRuaViaCep(item,true)) {
                    document.getElementById('cepStatus').textContent='Rua selecionada. Confira o número e o bairro.';
                    document.getElementById('numero').focus();
                }
            });
            lista.append(b);
            if (ceps.size===6) break;
        }
        info.textContent=ceps.size?'Selecione uma rua para preencher o endereço.':'Não encontrei sugestões. Você pode preencher manualmente.';
    } catch {
        if (buscaRuaAbort===ctrl && !ctrl.signal.aborted)
            info.textContent='Sugestões indisponíveis. Você pode preencher manualmente.';
    } finally {
        clearTimeout(timeout);
        if (buscaRuaAbort===ctrl && info.textContent==='Buscando sugestões de ruas...') info.textContent='';
    }
}
async function buscarCep(cep) {
    const digits=onlyDigits(cep);
    if (digits.length!==8) return;
    limparSugestoesDeRua();
    const ctrl=new AbortController(); buscaCepAbort=ctrl;
    const tempo=setTimeout(()=>ctrl.abort(),5500);
    const status=document.getElementById('cepStatus');
    status.textContent='Buscando endereço...';
    try {
        const resp=await fetch(`https://viacep.com.br/ws/${digits}/json/`,
            {signal:ctrl.signal,credentials:'omit',referrerPolicy:'no-referrer'});
        if (!resp.ok) throw new Error();
        const d=await resp.json();
        if (ctrl.signal.aborted || buscaCepAbort!==ctrl || onlyDigits(document.getElementById('cep').value)!==digits) return;
        if (aplicarRuaViaCep(d)) {
            status.textContent=d.logradouro ? 'CEP localizado. Confira o número.' : 'CEP localizado. Digite o nome da rua.';
            document.getElementById(d.logradouro?'numero':'logradouro').focus();
        } else status.textContent='CEP não encontrado. Confira ou preencha manualmente.';
    } catch {
        if (buscaCepAbort===ctrl) status.textContent='Não consegui consultar o CEP. Preencha manualmente.';
    } finally { clearTimeout(tempo); }
}

function selecionarModoEntrega(modo) {
    state.modoEntrega = modo;
    document.querySelectorAll('.address-tab').forEach(t => {
        const ativa = t.dataset.modo === modo;
        t.classList.toggle('active', ativa);
        t.setAttribute('aria-pressed', String(ativa));
    });
    document.querySelectorAll('.address-panel').forEach(p => p.classList.add('hidden'));

    if (modo === 'retirada') {
        limparSugestoesDeRua();
        document.getElementById('panelRetirada').classList.remove('hidden');
    } else {
        document.getElementById('panelNovo').classList.remove('hidden');
        sugerirCidadePadrao();
        void mostrarEnderecosSalvos();
    }
}

function capturarEndereco() {
    if (state.modoEntrega === 'retirada') {
        state.endereco = { retirada: true, texto: state.enderecoLoja };
    } else {
        state.endereco = {
            cep: document.getElementById('cep').value.trim(),
            logradouro: document.getElementById('logradouro').value.trim(),
            numero: document.getElementById('numero').value.trim(),
            bairro: document.getElementById('bairro').value.trim(),
            cidade: document.getElementById('cidade').value.trim(),
            uf: document.getElementById('uf').value.trim().toUpperCase(),
            complemento: document.getElementById('complemento').value.trim(),
            referencia: document.getElementById('referencia').value.trim()
        };
    }
}

function montarEnderecoString(somenteLinha = false) {
    if (state.modoEntrega === 'retirada') {
        return '';
    }
    const e = state.endereco;
    let partes = [];
    if (e.logradouro) partes.push(e.logradouro);
    if (e.numero) partes.push(`nº ${e.numero}`);
    if (e.complemento) partes.push(e.complemento);
    if (!somenteLinha && e.bairro) partes.push(e.bairro);
    if (!somenteLinha && e.cidade && e.uf) partes.push(`${e.cidade}/${e.uf}`);
    else if (!somenteLinha && e.cidade) partes.push(e.cidade);
    if (!somenteLinha && e.cep) partes.push(`CEP ${e.cep}`);
    if (e.referencia) partes.push(`Ref: ${e.referencia}`);
    return partes.join(', ');
}

const IDENTIFICACAO_LOCAL = 'mc_identificacao_checkout_v1';
const VALIDADE_IDENTIFICACAO_LOCAL = 30 * 24 * 60 * 60 * 1000;

function limparIdentificacaoLocal(dados) {
    if (typeof dados?.nome !== 'string' || typeof dados.telefone !== 'string') return null;
    const nome = dados.nome.trim();
    const telefone = dados.telefone.trim();
    if (nome.length < 2 || nome.length > 100 || !/\p{L}/u.test(nome) ||
        telefone.length > 30 || !/^\+?[0-9() .-]+$/.test(telefone) ||
        !identidadeEndereco({ nome, telefone })) return null;
    return { nome, telefone };
}

function lerIdentificacaoLocal() {
    try {
        const registro = JSON.parse(localStorage.getItem(IDENTIFICACAO_LOCAL));
        if (!registro) return null;
        const agora = Date.now();
        const identificacao = limparIdentificacaoLocal(registro);
        if (identificacao && Number.isSafeInteger(registro.salvoEm) &&
            registro.salvoEm <= agora && agora - registro.salvoEm < VALIDADE_IDENTIFICACAO_LOCAL) return identificacao;
        localStorage.removeItem(IDENTIFICACAO_LOCAL);
    } catch {}
    return null;
}

function memoriaIdentificacaoDoPedido(payload) {
    return document.getElementById('lembrarIdentificacao')?.checked ? limparIdentificacaoLocal(payload) : null;
}

function lembrarIdentificacaoAposPedido(memoria) {
    if (!memoria) return;
    try {
        localStorage.setItem(IDENTIFICACAO_LOCAL, JSON.stringify({ ...memoria, salvoEm: Date.now() }));
    } catch {}
}

function atualizarOpcaoIdentificacaoLocal() {
    document.getElementById('ultimosDadosCliente').hidden = !lerIdentificacaoLocal();
}

function usarUltimosDadosCliente() {
    const identificacao = lerIdentificacaoLocal();
    if (!identificacao) {
        atualizarOpcaoIdentificacaoLocal();
        return;
    }
    document.getElementById('nomeCliente').value = identificacao.nome;
    document.getElementById('telefoneCliente').value = identificacao.telefone;
    capturarCliente();
    document.getElementById('nomeCliente').focus();
    document.getElementById('avisoIdentificacaoLocal').textContent = 'Dados preenchidos. Confira antes de continuar.';
}

function esquecerUltimosDadosCliente() {
    const aviso = document.getElementById('avisoIdentificacaoLocal');
    try {
        localStorage.removeItem(IDENTIFICACAO_LOCAL);
        document.getElementById('lembrarIdentificacao').checked = false;
        atualizarOpcaoIdentificacaoLocal();
        document.getElementById('nomeCliente').focus();
        aviso.textContent = 'Dados salvos apagados deste navegador.';
    } catch {
        aviso.textContent = 'Não foi possível apagar os dados deste navegador.';
    }
}

function capturarCliente() {
    state.cliente.nome = document.getElementById('nomeCliente').value.trim();
    state.cliente.telefone = document.getElementById('telefoneCliente').value.trim();
    registrarTrocaDeIdentidade(state.cliente);
}

/* ===================================================================
   WIZARD — Navegação entre etapas
   =================================================================== */

function irParaEtapa(step) {
    state.step = step;
    steps.forEach(c => c.classList.toggle('active', Number(c.dataset.step) === step));
    if (step === 3) atualizarOpcaoIdentificacaoLocal();
    if (step === 4) selecionarModoEntrega(state.modoEntrega);
    if (step === 5) atualizarTotalPagamento();
    if (step === 6) preencherRevisao();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function validarEtapaAtual() {
    const s = state.step;

    if (s === 1) {
        if (!state.carrinho.length) {
            showToast('Adicione pelo menos 1 produto.', 'error');
            return false;
        }
    }

    if (s === 2) {
        if (!state.carrinho.length) {
            showToast('Seu carrinho está vazio.', 'error');
            return false;
        }
        state.observacao = document.getElementById('observacao').value.trim();
    }

    if (s === 3) {
        const nome = document.getElementById('nomeCliente').value.trim();
        const telefone = document.getElementById('telefoneCliente').value.trim();

        if (nome.length < 2 || !/\p{L}/u.test(nome)) {
            showToast('Informe o nome do cliente.', 'error');
            document.getElementById('nomeCliente').focus();
            return false;
        }
        const digitos = onlyDigits(telefone);
        const nacional = (/^55[0-9]{10,11}$/.test(digitos)) ? digitos.slice(2) : digitos;
        if (!/^\+?[0-9() .-]+$/.test(telefone) || !/^[1-9][1-9](?:9[0-9]{8}|[2-5][0-9]{7})$/.test(nacional)) {
            showToast('Informe o telefone com DDD.', 'error');
            document.getElementById('telefoneCliente').focus();
            return false;
        }
        capturarCliente();
    }

    if (s === 4) {
        if (!state.modoEntrega) {
            showToast('Selecione um modo de entrega.', 'error');
            return false;
        }
        if (state.modoEntrega === 'novo') {
            const obrig = ['cep', 'logradouro', 'numero', 'bairro', 'cidade', 'uf'];
            for (const id of obrig) {
                const el = document.getElementById(id);
                if (!el.value.trim()) {
                    showToast('Preencha todos os campos de endereço obrigatórios.', 'error');
                    el.focus();
                    return false;
                }
            }
        }
        capturarEndereco();
        atualizarTaxaEntrega();
        if (state.modoEntrega === 'novo' && state.taxaEntrega === null) {
            showToast('Ainda não entregamos neste bairro. Você pode escolher retirada.', 'error');
            return false;
        }
    }

    if (s === 5) {
        const campoCupom = document.getElementById('codigoCupom');
        if (campoCupom.value.trim() && !cupomAtual()) {
            estadoCupom('Aplique o cupom ou apague o código para continuar.', true);
            campoCupom.focus();
            return false;
        }
        if (getResumo().total <= 0) {
            estadoCupom('Este pedido precisa ter um valor a pagar. Remova o cupom ou ajuste o carrinho.', true);
            return false;
        }
        if (!state.formaPagamento) {
            showToast('Selecione a forma de pagamento.', 'error');
            return false;
        }

        if (state.formaPagamento === 1) {
            const trocoInput = document.getElementById('trocoPara');
            const trocoValor = parseFloat(trocoInput.value);
            const { total } = getResumo();

            if (!trocoInput.value.trim() || isNaN(trocoValor) || trocoValor <= 0) {
                showToast('Informe com quanto o cliente vai pagar em dinheiro.', 'error');
                trocoInput.focus();
                return false;
            }

            if (trocoValor < total) {
                showToast(`O valor informado (${formatCurrency(trocoValor)}) é menor que o total do pedido (${formatCurrency(total)}). Informe um valor igual ou maior.`, 'error');
                trocoInput.focus();
                return false;
            }

            state.trocoPara = trocoValor;
        } else {
            state.trocoPara = 0;
        }
    }

    return true;
}

/* ===================================================================
   REVISÃO (Etapa 6)
   =================================================================== */

function preencherRevisao() {
    const { subtotal, taxaEntrega, desconto, total } = getResumo();
    const elemento = (tag, texto, classe) => {
        const el = document.createElement(tag);
        if (texto !== undefined) el.textContent = texto;
        if (classe) el.className = classe;
        return el;
    };
    const linhas = (id, textos) => {
        document.getElementById(id).replaceChildren(...textos.filter(Boolean).map(texto => elemento('p', texto)));
    };
    const retirada = state.modoEntrega === 'retirada';
    linhas('reviewCliente', [state.cliente.nome, state.cliente.telefone]);
    document.getElementById('reviewModoEntrega').textContent = retirada ? 'Retirada na loja' : 'Entrega';
    document.getElementById('reviewEndereco').textContent = retirada ? (state.enderecoLoja || '') : montarEnderecoString();
    document.getElementById('reviewItens').replaceChildren(...state.carrinho.map(item => {
        const linha = elemento('li');
        linha.append(elemento('span', item.quantidade + ' ×', 'revisao-qtd'),
            elemento('span', item.nome + (item.detalhesCombo ? ' • ' + item.detalhesCombo : '')),
            elemento('strong', formatCurrency(item.quantidade * item.preco), 'revisao-preco'));
        return linha;
    }));
    const observacao = document.getElementById('reviewObservacao');
    observacao.hidden = !state.observacao;
    observacao.textContent = state.observacao ? 'Observação: ' + state.observacao : '';
    linhas('reviewPagamento', [FORMAS_PAGAMENTO[state.formaPagamento],
        state.trocoPara > 0 ? 'Troco para: ' + formatCurrency(state.trocoPara) : '']);
    const valor = (rotulo, texto, classe) => {
        const linha = elemento('div', undefined, classe);
        linha.append(elemento('dt', rotulo), elemento('dd', texto));
        return linha;
    };
    document.getElementById('reviewValores').replaceChildren(
        valor('Subtotal', formatCurrency(subtotal)),
        valor(retirada ? 'Taxa de entrega' : 'Entrega', retirada ? 'Sem taxa' : formatCurrency(taxaEntrega)),
        ...(desconto > 0 ? [valor('Desconto do cupom', '−' + formatCurrency(desconto), 'revisao-desconto')] : []),
        valor('Total', formatCurrency(total), 'revisao-total')
    );
}

function montarPayload() {
    return {
        nome: state.cliente.nome, telefone: state.cliente.telefone, modoEntrega: state.modoEntrega,
        enderecoEntrega: montarEnderecoString(true),
        ...(state.modoEntrega === 'novo' ? {
            cidade: state.endereco.cidade, uf: state.endereco.uf,
            bairro: state.endereco.bairro, cep: state.endereco.cep
        } : {}), observacao: state.observacao, formaPagamento: state.formaPagamento,
        trocoPara: state.trocoPara, totalEsperado: getResumo().total,
        ...(cupomAtual() ? { codigoCupom: cupomAtual().codigo } : {}),
        itens: state.carrinho.map(itemParaApi)
    };
}


const ESTADOS_ACOMPANHAMENTO = ['recebido', 'em_preparo', 'pronto', 'saiu_entrega', 'concluido', 'cancelado'];
const ACOMPANHAMENTO_SESSAO = 'mc_pedido_acompanhamento_v1';
const ACOMPANHAMENTO_INTERVALO = 15_000;
let pedidoAcompanhado = null;
let acompanhamentoPendente = false;
let acompanhamentoTimer = null;

function guardarAcompanhamento(pedido) {
    try { sessionStorage.setItem(ACOMPANHAMENTO_SESSAO, JSON.stringify(pedido)); } catch {}
}

function exibirStatusAcompanhamento() {
    const p = pedidoAcompanhado;
    if (!p) return;
    const rotulos = ['Recebido', 'Em preparação', p.modoEntrega === 'retirada' ? 'Pronto para retirar' : 'Pronto para entrega',
        'Saiu para entrega', p.modoEntrega === 'retirada' ? 'Retirado' : 'Entregue', 'Cancelado'];
    const indice = ESTADOS_ACOMPANHAMENTO.indexOf(p.status);
    const status = document.getElementById('statusAcompanhamento');
    const rotulo = rotulos[indice] || 'Recebido';
    if (status.textContent !== rotulo) status.textContent = rotulo;
    status.dataset.estado = p.status;
    document.getElementById('passoPronto').textContent = rotulos[2];
    document.getElementById('passoSaiuEntrega').hidden = p.modoEntrega === 'retirada';
    document.getElementById('passoConcluido').textContent = rotulos[4];
    document.getElementById('linhaAcompanhamento').hidden = p.status === 'cancelado';
    document.querySelectorAll('#linhaAcompanhamento li').forEach((li, i) => {
        li.classList.toggle('concluida', i < indice);
        li.classList.toggle('atual', i === indice);
        if (i === indice) li.setAttribute('aria-current', 'step');
        else li.removeAttribute('aria-current');
    });
}



let pedidoSms = null, desafioSms = null, pausaSmsAte = 0;
function exibirSmsPedido(p, permitido) {
    const area = document.getElementById('fidelidadeSmsPedido');
    if (!permitido || pedidoSms !== p) {
        pedidoSms = permitido ? p : null;
        desafioSms = null;
        pausaSmsAte = 0;
        document.getElementById('formSmsPedido').hidden = true;
        document.getElementById('avisoSmsPedido').textContent = '';
        document.getElementById('codigoSmsPedido').value = '';
    }
    area.hidden = !permitido;
}
async function acionarSmsPedido(e) {
    const confirmar = e.type === 'submit';
    e.preventDefault();
    const p = pedidoSms;
    if (!p || p !== pedidoAcompanhado || document.getElementById('fidelidadeSmsPedido').hidden) return;
    const envio = document.getElementById('btnSmsPedido');
    const confirmarBtn = document.getElementById('btnConfirmarSmsPedido');
    if (envio.disabled || confirmarBtn.disabled) return;
    const form = document.getElementById('formSmsPedido');
    const campo = document.getElementById('codigoSmsPedido');
    const aviso = document.getElementById('avisoSmsPedido');
    if (confirmar && (!desafioSms || !/^[0-9]{4,10}$/.test(campo.value))) return;
    if (!confirmar && Date.now() < pausaSmsAte) {
        aviso.textContent = 'Aguarde um minuto antes de solicitar outro código.';
        return;
    }
    envio.disabled = confirmarBtn.disabled = true;
    const cancelar = new AbortController();
    const timer = setTimeout(() => cancelar.abort(), 12000);
    try {
        const rota = confirmar ? '/verificar' : '/enviar';
        const payload = {chaveEnvio:p.chave};
        if (confirmar) Object.assign(payload, {desafio:desafioSms,codigo:campo.value});
        if (!confirmar) pausaSmsAte = Date.now() + 60000;
        const r = await fetch(ENDPOINTS.smsFidelidade+rota,{
            method:'POST',cache:'no-store',signal:cancelar.signal,
            headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
        });
        if (pedidoSms !== p) return;
        if (!r.ok) {
            if (r.status === 429) {aviso.textContent='Limite de tentativas. Tente mais tarde.';return;}
            if (confirmar && r.status === 422) {aviso.textContent='Código inválido ou expirado.';return;}
            if (!confirmar && r.status === 422) {aviso.textContent='O celular deste pedido não está apto a receber o código.';return;}
            throw new Error();
        }
        const dados = await r.json();
        if (pedidoSms !== p) return;
        if (confirmar) {
            if (!Number.isSafeInteger(dados.saldo) || dados.saldo < 0) throw new Error();
            desafioSms = null; campo.value = ''; form.hidden = true;
            aviso.textContent = 'Saldo: ' + dados.saldo + (dados.saldo === 1 ? ' ponto.' : ' pontos.');
        } else {
            if (!/^[a-f0-9-]{36}$/i.test(dados.desafio) || !/^[0-9]{2}$/.test(dados.terminaEm)) throw new Error();
            desafioSms = dados.desafio; campo.value = ''; form.hidden = false;
            aviso.textContent = 'Código enviado ao celular com final ' + dados.terminaEm + '.';
            campo.focus();
        }
    } catch {
        if (pedidoSms === p) aviso.textContent = 'SMS indisponível no momento. Tente mais tarde.';
    } finally {
        clearTimeout(timer);
        envio.disabled = confirmarBtn.disabled = false;
    }
}

function exibirParticipacao(p, data = {}) {
    const box = document.getElementById('participacaoPedido');
    const form = document.getElementById('formAvaliacaoPedido');
    const aviso = document.getElementById('avisoAvaliacaoPedido');
    const pontos = document.getElementById('pontosDoPedido');
    const concluido = p.status === 'concluido';
    const pode = concluido && data.podeAvaliar === true;
    const ja = concluido && data.jaAvaliado === true;
    const credito = concluido && Number.isInteger(data.pontosDoPedido) && data.pontosDoPedido > 0
        ? data.pontosDoPedido : 0;
    const sms = concluido && data.podeVerificarSms === true;
    box.hidden = !(pode || ja || credito || sms);
    exibirSmsPedido(p, sms);
    form.hidden = !pode;
    aviso.textContent = ja ? 'Avaliação registrada. Obrigado!' : '';
    pontos.hidden = !credito;
    pontos.textContent = credito ? 'Fidelidade: +' + credito + (credito === 1 ? ' ponto neste pedido.' : ' pontos neste pedido.') : '';
}

async function enviarAvaliacaoPedido(evento) {
    evento.preventDefault();
    const p = pedidoAcompanhado;
    const form = document.getElementById('formAvaliacaoPedido');
    const btn = document.getElementById('btnEnviarAvaliacaoPedido');
    if (!p || form.hidden || btn.disabled || p.status !== 'concluido') return;
    const aviso = document.getElementById('avisoAvaliacaoPedido');
    const nota = Number(document.getElementById('notaPedido').value);
    if (!Number.isInteger(nota) || nota < 1 || nota > 5) return;
    btn.disabled = true;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 8000);
    try {
        const r = await fetch(ENDPOINTS.avaliar, {
            method:'POST', cache:'no-store', signal:abort.signal, headers:{'Content-Type':'application/json'},
            body:JSON.stringify({chaveEnvio:p.chave, nota, comentario:document.getElementById('comentarioPedido').value.trim()})
        });
        if (pedidoAcompanhado !== p) return;
        if (r.status === 404) {
            exibirParticipacao(p);
            document.getElementById('infoAcompanhamento').textContent = 'A avaliação não está disponível para este pedido.';
            return;
        }
        if (!r.ok || (await r.json()).avaliado !== true) throw new Error('Avaliação não confirmada.');
        form.hidden = true;
        aviso.textContent = 'Avaliação registrada. Obrigado!';
        form.reset();
    } catch {
        if (pedidoAcompanhado === p) aviso.textContent = 'Não foi possível confirmar. Tente novamente.';
    } finally {
        clearTimeout(timer);
        btn.disabled = false;
    }
}

async function atualizarAcompanhamento() {
    const p = pedidoAcompanhado;
    const tela = document.getElementById('acompanhamentoPedido');
    if (!p || tela.hidden || acompanhamentoPendente) return;
    clearTimeout(acompanhamentoTimer);
    acompanhamentoPendente = true;
    const btn = document.getElementById('btnAtualizarAcompanhamento');
    const info = document.getElementById('infoAcompanhamento');
    btn.disabled = true;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 7000);
    let espera = ACOMPANHAMENTO_INTERVALO;
    try {
        const r = await fetch(ENDPOINTS.acompanhar, {
            method: 'POST', cache: 'no-store', signal: abort.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chaveEnvio: p.chave, incluirDespacho: true })
        });
        if (r.status === 429) espera = 30_000;
        if (!r.ok) throw new Error('Consulta indisponível.');
        const data = await r.json();
        if (pedidoAcompanhado !== p) return;
        if (data.numeroPedido !== p.numero || !ESTADOS_ACOMPANHAMENTO.includes(data.status) ||
            !['retirada', 'entrega'].includes(data.modoEntrega)) throw new Error('Consulta inválida.');
        p.status = data.status;
        p.modoEntrega = data.modoEntrega;
        guardarAcompanhamento(p);
        exibirStatusAcompanhamento();
        exibirParticipacao(p, data);
        info.textContent = 'Consultado às ' + new Date().toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' }) + '.';
    } catch {
        if (pedidoAcompanhado === p) exibirParticipacao(p);
        if (pedidoAcompanhado === p) info.textContent = 'Não foi possível atualizar agora. Mostrando o último status conhecido.';
    } finally {
        clearTimeout(timer);
        acompanhamentoPendente = false;
        btn.disabled = false;
        const terminal = pedidoAcompanhado === p && ['cancelado', 'concluido'].includes(p.status);
        if (!tela.hidden && !terminal) acompanhamentoTimer = setTimeout(atualizarAcompanhamento, espera);
    }
}

function abrirAcompanhamento(pedido) {
    pedidoAcompanhado = pedido;
    guardarAcompanhamento(pedido);
    const tela = document.getElementById('acompanhamentoPedido');
    document.getElementById('formPedido').hidden = true;
    tela.hidden = false;
    document.getElementById('linkAcompanhamento').hidden = false;
    document.getElementById('reciboConvidado').textContent =
        'Pedido ' + pedido.numero + ' • Total ' + formatCurrency(pedido.total) + ' • Pagamento no recebimento';
    document.getElementById('infoAcompanhamento').textContent = 'Consultando o status...';
    document.getElementById('btnNovoPedido').textContent = state.pedidoRegistrado ? 'Novo pedido' : 'Voltar ao cardápio';
    exibirStatusAcompanhamento();
    exibirParticipacao(pedido);
    document.getElementById('tituloAcompanhamento').focus({ preventScroll: true });
    window.scrollTo(0, 0);
    void atualizarAcompanhamento();
}

function restaurarAcompanhamento() {
    try {
        const p = JSON.parse(sessionStorage.getItem(ACOMPANHAMENTO_SESSAO) || 'null');
        if (!p || !/^[a-f0-9-]{36}$/i.test(p.chave) || typeof p.numero !== 'string' || p.numero.length > 45 ||
            !Number.isFinite(p.total) || !ESTADOS_ACOMPANHAMENTO.includes(p.status)) return;
        abrirAcompanhamento(p);
    } catch {}
}

function voltarDoAcompanhamento() {
    clearTimeout(acompanhamentoTimer);
    document.getElementById('acompanhamentoPedido').hidden = true;
    document.getElementById('formPedido').hidden = false;
    if (state.pedidoRegistrado) resetarPedido();
    else window.scrollTo(0, 0);
}

async function enviarPedido(e) {
    e.preventDefault();
    if (state.step !== 6 || state.pedidoEmEnvio || state.pedidoRegistrado) return;
    if (!podeEnviarPedido()) {
        showToast('Não foi possível confirmar que a loja está aceitando pedidos.', 'error');
        return;
    }

    const btn = document.getElementById('btnEnviar');
    state.pedidoEmEnvio = true;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Enviando...';

    try {
        const antes = montarPayload();
        await verificarStatusLoja();
        if (!podeEnviarPedido()) {
            showToast('Pedidos indisponíveis. Seu carrinho foi mantido.', 'error');
            return;
        }
        const payload = montarPayload();
        if (payload.totalEsperado !== antes.totalEsperado ||
            (payload.modoEntrega === 'novo' && state.taxaEntrega === null)) {
            preencherRevisao();
            showToast('A taxa de entrega mudou ou ficou indisponível. Confira o novo total.', 'error');
            return;
        }
        const conteudo = JSON.stringify(payload);
        if (!state.tentativa || state.tentativa.conteudo !== conteudo) {
            if (state.tentativa?.incerta) {
                showToast('O envio anterior pode ter sido recebido. Restaure os dados anteriores ou consulte a loja.', 'error');
                return;
            }
            state.tentativa = { conteudo, chave: crypto.randomUUID(), incerta: false };
        }
        const memoriaEndereco = memoriaEnderecoDoPedido(payload);
        const memoriaIdentificacao = memoriaIdentificacaoDoPedido(payload);
        state.tentativa.incerta = true;
        const resp = await fetch(ENDPOINTS.criarPedido, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, chaveEnvio: state.tentativa.chave })
        });
        const data = await resp.json().catch(() => null);

        if (resp.ok && data?.numeroPedido && typeof data.valorTotal === 'number') {
            state.pedidoRegistrado = true;
            void lembrarEnderecoAposPedido(memoriaEndereco);
            lembrarIdentificacaoAposPedido(memoriaIdentificacao);
            abrirAcompanhamento({ chave: state.tentativa.chave, numero: data.numeroPedido,
                total: data.valorTotal, modoEntrega: payload.modoEntrega === 'retirada' ? 'retirada' : 'entrega', status: 'recebido' });
            document.querySelectorAll('[data-prev]').forEach(b => b.disabled = true);
            showToast('Pedido recebido!', 'success');
            return;
        }
        if ((resp.status === 400 || resp.status === 409 || resp.status === 422) && data) state.tentativa.incerta = false;
        if (payload.codigoCupom && resp.status === 409 && data) {
            invalidarCupom();
            irParaEtapa(5);
            estadoCupom(data.mensagem || 'O desconto mudou. Consulte o cupom de novo.', true);
            return;
        }
        showToast(data?.mensagem || 'Erro ao criar pedido.', 'error');
    } catch (err) {
        showToast(err.message || 'Sem conexão com o servidor.', 'error');
    } finally {
        state.pedidoEmEnvio = false;
        atualizarBloqueioHorario();
    }
}

let identificadorCotacaoCupom = 0;
function itemParaApi(i) {
    return {produtoId:i.produtoId, quantidade:i.quantidade, ...(i.escolhasCombo ? {escolhasCombo:i.escolhasCombo} : {})};
}

function itensCupom() {
    return state.carrinho.map(i => ({ ...itemParaApi(i), preco: i.preco }));
}

function cupomAtual() {
    const c = state.cupom;
    return c && c.itens === JSON.stringify(itensCupom()) ? c : null;
}

function estadoCupom(mensagem, erro = false) {
    const aviso = document.getElementById('avisoCupom');
    aviso.textContent = mensagem;
    aviso.classList.toggle('cupom-erro', erro);
}

function invalidarCupom() {
    identificadorCotacaoCupom++;
    state.cupom = null;
    document.getElementById('btnAplicarCupom').disabled = false;
    document.getElementById('btnAplicarCupom').textContent = 'Aplicar';
}

async function aplicarCupom() {
    const campo = document.getElementById('codigoCupom');
    const botao = document.getElementById('btnAplicarCupom');
    if (cupomAtual()) {
        invalidarCupom();
        campo.value = '';
        estadoCupom('');
        atualizarTotalPagamento();
        return;
    }
    if (!state.cuponsCheckout || botao.disabled) return;
    const codigo = campo.value.trim();
    if (codigo.length === 0 || codigo.length > 30) {
        estadoCupom('Informe o código do cupom.', true);
        return;
    }
    if (!podeEnviarPedido()) {
        estadoCupom('A loja não está aceitando pedidos agora.', true);
        return;
    }
    const itens = itensCupom();
    const assinatura = JSON.stringify(itens);
    const vez = ++identificadorCotacaoCupom;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6500);
    botao.disabled = true;
    estadoCupom('Conferindo cupom…');
    try {
        const resposta = await fetch(ENDPOINTS.cotarCupom, {
            method:'POST', headers:{'Content-Type':'application/json'}, cache:'no-store', signal:ctrl.signal,
            body:JSON.stringify({codigo,itens:itens.map(itemParaApi)})
        });
        const dados = await resposta.json().catch(() => null);
        if (vez !== identificadorCotacaoCupom || campo.value.trim() !== codigo ||
            assinatura !== JSON.stringify(itensCupom()) || state.step !== 5) return;
        if (!resposta.ok) {
            estadoCupom(resposta.status === 429 ? 'Aguarde um instante antes de tentar novamente.' :
                dados?.mensagem || 'Não foi possível conferir o cupom agora.', true);
            return;
        }
        const { subtotal, taxaEntrega } = getResumo();
        const centavos = n => Math.round(n * 100);
        if (!Number.isFinite(dados?.subtotal) || centavos(dados.subtotal) !== centavos(subtotal)) {
            estadoCupom('O preço dos itens mudou. Confira o carrinho antes de tentar novamente.', true);
            return;
        }
        if (!Number.isFinite(dados?.desconto) || dados.desconto <= 0 || centavos(dados.desconto) > centavos(subtotal) ||
            centavos(subtotal + taxaEntrega - dados.desconto) <= 0) {
            estadoCupom('O cupom não se aplica a este valor. Confira o carrinho.', true);
            return;
        }
        state.cupom = { codigo, desconto:dados.desconto, itens:assinatura };
        estadoCupom('Cupom aplicado.');
        atualizarTotalPagamento();
    } catch {
        if (vez === identificadorCotacaoCupom) estadoCupom('Não foi possível conferir o cupom agora.', true);
    } finally {
        clearTimeout(timer);
        if (vez === identificadorCotacaoCupom) botao.disabled = false;
    }
}

function atualizarTotalPagamento() {
    const {total, desconto} = getResumo();
    const cupom = cupomAtual();
    document.getElementById('pagamentoCupom').hidden = !state.cuponsCheckout;
    document.getElementById('btnAplicarCupom').textContent = cupom ? 'Remover' : 'Aplicar';
    document.getElementById('descontoPagamento').hidden = !desconto;
    document.getElementById('valorDescontoPagamento').textContent = desconto ? '−' + formatCurrency(desconto) : '';
    document.getElementById('totalPagamento').textContent = formatCurrency(total);
    if (state.formaPagamento === 1) atualizarTrocoInfo();
    document.getElementById('taxaCheckoutTexto').textContent = state.modoEntrega === 'retirada' ? 'Sem taxa na retirada' :
        state.taxaEntrega === null ? 'Entrega indisponível' : formatCurrency(state.taxaEntrega);
}

let animacaoCarrinho;
document.getElementById('btnAplicarCupom').addEventListener('click', aplicarCupom);
document.getElementById('codigoCupom').addEventListener('input', () => {
    invalidarCupom();
    estadoCupom('');
    atualizarTotalPagamento();
});
document.getElementById('codigoCupom').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); void aplicarCupom(); }
});

function animarCarrinhoFlutuante() {
    const botao = document.getElementById('btnIrCarrinho');
    if (!botao.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    animacaoCarrinho?.cancel();
    animacaoCarrinho = botao.animate(
        [{transform:'scale(1)'},{transform:'scale(1.065)'},{transform:'scale(1)'}],
        {duration:320,easing:'ease-out'});
}

let capturarEscolhasCombo = null;
function abrirDetalhesProduto(id) {
    const p = state.produtos.find(x => x.id === id);
    if (!p) return;
    produtoDetalhado = id;
    const dialogo = document.getElementById('produtoDetalhes');
    const conteudo = document.getElementById('conteudoProdutoDetalhes');
    document.getElementById('tituloProdutoDetalhes').textContent = p.nome;
    const descricao = document.createElement('p');
    descricao.textContent = p.descricao || 'Sem descrição cadastrada.';
    const disponibilidade = document.createElement('p');
    disponibilidade.className = 'produto-detalhes-disponibilidade';
    disponibilidade.textContent = p.estoque > 0 ? 'Disponível em estoque' : 'Sem estoque';
    const preco = document.createElement('p');
    preco.className = 'produto-detalhes-preco';
    if (ofertaVigente(p)) {
        const anterior = document.createElement('del');
        anterior.textContent = formatCurrency(p.preco);
        preco.append(anterior, ' ', formatCurrency(p.precoPromocional));
    } else preco.textContent = formatCurrency(p.preco);
    conteudo.replaceChildren();
    if (p.imagemUrl) {
        const imagem = document.createElement('img');
        imagem.alt = '';
        imagem.src = API_BASE + p.imagemUrl;
        conteudo.append(imagem);
    }
    conteudo.append(descricao, disponibilidade, preco);
    capturarEscolhasCombo = Array.isArray(p.combo) ? MenuCombo.campos(document,conteudo,p,API_BASE) : null;
    atualizarBloqueioHorario();
    if (!dialogo.open) dialogo.showModal();
}

document.getElementById('produtoDetalhes').addEventListener('close', () => {
    produtoDetalhado = null;
    capturarEscolhasCombo = null;
});
document.getElementById('adicionarProdutoDetalhes').addEventListener('click', async () => {
    if (produtoDetalhado === null || detalheEmEnvio) return;
    const id = produtoDetalhado;
    const escolha = capturarEscolhasCombo?.() ?? null;
    if (capturarEscolhasCombo && !escolha) {
        showToast('Selecione todos os sabores. Para repetir um gelo, precisa ter duas unidades.', 'error');
        return;
    }
    detalheEmEnvio = true;
    atualizarBloqueioHorario();
    try {
        if (await adicionarAoCarrinho(id, escolha) && produtoDetalhado === id) document.getElementById('produtoDetalhes').close();
    } finally {
        detalheEmEnvio = false;
        atualizarBloqueioHorario();
    }
});

listaProdutos.addEventListener('click', (e) => {
    const detalhes = e.target.closest('[data-detalhes-id]');
    if (detalhes) { abrirDetalhesProduto(Number(detalhes.dataset.detalhesId)); return; }
    const adicionar = e.target.closest('[data-produto-id]');
    if (adicionar && !adicionar.disabled) void adicionarAoCarrinho(Number(adicionar.dataset.produtoId));
});

document.getElementById('btnIrCarrinho').addEventListener('click', async () => {
    if (!state.carrinho.length || !await confirmarCarrinhoDisponivel() ||
        state.step !== 1 || document.getElementById('formPedido').hidden) return;
    irParaEtapa(2);
    document.getElementById('tituloCarrinho').focus({preventScroll:true});
});

document.getElementById('btnUsarUltimosDados').addEventListener('click', usarUltimosDadosCliente);
document.getElementById('btnEsquecerUltimosDados').addEventListener('click', esquecerUltimosDadosCliente);

document.querySelectorAll('[data-next]').forEach(btn => {
    btn.addEventListener('click', () => {
        if (validarEtapaAtual()) irParaEtapa(state.step + 1);
    });
});

document.querySelectorAll('[data-prev]').forEach(btn => {
    btn.addEventListener('click', () => irParaEtapa(state.step - 1));
});

['logradouro','cidade','uf'].forEach(id=>document.getElementById(id).addEventListener('input',agendarBuscaRuas));
document.getElementById('btnApagarEnderecos').addEventListener('click',apagarEnderecosDesteNavegador);

document.getElementById('cep').addEventListener('input', (e) => {
    buscaCepAbort?.abort();
    const d = onlyDigits(e.target.value).slice(0, 8);
    e.target.value = d.replace(/(\d{5})(\d)/, '$1-$2');
    if (d.length === 8) buscarCep(d);
});


document.querySelectorAll('.payment-option').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.payment-option').forEach(x => { x.classList.remove('active'); x.setAttribute('aria-pressed','false'); });
        btn.classList.add('active');
        btn.setAttribute('aria-pressed','true');
        state.formaPagamento = parseInt(btn.dataset.value);
        document.getElementById('formaPagamento').value = state.formaPagamento;
        const trocoGroup = document.getElementById('trocoGroup');
        if (state.formaPagamento === 1) {
            trocoGroup.style.display = '';
            document.getElementById('trocoPara').value = '';
            atualizarTrocoInfo();
        } else {
            trocoGroup.style.display = 'none';
            document.getElementById('trocoPara').value = '';
            state.trocoPara = 0;
        }

        atualizarTotalPagamento();
    });
});

document.querySelectorAll('.address-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        selecionarModoEntrega(tab.dataset.modo);
    });
});

document.getElementById('trocoPara').addEventListener('input', atualizarTrocoInfo);

function atualizarTrocoInfo() {
    const trocoInput = document.getElementById('trocoPara');
    const infoEl = document.getElementById('trocoInfo');
    const valor = parseFloat(trocoInput.value);
    const { total } = getResumo();

    if (!trocoInput.value.trim() || isNaN(valor) || valor <= 0) {
        infoEl.textContent = 'Informe o valor que o cliente vai pagar em dinheiro.';
        infoEl.style.color = 'var(--muted)';
        return;
    }

    if (valor < total) {
        infoEl.textContent = `⚠️ Valor insuficiente. Total do pedido: ${formatCurrency(total)}`;
        infoEl.style.color = 'var(--danger)';
        return;
    }

    if (valor === total) {
        infoEl.textContent = '✅ Valor exato, sem troco.';
        infoEl.style.color = 'var(--success)';
    } else {
        const troco = valor - total;
        infoEl.textContent = `✅ Troco: ${formatCurrency(troco)}`;
        infoEl.style.color = 'var(--success)';
    }
}

document.getElementById('formAvaliacaoPedido').addEventListener('submit', enviarAvaliacaoPedido);
document.getElementById('btnSmsPedido').addEventListener('click', acionarSmsPedido);
document.getElementById('formSmsPedido').addEventListener('submit', acionarSmsPedido);
document.getElementById('formPedido').addEventListener('submit', enviarPedido);
document.getElementById('btnNovoPedido').addEventListener('click', voltarDoAcompanhamento);
document.getElementById('btnAtualizarAcompanhamento').addEventListener('click', atualizarAcompanhamento);
document.getElementById('linkAcompanhamento').addEventListener('click', () => {
    if (pedidoAcompanhado) abrirAcompanhamento(pedidoAcompanhado);
});

try { localStorage.removeItem('devmiranda_cpf_salvo'); } catch {}
carregarProdutos();
carregarCategorias();
renderCarrinho();
irParaEtapa(1);

/* ===================================================================
   BLOQUEIO VISUAL DE PEDIDO FORA DO HORÁRIO
   =================================================================== */

function atualizarTaxaEntrega() {
    const normalizar = (valor) => String(valor ?? '')
        .normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();
    const e = state.endereco ?? {};
    const zona = state.modoEntrega === 'novo' && Array.isArray(state.zonasEntrega) ?
        state.zonasEntrega.find(z => normalizar(z.cidade) === normalizar(e.cidade) &&
            normalizar(z.uf) === normalizar(e.uf) && normalizar(z.bairro) === normalizar(e.bairro)) : null;
    state.taxaEntrega = zona && typeof zona.taxa === 'number' && Number.isFinite(zona.taxa) &&
        zona.taxa >= 0 && zona.taxa <= 1000 ? zona.taxa : null;
}

function podeEnviarPedido() {
    return state.sistemaOnline === true &&
        state.estadoLoja === 'aberta' && state.aceitaPedidos === true && state.checkoutConvidado === true;
}

function atualizarBloqueioHorario() {
    const botao = document.getElementById('btnEnviar');
    const aviso = document.getElementById('avisoForaHorario');
    const bloqueado = !podeEnviarPedido();
    const verCarrinho = document.getElementById('btnIrCarrinho');
    if (verCarrinho) verCarrinho.disabled = bloqueado || !state.carrinho.length;
    document.querySelectorAll('#listaProdutos [data-produto-id], [data-acrescentar-item]').forEach(c => {
        const id = c.dataset?.produtoId;
        c.disabled = bloqueado || (id !== undefined && !state.produtos.some(p => p.id === Number(id) && p.estoque > 0));
    });
    const detalhe = document.getElementById('adicionarProdutoDetalhes');
    if (detalhe) detalhe.disabled = bloqueado || detalheEmEnvio ||
        !state.produtos.some(p => p.id === produtoDetalhado && p.estoque > 0);

    let rotulo = 'Verificando disponibilidade…';
    let mensagem = '';
    if (state.sistemaOnline === false) {
        rotulo = 'Pedidos indisponíveis';
        mensagem = 'Não foi possível conectar à loja. Seu carrinho foi mantido.';
    } else if (podeEnviarPedido()) {
        rotulo = 'Enviar Pedido';
    } else if (state.estadoLoja === 'pausada') {
        rotulo = 'Pedidos pausados';
        mensagem = state.mensagemLoja || 'Pedidos pausados temporariamente.';
    } else if (state.estadoLoja === 'agendamento') {
        rotulo = 'Apenas agendamentos';
        mensagem = state.mensagemLoja || 'A loja está aceitando somente agendamentos.';
    } else if (state.estadoLoja === 'fechada') {
        rotulo = 'Loja fechada';
        mensagem = state.horarioTexto
            ? 'Horário informado pela loja: ' + state.horarioTexto
            : 'A loja está fechada no momento.';
    } else if (state.sistemaOnline === true) {
        rotulo = 'Pedidos indisponíveis';
        mensagem = 'A loja não está aceitando pedidos agora.';
    }

    if (botao) {
        botao.disabled = !podeEnviarPedido() || state.pedidoEmEnvio || state.pedidoRegistrado;
        if (!state.pedidoEmEnvio) {
            botao.textContent = state.pedidoRegistrado ? 'Pedido registrado' : rotulo;
        }
    }
    if (aviso) {
        aviso.textContent = mensagem;
        aviso.style.display = mensagem ? 'block' : 'none';
    }
}

const STORE_STATUS_INTERVAL = 15000;
let consultaStatus = null;

function interpretarStatusLoja(dados) {
    if (!dados || typeof dados !== 'object' || Array.isArray(dados) || dados.online === false) {
        throw new Error('Status da loja indisponível.');
    }
    const temEstado = dados.estado !== undefined;
    const estado = temEstado ? dados.estado
        : dados.aberta === true ? 'aberta' : dados.aberta === false ? 'fechada' : null;
    if (!['aberta', 'fechada', 'pausada', 'agendamento'].includes(estado)) {
        throw new Error('Estado da loja ausente ou inválido.');
    }
    if (dados.aceitaPedidos !== undefined && typeof dados.aceitaPedidos !== 'boolean') {
        throw new Error('Permissão de pedidos inválida.');
    }

    return {
        estado,
        aceitaPedidos: estado === 'aberta' && dados.aberta !== false &&
            (dados.aceitaPedidos === true ||
             (dados.aceitaPedidos === undefined && dados.aberta === true))
    };
}

function aplicarInformacoesDeLoja(dados) {
    state.horarioTexto = '';
    dados = dados && typeof dados === 'object' ? dados : {};
    const nome = document.getElementById('nomeLojaCardapio');
    if (nome && typeof dados.nomeLoja === 'string' && dados.nomeLoja.trim()) nome.textContent = dados.nomeLoja.trim();
    if (typeof dados.enderecoLoja === 'string' && dados.enderecoLoja) {
        state.enderecoLoja = dados.enderecoLoja;
        const texto = document.getElementById('enderecoLojaTexto');
        if (texto) { texto.textContent = dados.enderecoLoja; texto.style.opacity = '1'; }
        const endereco = document.getElementById('enderecoLojaCardapio');
        if (endereco) endereco.textContent = dados.enderecoLoja;
    }
    const abertura = dados.horaAbertura;
    const fechamento = dados.horaFechamento;
    const horaValida = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (dados.diaAberto === true && horaValida.test(abertura) && (horaValida.test(fechamento) || fechamento === '24:00')) {
        const diaSeguinte = fechamento <= abertura || fechamento === '24:00';
        state.horarioTexto = abertura === '00:00' && fechamento === '24:00' ? '24 horas'
            : abertura + ' às ' + (fechamento === '24:00' ? '00:00' : fechamento) + (diaSeguinte ? ' (dia seguinte)' : '');
    }
    const horario = document.getElementById('horarioLojaCardapio');
    if (horario) horario.textContent = state.horarioTexto ||
        (dados.diaAberto === false ? 'Sem atendimento neste dia' : 'Horário não informado');
}

function atualizarIndicadorLoja() {
    const badge = document.getElementById('storeStatus');
    const texto = badge?.querySelector('.status-text');
    const banner = document.getElementById('offlineBanner');
    const bannerTexto = banner?.querySelector('.offline-banner-text');
    let classe = 'offline';
    let rotulo = 'Pedidos indisponíveis';
    let aviso = 'Você pode consultar o cardápio, mas os pedidos estão indisponíveis no momento.';
    if (state.sistemaOnline === true) {
        if (podeEnviarPedido()) {
            classe = 'online'; rotulo = 'Loja Aberta'; aviso = '';
        } else if (state.estadoLoja === 'fechada') {
            rotulo = 'Loja Fechada';
            aviso = state.horarioTexto ? 'Horário informado pela loja: ' + state.horarioTexto : 'Loja fechada no momento.';
        } else if (state.estadoLoja === 'pausada') {
            classe = 'paused'; rotulo = 'Loja Pausada';
            aviso = state.mensagemLoja || 'Pedidos pausados temporariamente.';
        } else if (state.estadoLoja === 'agendamento') {
            classe = 'scheduling'; rotulo = 'Aceitando Agendamentos';
            aviso = state.mensagemLoja || 'A loja está aceitando somente agendamentos.';
        }
    }
    if (badge) {
        badge.className = 'store-status ' + classe;
        badge.style.opacity = '1';
    }
    if (texto) texto.textContent = rotulo;
    if (bannerTexto) bannerTexto.textContent = aviso;
    if (banner) banner.classList.toggle('visible', Boolean(aviso));
    atualizarBloqueioHorario();
}

function verificarStatusLoja() {
    if (consultaStatus) return consultaStatus;
    consultaStatus = consultarStatusLoja().finally(() => { consultaStatus = null; });
    return consultaStatus;
}

async function consultarStatusLoja() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const estavaOffline = state.sistemaOnline === false;
    try {
        const resp = await fetch(`${API_BASE}/api/status`, { signal: ctrl.signal, cache: 'no-store' });
        if (!resp.ok) throw new Error('Status indisponível.');
        const dados = await resp.json();
        const status = interpretarStatusLoja(dados);
        salvarCache(CACHE_KEYS.status, dados);
        state.sistemaOnline = true;
        state.estadoLoja = status.estado;
        state.lojaAberta = status.estado === 'aberta' || status.estado === 'pausada';
        state.aceitaPedidos = status.aceitaPedidos;
        state.checkoutConvidado = dados.checkoutConvidado === true;
        state.cuponsCheckout = dados.cuponsCheckout === true;
        state.zonasEntrega = Array.isArray(dados.zonasEntrega) ?
            dados.zonasEntrega.filter(z => z && typeof z.cidade === 'string' &&
                typeof z.uf === 'string' && typeof z.bairro === 'string') : [];
        const taxaAntes = state.taxaEntrega;
        atualizarTaxaEntrega();
        if (taxaAntes !== state.taxaEntrega) {
            if (state.step === 5) atualizarTotalPagamento();
            if (state.step === 6 && !state.pedidoRegistrado) preencherRevisao();
        }
        state.mensagemLoja = typeof dados.mensagem === 'string' ? dados.mensagem : '';
        aplicarInformacoesDeLoja(dados);
        if (estavaOffline) {
            carregarProdutos(produtoBusca.value.trim());
            carregarCategorias();
        }
    } catch {
        // Cache é só para exibição: nunca autoriza checkout.
        state.sistemaOnline = false;
        state.estadoLoja = null;
        state.lojaAberta = null;
        state.aceitaPedidos = false;
        state.checkoutConvidado = false;
        state.zonasEntrega = [];
        state.taxaEntrega = null;
        state.mensagemLoja = '';
        aplicarInformacoesDeLoja(lerCache(CACHE_KEYS.status));

        if (!state.produtos.length) {
            const produtos = lerCache(CACHE_KEYS.produtos);
            if (Array.isArray(produtos) && produtos.length) {
                state.produtos = produtos;
                renderProdutos();
            }
        }
    } finally {
        clearTimeout(timer);
    }
    atualizarIndicadorLoja();
}

atualizarBloqueioHorario();
verificarStatusLoja();
setInterval(verificarStatusLoja, STORE_STATUS_INTERVAL);
setInterval(() => {
    if (!document.hidden && state.step === 1) carregarProdutos(produtoBusca.value.trim());
}, CATALOGO_REFRESH_MS);

window.alterarQuantidade = alterarQuantidade;
window.removerDoCarrinho = removerDoCarrinho;
restaurarAcompanhamento();
