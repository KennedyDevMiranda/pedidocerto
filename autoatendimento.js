'use strict';

const Kiosk = (() => {
    const STORAGE_KEY = 'mc_autoatendimento_v1';
    const tokenValido = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
    const uuidValido = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
    const textoBusca = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
    const moeda = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'});
    const centavos = n => Math.round(Number(n) * 100);
    const preco = p => p.ofertaAtiva === true && p.precoPromocional > 0 && p.precoPromocional < p.preco
        ? centavos(p.precoPromocional) : centavos(p.preco);
    const estoque = p => Math.min(99, Math.max(0, Math.floor(Number(p.estoque) || 0)));
    const itensValidos = itens => Array.isArray(itens) && itens.length > 0 && itens.length <= 50 &&
        itens.every(({produtoId,quantidade} = {}) => Number.isSafeInteger(produtoId) && produtoId > 0 &&
            Number.isInteger(quantidade) && quantidade >= 1 && quantidade <= 99);
    const tentativaValida = tentativa => tentativa && uuidValido(tentativa.chaveEnvio) &&
        Array.isArray(tentativa.itens) && tentativa.itens.every(x => x && typeof x === 'object') &&
        itensValidos(tentativa.itens) && Number.isSafeInteger(centavos(tentativa.totalEsperado)) &&
        tentativa.totalEsperado >= 0 && typeof tentativa.totalEsperado === 'number';

    function sessaoAtual(storage, fragmento) {
        let salvo;
        try { salvo = JSON.parse(storage.getItem(STORAGE_KEY) || 'null'); } catch {}
        const antiga = tokenValido(salvo?.token) ? salvo.token.toLowerCase() : '';
        const pendente = antiga && tentativaValida(salvo?.pendente) ? salvo.pendente : null;
        const fragmentoValido = tokenValido(fragmento) ? fragmento.toLowerCase() : '';
        return { token: pendente ? antiga : fragmentoValido || antiga, pendente };
    }

    function montarTentativa(carrinho, produtos, chaveEnvio) {
        const itens = [...carrinho].map(([id,v]) => typeof v === 'number' ? {produtoId:id,quantidade:v} :
            {produtoId:v.produtoId,quantidade:v.quantidade,escolhasCombo:v.escolhasCombo}).sort((a,b) => a.produtoId - b.produtoId);
        if (!itensValidos(itens) || !uuidValido(chaveEnvio)) throw new Error('Confira os itens do pedido.');
        let total = 0;
        for (const {produtoId,quantidade} of itens) {
            const produto = produtos.get(produtoId);
            if (!produto || estoque(produto) < quantidade) throw new Error('Revise as quantidades: alguns itens não estão mais disponíveis.');
            total += preco(produto) * quantidade;
        }
        if (!Number.isSafeInteger(total) || total < 0) throw new Error('Não foi possível calcular o total. Chame o atendente.');
        return { chaveEnvio, itens, totalEsperado:total / 100 };
    }

    function estadoResposta(status, data) {
        if (status >= 200 && status < 300 && (typeof data?.senha === 'string' || typeof data?.senha === 'number') &&
            /^[a-z0-9-]{1,32}$/i.test(String(data.senha)) && typeof data.total === 'number' &&
            Number.isFinite(data.total) && data.total >= 0) return 'sucesso';
        if (status === 422 || status === 413) return 'rejeitado';
        if (status === 403 || status === 401 || status === 409) return 'atendente';
        return 'incerto';
    }

    function responderProduto(p, pergunta) {
        if (!p) return 'Abra os detalhes de um produto primeiro.';
        const q = textoBusca(pergunta);
        if (!q) return 'Digite uma pergunta sobre o produto.';
        if (/alerg|intoleran|contamina|gluten|lactose|saude|gravidez|restricao/.test(q))
            return 'Se você tem alergia ou restrição, confirme os ingredientes com o atendente antes de pedir.';
        if (/\b(bom|boa|gostoso|gostosa|melhor|vale a pena|recomenda|gostar)\b/.test(q)) {
            const ficha = p.descricao ? ' A loja descreve assim: ' + p.descricao : '';
            return 'Isso depende do seu gosto.' + ficha + ' Para recomendações, pergunte ao atendente.';
        }
        if (/\b(preco|custa|valor|promocao)\b/.test(q))
            return 'Preço exibido no cardápio: ' + moeda.format(preco(p)/100) + '.';
        if (/\b(estoque|disponivel|acabou)\b/.test(q))
            return estoque(p) > 0 ? 'Este produto aparece como disponível no cardápio.' : 'Este produto aparece como indisponível no momento.';
        if (/\b(vem|inclui|acompanha|ingredientes?|sabor|sabores|ficha|descricao|tamanho|volume|quantidade|contem)\b/.test(q))
            return p.descricao ? 'Descrição cadastrada pela loja: ' + p.descricao : 'A loja não cadastrou essa informação. Confirme com o atendente.';
        return 'Posso consultar preço, disponibilidade e a descrição cadastrada. Para outras dúvidas, fale com o atendente.';
    }

    function urlImagem(imagem, base) {
        if (typeof imagem !== 'string' || !imagem.startsWith('/') || imagem.startsWith('//')) return '';
        try {
            const url = new URL(imagem, base);
            return url.origin === new URL(base).origin && /^\/DevMiranda_2\/imagens\/produtos\//i.test(url.pathname)
                && !url.username && !url.password ? url.href : '';
        } catch { return ''; }
    }

    function iniciar(doc, win, baseApi) {
        const el = id => doc.getElementById(id);
        const salvar = (sessao) => win.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(sessao));
        const lerStorage = { getItem: chave => win.sessionStorage.getItem(chave) };
        const sessao = sessaoAtual(lerStorage, win.location.hash.slice(1));
        if (win.location.hash) win.history.replaceState(null, '', win.location.pathname + win.location.search);
        const produtos = new Map(), carrinho = new Map();
        const categorias = new Map();
        const apiOrigin = new URL(baseApi || win.location.origin, win.location.origin).origin;
        let categoria = null, modoEnvio = false, requerAtendente = false, catalogoPronto = false, inatividade, paginaRecibo = false;
        let produtoDetalhe = 0;
        const cria = (tag, texto, classe) => {
            const result = doc.createElement(tag);
            if (texto != null) result.textContent = texto;
            if (classe) result.className = classe;
            return result;
        };
        const botao = (texto, classe, acao, rotulo) => {
            const b = cria('button', texto, 'button ' + classe);
            b.type = 'button'; b.addEventListener('click', acao);
            if (rotulo) b.setAttribute('aria-label', rotulo);
            return b;
        };
        const aviso = (texto, erro = false) => {
            el('aviso').textContent = texto;
            el('aviso').classList.toggle('error', erro);
        };
        const ajuda = () => { if (el('detalhes').open) el('detalhes').close(); if (!el('ajuda').open) el('ajuda').showModal(); };
        el('ajudaTopo').addEventListener('click', ajuda);
        el('ajudaDetalhe').addEventListener('click', ajuda);
        el('perguntaProdutoForm').addEventListener('submit', evento => {
            evento.preventDefault();
            el('respostaProduto').textContent = responderProduto(produtos.get(produtoDetalhe),el('perguntaProduto').value);
        });
        if (!sessao.token) { el('parear').hidden = false; return; }
        try { salvar(sessao); } catch {
            el('parear').hidden = false;
            el('parear').append(cria('p', 'Use um navegador que permita armazenamento nesta aba.'));
            return;
        }
        if (sessao.pendente) {
            for (const {produtoId,quantidade,escolhasCombo} of sessao.pendente.itens)
                carrinho.set(escolhasCombo?globalThis.MenuCombo.chave(produtoId,escolhasCombo):produtoId,
                    escolhasCombo?{produtoId,quantidade,escolhasCombo}:quantidade);
            aviso('Há um envio ainda sem confirmação. Toque em Verificar envio para recuperar a mesma senha.',true);
        }
        const travado = () => modoEnvio || !!sessao.pendente || requerAtendente;
        const conta = () => [...carrinho.values()].reduce((a,b) => a+(b.quantidade ?? b),0);
        const totalCent = () => sessao.pendente ? centavos(sessao.pendente.totalEsperado) :
            [...carrinho].reduce((n,[id,v]) => { const p=produtos.get(v.produtoId ?? id); return n+(p?preco(p)*(v.quantidade??v):0); },0);
        const totalFormatado = () => moeda.format(totalCent()/100);

        function desenharCategorias() {
            const grupo = el('categorias');
            const ativa = grupo.contains(doc.activeElement) ? doc.activeElement.dataset.categoria : null;
            grupo.replaceChildren();
            for (const [id,nome] of [[null,'Todos'],...categorias]) {
                const b = botao(nome, 'light', () => { categoria = id; desenharCategorias(); desenharProdutos(); });
                b.dataset.categoria = String(id);
                b.setAttribute('aria-pressed', String(id === categoria));
                grupo.append(b);
                if (ativa === b.dataset.categoria) b.focus();
            }
        }
        function montarImagem(p) {
            const src = urlImagem(p.imagemUrl, apiOrigin);
            if (!src) return cria('div','Menu Central','product-visual');
            const img = cria('img',null,'product-visual');
            img.src = src; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
            img.addEventListener('error', () => img.replaceWith(cria('div','Menu Central','product-visual')), {once:true});
            return img;
        }
        function precoProduto(p) {
            const pAtual = preco(p), caixa = cria('strong',null,'product-price');
            if (pAtual < centavos(p.preco)) caixa.append(cria('del',moeda.format(p.preco)));
            caixa.append(doc.createTextNode(moeda.format(pAtual/100)));
            return caixa;
        }
        function desenharProdutos() {
            const busca = textoBusca(el('busca').value);
            const lista = [...produtos.values()].filter(p => (categoria === null || p.categoriaId === categoria)
                && (!busca || textoBusca(p.nome + ' ' + (p.descricao || '')).includes(busca)));
            const grid = el('produtos'), ativa = grid.contains(doc.activeElement) ? doc.activeElement.dataset.acao : null;
            grid.replaceChildren();
            if (catalogoPronto) el('estadoCatalogo').textContent = lista.length ? '' : 'Nenhum produto encontrado.';
            for (const p of lista) {
                const card = cria('article',null,'product'), acoes = cria('div',null,'product-actions');
                const bDetalhes = botao('Detalhes','light',() => abrirDetalhe(p.id),'Detalhes de '+p.nome);
                const bAdicionar = botao(estoque(p) > 0 ? 'Adicionar' : 'Indisponível','primary',
                    () => adicionarProduto(p),'Adicionar '+p.nome);
                bDetalhes.dataset.acao = 'detalhe-'+p.id;
                bAdicionar.dataset.acao = 'add-'+p.id;
                bAdicionar.disabled = travado() || !estoque(p) || (carrinho.get(p.id) || 0) >= estoque(p);
                card.append(montarImagem(p),cria('h3',p.nome));
                if (p.descricao) card.append(cria('p',p.descricao,'summary'));
                card.append(precoProduto(p));
                acoes.append(bDetalhes,bAdicionar); card.append(acoes); grid.append(card);
                if (ativa === bDetalhes.dataset.acao) bDetalhes.focus();
                if (ativa === bAdicionar.dataset.acao) (bAdicionar.disabled ? bDetalhes : bAdicionar).focus();
            }
        }
        function abrirDetalhe(id) {
            const p = produtos.get(id);
            if (!p) return;
            produtoDetalhe = id;
            el('detalhesTitulo').textContent = p.nome;
            el('perguntaProduto').value = '';
            el('respostaProduto').textContent = '';
            el('detalhesConteudo').replaceChildren(montarImagem(p),precoProduto(p),cria('p',
                p.descricao || 'A loja ainda não cadastrou uma descrição para este produto.'));
            el('adicionarDetalhe').disabled = travado() || (carrinho.get(id) || 0) >= estoque(p);
            el('detalhes').showModal();
        }
        function desenharCarrinho() {
            const lista = el('itens'), ativa = lista.contains(doc.activeElement) ? doc.activeElement.dataset.acao : null;
            let refoco;
            lista.replaceChildren();
            for (const [id,v] of carrinho) {
                const p = produtos.get(v.produtoId ?? id), q=v.quantidade ?? v;
                const detalhes=v.escolhasCombo && p ? globalThis.MenuCombo?.ler(p.combo,v.escolhasCombo)?.detalhes : null;
                const nome = (p?.nome || 'Produto '+id) + (detalhes?' • '+detalhes:'');
                const linha = cria('li',null,'cart-item'), info = cria('div'), controles = cria('div',null,'controls');
                info.append(cria('h3',nome),cria('small',p ? moeda.format(preco(p)*q/100) : 'Indisponível no cardápio','muted'));
                const menos = botao('−','light',() => alterar(id,-1),'Remover uma unidade de '+nome);
                const mais = botao('+','light',() => alterar(id,1),'Adicionar uma unidade de '+nome);
                menos.dataset.acao = 'menos-'+id; mais.dataset.acao = 'mais-'+id;
                menos.disabled = travado(); mais.disabled = travado() || !p || q >= estoque(p);
                controles.append(menos,cria('strong',q),mais);
                linha.append(info,controles); lista.append(linha);
                if (ativa === menos.dataset.acao) refoco = menos;
                if (ativa === mais.dataset.acao) refoco = mais.disabled ? menos : mais;
            }
            if (ativa) (refoco && !refoco.disabled ? refoco : el('pedidoTitulo')).focus();
            const n = conta();
            el('quantidade').textContent = n + (n === 1 ? ' item' : ' itens');
            el('total').textContent = totalFormatado();
            el('carrinhoVazio').hidden = n > 0;
            el('atalhoCarrinho').hidden = n === 0;
            el('atalhoCarrinho').textContent = 'Ver pedido ('+n+')';
            el('enviar').textContent = modoEnvio ? 'Verificando…' : sessao.pendente ? 'Verificar envio' : 'Enviar ao balcão';
            el('enviar').disabled = requerAtendente || modoEnvio || (!sessao.pendente && (!catalogoPronto || !n));
            el('limpar').disabled = travado() || !n;
        }
        function adicionarProduto(p) {
            if (!p || travado()) return;
            if(Array.isArray(p.combo) && p.combo.length) globalThis.MenuCombo.escolher(doc,p,e=>alterar(globalThis.MenuCombo.chave(p.id,e.escolhas),1,p.id,e),baseApi);
            else alterar(p.id,1);
        }
        function alterar(id,delta,produtoId=id,escolha=null) {
            if (travado()) return;
            const v=carrinho.get(id), p=produtos.get(v?.produtoId ?? produtoId), atual=v?.quantidade ?? v ?? 0;
            const escolhasCombo=v?.escolhasCombo ?? escolha?.escolhas;
            if (delta > 0 && (!p || atual >= estoque(p))) { aviso('Não há mais unidades disponíveis.',true); return; }
            if (delta > 0 && !atual && carrinho.size >= 50) { aviso('Já há 50 produtos diferentes no pedido.',true); return; }
            const q = atual + delta;
            if (q <= 0) carrinho.delete(id); else carrinho.set(id,escolhasCombo?{produtoId:p.id,quantidade:q,escolhasCombo}:q);
            aviso(delta > 0 ? p.nome + ' adicionado.' : 'Quantidade atualizada.');
            desenharCarrinho(); desenharProdutos();
        }
        async function getJson(url) {
            const r = await win.fetch(url, {cache:'no-store', referrerPolicy:'no-referrer', signal: AbortSignal.timeout(12000)});
            if (!r.ok) throw new Error('Catálogo indisponível');
            const lista = await r.json();
            if (!Array.isArray(lista)) throw new Error('Catálogo inválido');
            return lista;
        }
        async function carregarCatalogo() {
            catalogoPronto = false;
            el('recarregarCatalogo').hidden = true;
            el('estadoCatalogo').textContent = 'Consultando cardápio…';
            desenharCarrinho();
            try {
                const [catalogo, grupos] = await Promise.all([getJson(baseApi+'/api/produtos'),
                    getJson(baseApi+'/api/categorias').catch(() => [])]);
                produtos.clear(); categorias.clear();
                for (const p of catalogo) if (p && Number.isSafeInteger(p.id) && p.id > 0 && typeof p.nome === 'string' &&
                    p.nome.trim() && Number.isFinite(p.preco) && p.preco >= 0 && Number.isSafeInteger(centavos(p.preco))) produtos.set(p.id,p);
                for (const c of grupos) if (c && Number.isSafeInteger(c.id) && typeof c.nome === 'string' &&
                    [...produtos.values()].some(p => p.categoriaId === c.id)) categorias.set(c.id,c.nome);
                if (!categorias.has(categoria)) categoria = null;
                catalogoPronto = true;
                desenharCategorias(); desenharProdutos();
            } catch {
                el('estadoCatalogo').textContent = 'Não foi possível carregar o cardápio. Tente novamente ou chame o atendente.';
                el('recarregarCatalogo').hidden = false;
            } finally { desenharCarrinho(); }
        }
        function limpar(reiniciarBusca = false) {
            if (travado()) return;
            carrinho.clear();
            if (reiniciarBusca) { categoria = null; el('busca').value = ''; desenharCategorias(); }
            desenharCarrinho(); desenharProdutos(); aviso('');
        }
        function contarInatividade() {
            win.clearTimeout(inatividade);
            inatividade = win.setTimeout(() => {
                if (travado()) return;
                if (el('detalhes').open) el('detalhes').close();
                if (el('ajuda').open) el('ajuda').close();
                if (el('revisao').open) el('revisao').close();
                if (paginaRecibo) { novoPedido(false); return; }
                limpar(true);
            }, 180000);
        }
        function novoPedido(focar = true) {
            paginaRecibo = false;
            el('recibo').hidden = true; el('reciboSenha').textContent = ''; el('reciboTotal').textContent = '';
            el('painel').hidden = false;
            limpar(true);
            if (focar) el('busca').focus();
            carregarCatalogo();
            contarInatividade();
        }
        function mostrarRecibo(dados) {
            paginaRecibo = true;
            el('painel').hidden = true;
            el('reciboSenha').textContent = String(dados.senha);
            el('reciboTotal').textContent = moeda.format(dados.total);
            el('recibo').hidden = false;
            el('reciboTitulo').focus();
            contarInatividade();
        }
        async function enviar() {
            if (modoEnvio || requerAtendente) return;
            if (!sessao.pendente) {
                try {
                    const tentativa = montarTentativa(carrinho,produtos,win.crypto.randomUUID());
                    salvar({...sessao,pendente:tentativa});
                    sessao.pendente = tentativa;
                } catch(e) { aviso(e?.message?.startsWith('Revise') ? e.message : 'Não foi possível preparar o pedido. Chame o atendente.',true); return; }
            }
            modoEnvio = true;
            desenharCarrinho(); desenharProdutos();
            aviso('Enviando ao balcão…');
            let dados, resultado = 'incerto';
            try {
                const r = await win.fetch(baseApi+'/api/balcao/autoatendimento',{
                    method:'POST', cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer',
                    headers:{'Content-Type':'application/json'}, signal: AbortSignal.timeout(12000),
                    body:JSON.stringify({token:sessao.token,...sessao.pendente})
                });
                dados = await r.json().catch(() => null);
                resultado = estadoResposta(r.status,dados);
            } catch {}
            finally {
                modoEnvio = false;
                if (resultado === 'sucesso' || resultado === 'rejeitado') {
                    sessao.pendente = null;
                    try { salvar(sessao); } catch {}
                }
                if (resultado === 'sucesso') {
                    carrinho.clear();
                    mostrarRecibo(dados);
                } else if (resultado === 'rejeitado') {
                    aviso(typeof dados?.mensagem === 'string' ? dados.mensagem : 'O pedido não foi aceito. Revise os itens.',true);
                    carregarCatalogo();
                } else if (resultado === 'atendente') {
                    requerAtendente = true;
                    aviso('Chame o atendente para verificar este pedido no caixa. Não inicie outro pedido nesta tela.',true);
                } else {
                    aviso('Não recebemos a confirmação. Toque em Verificar envio para tentar recuperar a mesma senha, sem duplicar o pedido.',true);
                }
                desenharCarrinho(); desenharProdutos();
            }
        }
        el('busca').addEventListener('input',desenharProdutos);
        el('recarregarCatalogo').addEventListener('click',carregarCatalogo);
        el('limpar').addEventListener('click',() => limpar());
        el('novoPedido').addEventListener('click',() => novoPedido());
        el('adicionarDetalhe').addEventListener('click',() => { el('detalhes').close(); adicionarProduto(produtos.get(produtoDetalhe)); });
        el('atalhoCarrinho').addEventListener('click',() => {
            el('pedidoTitulo').focus({preventScroll:true}); el('pedido').scrollIntoView({block:'start',behavior:'auto'});
        });
        el('enviar').addEventListener('click',() => {
            if (sessao.pendente) { enviar(); return; }
            if (!catalogoPronto || travado() || conta() === 0) return;
            el('revisaoTotal').textContent = totalFormatado(); el('revisao').showModal();
        });
        el('confirmarEnvio').addEventListener('click',() => { el('revisao').close(); enviar(); });
        doc.addEventListener('pointerdown',contarInatividade,{passive:true});
        doc.addEventListener('keydown',contarInatividade);
        contarInatividade();
        el('painel').hidden = false;
        desenharCategorias();
        carregarCatalogo();
    }
    return { iniciar, sessaoAtual, montarTentativa, estadoResposta, urlImagem, textoBusca, responderProduto };
})();
if (typeof module !== 'undefined') module.exports = Kiosk;
else Kiosk.iniciar(document,window,typeof API_BASE === 'string' ? API_BASE : '');
