/* ===================================================================
   Menu Central — Script do Formulário de Pedido
   API: /api/checkout/convidado, /api/produtos, /api/categorias
   API_BASE definido em config.js
   =================================================================== */

const ENDPOINTS = {
    criarPedido: `${API_BASE}/api/checkout/convidado`,
    acompanhar: `${API_BASE}/api/checkout/convidado/acompanhar`,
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
    state.modoEntrega = 'retirada';
    state.tentativa = null;
    state.cliente = { nome: '', telefone: '' };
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
    document.querySelectorAll('.payment-option').forEach(x => x.classList.remove('active'));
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
            <button type="button" class="product-card${temOferta ? ' product-card--promo' : ''}" data-produto-id="${p.id}"${podeEnviarPedido() ? '' : ' disabled'}>
                ${p.imagemUrl
                    ? `<img src="${API_BASE}${escaparHtml(p.imagemUrl)}" alt="${escaparHtml(p.nome)}" class="product-img">`
                    : `<div class="product-img-placeholder">📦</div>`}
                <div class="product-info">
                    <h3>${escaparHtml(p.nome)}</h3>
                    <p>${escaparHtml(p.descricao)} · Disponível: ${p.estoque}</p>
                </div>
                ${precoHtml}
            </button>`;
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

async function adicionarAoCarrinho(produtoId) {
    if (!await confirmarCarrinhoDisponivel()) return;
    const p = state.produtos.find(x => x.id === produtoId);
    if (!p) return;

    const existente = state.carrinho.find(i => i.produtoId === produtoId);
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
    showToast(`${p.nome} adicionado.`, 'success');
}

async function alterarQuantidade(produtoId, delta) {
    if (delta > 0 && !await confirmarCarrinhoDisponivel()) return;
    const item = state.carrinho.find(i => i.produtoId === produtoId);
    if (!item) return;
    const novo = item.quantidade + delta;
    if (novo <= 0) { removerDoCarrinho(produtoId); return; }
    if (novo > item.estoque) { showToast(`Disponível: ${item.estoque} unidade(s)`, 'error'); return; }
    item.quantidade = novo;
    renderCarrinho();
}

function removerDoCarrinho(produtoId) {
    state.carrinho = state.carrinho.filter(i => i.produtoId !== produtoId);
    renderCarrinho();
}

function getResumo() {
    const itens = state.carrinho.length;
    const quantidade = state.carrinho.reduce((a, i) => a + i.quantidade, 0);
    const subtotal = state.carrinho.reduce((a, i) => a + i.quantidade * i.preco, 0);
    const taxaEntrega = state.modoEntrega === 'retirada' ? 0 : (state.taxaEntrega ?? 0);
    const total = Math.round((subtotal + taxaEntrega) * 100) / 100;
    return { itens, quantidade, subtotal, taxaEntrega, total };
}

function renderCarrinho() {
    const { itens, quantidade, total } = getResumo();

    document.getElementById('resumoItens').textContent = itens;
    document.getElementById('resumoQuantidade').textContent = quantidade;
    document.getElementById('resumoTotal').textContent = formatCurrency(total);

    if (!state.carrinho.length) {
        carrinhoVazio.style.display = 'block';
        itensPedido.innerHTML = '';
        return;
    }
    carrinhoVazio.style.display = 'none';

    itensPedido.innerHTML = state.carrinho.map(item => `
        <div class="cart-item">
            ${item.imagemUrl
                ? `<img src="${API_BASE}${escaparHtml(item.imagemUrl)}" alt="${escaparHtml(item.nome)}" class="cart-item-img">`
                : `<div class="cart-item-img-placeholder">📦</div>`}
            <div>
                <h4>${escaparHtml(item.nome)}</h4>
                <small>${formatCurrency(item.preco)} cada</small>
            </div>
            <div class="qty-box">
                <button type="button" class="qty-btn" onclick="alterarQuantidade(${item.produtoId}, -1)">−</button>
                <strong>${item.quantidade}</strong>
                <button type="button" class="qty-btn" data-acrescentar-item onclick="alterarQuantidade(${item.produtoId}, 1)"${podeEnviarPedido() ? '' : ' disabled'}>+</button>
            </div>
            <strong>${formatCurrency(item.quantidade * item.preco)}</strong>
            <button type="button" class="icon-btn" onclick="removerDoCarrinho(${item.produtoId})">✕</button>
        </div>
    `).join('');
}

/* ===================================================================
   ENDEREÇO — concatena campos em string única para EnderecoEntrega
   =================================================================== */

async function buscarCep(cep) {
    const digits = cep.replace(/\D/g, '');
    if (digits.length !== 8) return;

    const statusEl = document.getElementById('cepStatus');
    if (statusEl) {
        statusEl.textContent = 'Buscando endereço...';
        statusEl.style.color = 'var(--muted)';
    }

    try {
        const resp = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
        const data = await resp.json();

        if (data.erro) {
            if (statusEl) {
                statusEl.textContent = 'CEP não encontrado.';
                statusEl.style.color = 'var(--danger)';
            }
            return;
        }

        if (data.logradouro) document.getElementById('logradouro').value = data.logradouro;
        if (data.bairro) document.getElementById('bairro').value = data.bairro;
        if (data.localidade) document.getElementById('cidade').value = data.localidade;
        if (data.uf) document.getElementById('uf').value = data.uf;

        if (statusEl) {
            statusEl.innerHTML = `<span style="color:var(--success)">✓ ${data.localidade}/${data.uf}</span>`;
        }

        document.getElementById('numero').focus();
    } catch {
        if (statusEl) {
            statusEl.textContent = 'Erro ao buscar CEP. Preencha manualmente.';
            statusEl.style.color = 'var(--warning)';
        }
    }
}

function selecionarModoEntrega(modo) {
    state.modoEntrega = modo;
    document.querySelectorAll('.address-tab').forEach(t => t.classList.toggle('active', t.dataset.modo === modo));
    document.querySelectorAll('.address-panel').forEach(p => p.classList.add('hidden'));

    if (modo === 'retirada') {
        document.getElementById('panelRetirada').classList.remove('hidden');
    } else {
        document.getElementById('panelNovo').classList.remove('hidden');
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

function capturarCliente() {
    state.cliente.nome = document.getElementById('nomeCliente').value.trim();
    state.cliente.telefone = document.getElementById('telefoneCliente').value.trim();
}

/* ===================================================================
   WIZARD — Navegação entre etapas
   =================================================================== */

function irParaEtapa(step) {
    state.step = step;
    steps.forEach(c => c.classList.toggle('active', Number(c.dataset.step) === step));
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
    const { subtotal, taxaEntrega, total } = getResumo();
    const linhas = (id, textos) => {
        document.getElementById(id).replaceChildren(...textos.filter(Boolean).map(texto => {
            const p = document.createElement('p');
            p.textContent = texto;
            return p;
        }));
    };
    linhas('reviewCliente', [state.cliente.nome, state.cliente.telefone]);
    linhas('reviewEndereco', [state.modoEntrega === 'retirada' ? 'Retirada: ' + (state.enderecoLoja || 'na loja') : montarEnderecoString()]);
    linhas('reviewItens', state.carrinho.map(i => i.quantidade + ' × ' + i.nome + ' — ' + formatCurrency(i.quantidade * i.preco)));
    linhas('reviewPagamento', [FORMAS_PAGAMENTO[state.formaPagamento]]);
    linhas('reviewValores', ['Subtotal: ' + formatCurrency(subtotal), 'Taxa de entrega: ' + formatCurrency(taxaEntrega),
        'Total: ' + formatCurrency(total), state.trocoPara > 0 ? 'Troco para: ' + formatCurrency(state.trocoPara) : '',
        state.observacao ? 'Obs: ' + state.observacao : '']);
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
        itens: state.carrinho.map(i => ({ produtoId: i.produtoId, quantidade: i.quantidade }))
    };
}


const ESTADOS_ACOMPANHAMENTO = ['recebido', 'em_preparo', 'pronto', 'concluido', 'cancelado'];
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
        p.modoEntrega === 'retirada' ? 'Retirado' : 'Entregue', 'Cancelado'];
    const indice = ESTADOS_ACOMPANHAMENTO.indexOf(p.status);
    const status = document.getElementById('statusAcompanhamento');
    const rotulo = rotulos[indice] || 'Recebido';
    if (status.textContent !== rotulo) status.textContent = rotulo;
    status.dataset.estado = p.status;
    document.getElementById('passoPronto').textContent = rotulos[2];
    document.getElementById('passoConcluido').textContent = rotulos[3];
    document.getElementById('linhaAcompanhamento').hidden = p.status === 'cancelado';
    document.querySelectorAll('#linhaAcompanhamento li').forEach((li, i) => {
        li.classList.toggle('concluida', i < indice);
        li.classList.toggle('atual', i === indice);
        if (i === indice) li.setAttribute('aria-current', 'step');
        else li.removeAttribute('aria-current');
    });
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
            body: JSON.stringify({ chaveEnvio: p.chave })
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
        info.textContent = 'Consultado às ' + new Date().toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' }) + '.';
    } catch {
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
        state.tentativa.incerta = true;
        const resp = await fetch(ENDPOINTS.criarPedido, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, chaveEnvio: state.tentativa.chave })
        });
        const data = await resp.json().catch(() => null);

        if (resp.ok && data?.numeroPedido && typeof data.valorTotal === 'number') {
            state.pedidoRegistrado = true;
            abrirAcompanhamento({ chave: state.tentativa.chave, numero: data.numeroPedido,
                total: data.valorTotal, modoEntrega: payload.modoEntrega === 'retirada' ? 'retirada' : 'entrega', status: 'recebido' });
            document.querySelectorAll('[data-prev]').forEach(b => b.disabled = true);
            showToast('Pedido recebido!', 'success');
            return;
        }
        if ((resp.status === 400 || resp.status === 409 || resp.status === 422) && data) state.tentativa.incerta = false;
        showToast(data?.mensagem || 'Erro ao criar pedido.', 'error');
    } catch (err) {
        showToast(err.message || 'Sem conexão com o servidor.', 'error');
    } finally {
        state.pedidoEmEnvio = false;
        atualizarBloqueioHorario();
    }
}

function atualizarTotalPagamento() {
    document.getElementById('totalPagamento').textContent = formatCurrency(getResumo().total);
    document.getElementById('taxaCheckoutTexto').textContent = state.modoEntrega === 'retirada' ? 'Sem taxa na retirada' :
        state.taxaEntrega === null ? 'Entrega indisponível' : formatCurrency(state.taxaEntrega);
}

document.getElementById('listaProdutos').addEventListener('click', (e) => {
    const card = e.target.closest('[data-produto-id]');
    if (card) adicionarAoCarrinho(Number(card.dataset.produtoId));
});

document.getElementById('btnIrCarrinho').addEventListener('click', async () => {
    if (!await confirmarCarrinhoDisponivel()) return;
    if (!state.carrinho.length) { showToast('Selecione pelo menos um produto.', 'error'); return; }
    irParaEtapa(2);
});

document.querySelectorAll('[data-next]').forEach(btn => {
    btn.addEventListener('click', () => {
        if (validarEtapaAtual()) irParaEtapa(state.step + 1);
    });
});

document.querySelectorAll('[data-prev]').forEach(btn => {
    btn.addEventListener('click', () => irParaEtapa(state.step - 1));
});

document.getElementById('cep').addEventListener('input', (e) => {
    const d = onlyDigits(e.target.value).slice(0, 8);
    e.target.value = d.replace(/(\d{5})(\d)/, '$1-$2');
    if (d.length === 8) buscarCep(d);
});


document.querySelectorAll('.payment-option').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.payment-option').forEach(x => x.classList.remove('active'));
        btn.classList.add('active');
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
    if (verCarrinho) verCarrinho.disabled = bloqueado;
    document.querySelectorAll('#listaProdutos [data-produto-id], [data-acrescentar-item]').forEach(c => {
        c.disabled = bloqueado;
    });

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
    if (!dados || typeof dados !== 'object') return;
    if (typeof dados.enderecoLoja === 'string' && dados.enderecoLoja) {
        state.enderecoLoja = dados.enderecoLoja;
        const texto = document.getElementById('enderecoLojaTexto');
        if (texto) { texto.textContent = dados.enderecoLoja; texto.style.opacity = '1'; }
    }
    if (dados.diaAberto && typeof dados.horaAbertura === 'string' &&
        typeof dados.horaFechamento === 'string' && dados.horaAbertura && dados.horaFechamento) {
        const diaSeguinte = dados.horaFechamento <= dados.horaAbertura ? ' (dia seguinte)' : '';
        state.horarioTexto = dados.horaAbertura + ' às ' + dados.horaFechamento + diaSeguinte;
    }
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
