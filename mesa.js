'use strict';

const Mesa = (() => {
    const KEY = 'mc_mesa_v1';
    const tokenValido = s => typeof s === 'string' && /^[a-f0-9]{64}$/i.test(s);
    const idValido = n => Number.isSafeInteger(n) && n > 0;
    const chaveValida = s => typeof s === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
    const moeda = new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' });
    const centavos = n => Math.round(Number(n) * 100);
    const nota = (s,max = 250) => String(s ?? '').replace(/\s+/gu,' ').replace(/\p{Cc}/gu,'').trim().slice(0,max).replace(/[\uD800-\uDBFF]$/u,'');
    const busca = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
    const preco = p => p.ofertaAtiva === true && Number.isFinite(p.precoPromocional) &&
        p.precoPromocional > 0 && p.precoPromocional < p.preco ? centavos(p.precoPromocional) : centavos(p.preco);
    const estoque = p => Math.min(50,Math.max(0,Math.trunc(Number(p.estoque) || 0)));
    const estados = { recebido:'Recebido', preparando:'Em preparo', pronto:'Pronto', entregue:'Entregue', cancelado:'Cancelado' };
    const permiteNota = s => s === 'recebido' || s === 'preparando';
    const rejeicaoDefinitiva = s => [400,404,409,413,422].includes(s);
    const tentativaValida = t => t && chaveValida(t.chaveEnvio) &&
        (t.acao === 'pedido' ? Array.isArray(t.itens) && t.itens.length >= 1 && t.itens.length <= 30 &&
        t.itens.every(r => r && idValido(r.produtoId) && Number.isInteger(r.quantidade) && r.quantidade >= 1 && r.quantidade <= 50 &&
        typeof r.observacao === 'string' && r.observacao.length <= 100) &&
        Number.isFinite(t.totalEsperado) && t.totalEsperado >= 0 && typeof t.observacao === 'string' && t.observacao.length <= 250 &&
        t.itens.reduce((n,r) => n + r.observacao.length,t.observacao.length) <= 750 :
        t.acao === 'observacao' && idValido(t.pedidoId) && typeof t.observacao === 'string' && !!t.observacao.trim() && t.observacao.length <= 250);
    const resultadoValido = (t,d) => t.acao === 'pedido' ? idValido(d?.pedidoId) && Number.isFinite(d?.total) && d.total >= 0 : d?.aceito === true;
    const produtoValido = p => p && idValido(p.id) && typeof p.nome === 'string' && !!p.nome.trim() &&
        Number.isFinite(p.preco) && p.preco >= 0 && Number.isSafeInteger(centavos(p.preco));

    function lerSessao(storage,fragmento) {
        let salvo;
        try { salvo = JSON.parse(storage.getItem(KEY) || 'null'); } catch {}
        const antiga = tokenValido(salvo?.token) ? salvo.token.toLowerCase() : '';
        const qr = tokenValido(fragmento) ? fragmento.toLowerCase() : '';
        const token = fragmento ? qr : antiga;
        const sessao = token && token === antiga && tokenValido(salvo?.sessao) ? salvo.sessao : '';
        return {token,sessao,mesa:sessao && typeof salvo.mesa === 'string' ? salvo.mesa : '',
            pendente:sessao && tentativaValida(salvo.pendente) ? salvo.pendente : null};
    }

    function montarPedido(carrinho,produtos,chaveEnvio,observacao) {
        const itens = [...carrinho].map(([id,v]) => ({produtoId:v.produtoId ?? id,quantidade:v.quantidade,observacao:nota(v.observacao,100),
            ...(v.escolhasCombo ? {escolhasCombo:v.escolhasCombo} : {})}))
            .sort((a,b) => a.produtoId - b.produtoId);
        let soma = 0;
        for (const {produtoId,quantidade} of itens) {
            const p = produtos.get(produtoId);
            if (!p || estoque(p) < quantidade) throw new Error('Revise o carrinho: alguns itens não estão disponíveis nessa quantidade.');
            soma += preco(p) * quantidade;
        }
        const t = {acao:'pedido',chaveEnvio,itens,observacao:nota(observacao),totalEsperado:soma / 100};
        if (itens.reduce((n,r) => n + r.observacao.length,t.observacao.length) > 750) throw new Error('Encurte as observações: o limite total do pedido é de 750 caracteres.');
        if (!Number.isSafeInteger(soma) || !tentativaValida(t)) throw new Error('Confira os itens do carrinho.');
        return t;
    }

    function urlImagem(img,base) {
        if (typeof img !== 'string' || !img.startsWith('/') || img.startsWith('//')) return '';
        try {
            const origin = new URL(base).origin;
            const url = new URL(img,origin);
            return url.origin === origin && /^\/DevMiranda_2\/imagens\/produtos\//i.test(url.pathname) ? url.href : '';
        } catch { return ''; }
    }

    function iniciar(doc,win,baseApi) {
        const el = id => doc.getElementById(id);
        const api = new URL(baseApi || win.location.origin,win.location.origin).origin;
        let s, storage;
        const fragmento = win.location.hash.slice(1);
        if (win.location.hash) win.history.replaceState(null,'',win.location.pathname);
        try { storage = win.sessionStorage; s = lerSessao(storage,fragmento); } catch { s = lerSessao(null,fragmento); }
        const gravar = () => storage.setItem(KEY,JSON.stringify(s));
        const produtos = new Map(), categorias = new Map(), carrinho = new Map();
        const rascunhos = new Map();
        let categoria = null, pronta = false, enviando = false, abrindo = false, consultando = false, tela = 'cardapio';
        let pedidos = [], pedidosDesenhados = '', bloqueados = new Set();
        const cria = (tag,txt,classe) => {
            const n = doc.createElement(tag);
            if (txt != null) n.textContent = txt;
            if (classe) n.className = classe;
            return n;
        };
        const btn = (txt,acao,rotulo) => {
            const b = cria('button',txt,'secondary');
            b.type = 'button'; b.addEventListener('click',acao);
            if (rotulo) b.setAttribute('aria-label',rotulo);
            return b;
        };
        function aviso(txt,erro = false) {
            el('aviso').hidden = !txt;
            el('aviso').textContent = txt;
            el('aviso').classList.toggle('error',erro);
        }
        if (!s.token) {
            if (fragmento) {
                try { storage.removeItem(KEY); } catch {}
                el('estadoEntrada').textContent = 'Este link de mesa não é válido. Leia o QR Code novamente ou fale com o atendente.';
            }
            return;
        }
        try { gravar(); } catch {
            el('estadoEntrada').textContent = 'O navegador não deixa guardar esta sessão. Abra o QR Code em outra aba ou peça ajuda ao atendente.';
            return;
        }
        if (!win.crypto?.randomUUID) {
            el('estadoEntrada').textContent = 'Abra o QR Code pelo navegador em uma conexão segura ou peça ajuda ao atendente.';
            return;
        }
        const travado = () => enviando || !!s.pendente;
        function barra() {
            let qtd = 0;
            for (const item of carrinho.values()) qtd += item.quantidade;
            el('barraCarrinho').hidden = tela !== 'cardapio' || !qtd;
            el('abrirCarrinho').textContent = 'Ver carrinho ('+qtd+')';
        }
        function mudarAba(dest, focar = false) {
            tela = dest;
            el('cardapio').hidden = dest !== 'cardapio';
            el('pedidos').hidden = dest !== 'pedidos';
            el('abaCardapio').setAttribute('aria-pressed',String(dest === 'cardapio'));
            el('abaPedidos').setAttribute('aria-pressed',String(dest === 'pedidos'));
            barra();
            if (focar) el(dest === 'pedidos' ? 'tituloPedidos' : 'busca').focus();
            if (dest === 'pedidos') { desenharPedidos(); void atualizarPedidos(); }
        }
        function desenharCategorias() {
            const wrap = el('categorias');
            wrap.replaceChildren();
            for (const [id,nome] of [[null,'Todos'],...categorias]) {
                const b = btn(nome,() => { categoria = id; desenharCategorias(); desenharProdutos(); });
                b.setAttribute('aria-pressed',String(categoria === id)); wrap.append(b);
            }
        }
        function desenharProdutos() {
            const q = busca(el('busca').value);
            const wrap = el('produtos');
            wrap.replaceChildren();
            let encontrados = 0;
            for (const p of produtos.values()) {
                if ((categoria != null && p.categoriaId !== categoria) || (q && !busca(p.nome+' '+(p.descricao || '')).includes(q))) continue;
                encontrados++;
                const card = cria('article',null,'product');
                const foto = urlImagem(p.imagemUrl || p.imagem,api);
                if (foto) {
                    const img = cria('img'); img.src = foto; img.alt = ''; img.loading = 'lazy'; card.append(img);
                    img.addEventListener('error',() => img.remove(),{once:true});
                }
                const infos = cria('div'), nome = cria('h3',p.nome);
                infos.append(nome);
                if (p.descricao) infos.append(cria('p',p.descricao));
                infos.append(cria('strong',moeda.format(preco(p)/100)));
                const item = carrinho.get(p.id), qtd = item?.quantidade || 0;
                const add = btn(estoque(p) <= 0 ? 'Indisponível' : qtd >= estoque(p) ? 'Limite no carrinho' : 'Adicionar',
                    () => Array.isArray(p.combo) && p.combo.length ? globalThis.MenuCombo.escolher(doc,p,e=>mudarQuantidade(globalThis.MenuCombo.chave(p.id,e.escolhas),1,p.id,e),api) : mudarQuantidade(p.id,1), 'Adicionar '+p.nome);
                add.disabled = !pronta || travado() || estoque(p) <= qtd || (!item && carrinho.size >= 30);
                infos.append(add); card.append(infos); wrap.append(card);
            }
            if (pronta) el('estadoCatalogo').textContent = encontrados ? '' : 'Nenhum produto encontrado.';
        }
        function mudarQuantidade(id,delta,produtoId=id,escolha=null) {
            if (travado()) return;
            const atual = carrinho.get(id) ?? {quantidade:0,observacao:'',produtoId,
                ...(escolha?{escolhasCombo:escolha.escolhas}: {})};
            const p=produtos.get(atual.produtoId ?? id);
            const quantidade = Math.max(0,atual.quantidade+delta);
            if (delta > 0 && (!p || quantidade > estoque(p) || (!atual.quantidade && carrinho.size >= 30))) return;
            if (!quantidade) carrinho.delete(id);
            else carrinho.set(id,{...atual,quantidade});
            desenharCarrinho(); desenharProdutos();
        }
        function desenharCarrinho() {
            const lista = el('itens');
            lista.replaceChildren();
            let total = 0;
            for (const [id,v] of carrinho) {
                const p = produtos.get(v.produtoId ?? id), nome = p?.nome || 'Produto #'+id;
                const detalhes=v.escolhasCombo && p ? globalThis.MenuCombo?.ler(p.combo,v.escolhasCombo)?.detalhes : null;
                const item = cria('li',null,'cart-item'), linha = cria('div',null,'row'), acoes = cria('div',null,'inline');
                const rotuloNome=detalhes ? nome+' • '+detalhes : nome;
                const menos = btn('−',() => mudarQuantidade(id,-1),'Remover uma unidade de '+nome);
                const mais = btn('+',() => mudarQuantidade(id,1),'Adicionar uma unidade de '+nome);
                menos.disabled = travado(); mais.disabled = !p || travado() || v.quantidade >= estoque(p);
                linha.append(cria('strong',rotuloNome)); acoes.append(menos,cria('b',v.quantidade),mais); linha.append(acoes);
                const rotulo = cria('label','Observação para '+nome+' (opcional)');
                const campo = cria('input');
                campo.id = 'item-nota-'+id; rotulo.htmlFor = campo.id; campo.maxLength = 100; campo.value = v.observacao;
                campo.disabled = travado(); campo.placeholder = 'Ex.: bem passado';
                campo.addEventListener('input',() => { v.observacao = campo.value; });
                item.append(linha,rotulo,campo); lista.append(item);
                if (p) total += v.quantidade*preco(p);
            }
            if (!carrinho.size) lista.append(cria('li','O carrinho ainda está vazio.'));
            el('total').textContent = 'Total: '+moeda.format(total/100);
            el('notaPedido').disabled = travado();
            el('formPedido').hidden = s.pendente?.acao === 'observacao';
            el('enviarPedido').disabled = enviando || (!s.pendente && (!carrinho.size || !pronta));
            el('enviarPedido').textContent = s.pendente?.acao === 'pedido' ? 'Verificar envio' : 'Enviar à cozinha';
            barra();
        }
        async function jsonGet(path) {
            const r = await win.fetch(api+path,{referrerPolicy:'no-referrer',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000)});
            if (!r.ok) throw new Error('Catálogo indisponível');
            const dados = await r.json();
            if (!Array.isArray(dados)) throw new Error('Catálogo inválido');
            return dados;
        }
        async function carregarCatalogo() {
            pronta = false; el('estadoCatalogo').textContent = 'Carregando cardápio…'; el('recarregar').hidden = true;
            desenharCarrinho(); desenharProdutos();
            try {
                const [dados,grupos] = await Promise.all([jsonGet('/api/produtos'),jsonGet('/api/categorias').catch(() => [])]);
                produtos.clear(); categorias.clear();
                for (const p of dados) if (produtoValido(p)) produtos.set(p.id,p);
                const existentes = new Set([...produtos.values()].map(p => p.categoriaId));
                for (const c of grupos) if (c && existentes.has(c.id) && typeof c.nome === 'string') categorias.set(c.id,c.nome);
                if (!categorias.has(categoria)) categoria = null;
                pronta = true;
            } catch {
                el('estadoCatalogo').textContent = 'Cardápio indisponível. Tente novamente ou fale com o atendente.';
                el('recarregar').hidden = false;
            }
            desenharCategorias(); desenharCarrinho(); desenharProdutos();
        }
        async function chamar(body) {
            const r = await win.fetch(api+'/api/mesa',{method:'POST',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
                headers:{'Content-Type':'application/json'},body:JSON.stringify({token:s.token,...(s.sessao ? {sessao:s.sessao} : {}),...body}),
                signal:AbortSignal.timeout(12000)});
            return {ok:r.ok,status:r.status,dados:await r.json().catch(() => null)};
        }
        function mostrarEntrada(txt,pin = true) {
            el('entrada').hidden = false; el('areaMesa').hidden = true; el('barraCarrinho').hidden = true; el('mesaNome').hidden = true;
            el('estadoEntrada').textContent = txt; el('formPin').hidden = !pin; el('tentarEntrada').hidden = pin;
        }
        function encerrarSessao() {
            s.sessao = ''; s.mesa = ''; s.pendente = null;
            try { gravar(); } catch {}
            pedidos = []; pedidosDesenhados = ''; bloqueados.clear(); rascunhos.clear(); carrinho.clear();
            el('notaPedido').value = ''; el('listaPedidos').replaceChildren(); aviso('');
            mostrarEntrada('Sua sessão terminou. Se um envio não foi confirmado, confira com o atendente antes de pedir novamente. Para voltar a pedir, informe o código atual da mesa.');
        }
        function abrirArea() {
            el('entrada').hidden = true; el('areaMesa').hidden = false; el('mesaNome').hidden = !s.mesa;
            el('mesaNome').textContent = s.mesa;
            if (s.pendente?.acao === 'pedido') {
                for (const {produtoId,quantidade,observacao,escolhasCombo} of s.pendente.itens)
                    carrinho.set(escolhasCombo?globalThis.MenuCombo.chave(produtoId,escolhasCombo):produtoId,{produtoId,quantidade,observacao,escolhasCombo});
                el('notaPedido').value = s.pendente.observacao;
                aviso('O envio anterior não foi confirmado. Toque em Verificar envio para consultar o mesmo pedido.',true);
            }
            if (s.pendente?.acao === 'observacao') aviso('A observação anterior não foi confirmada. Toque em Verificar observação.',true);
            mudarAba(s.pendente?.acao === 'observacao' ? 'pedidos' : 'cardapio');
            void carregarCatalogo();
        }
        async function abrir(pin) {
            if (abrindo) return;
            abrindo = true; el('entrar').disabled = true; el('tentarEntrada').disabled = true;
            el('estadoEntrada').textContent = 'Conectando à mesa…';
            try {
                const r = await chamar({acao:'abrir',...(pin ? {pin} : {})});
                if (r.ok && tokenValido(r.dados?.sessao) && ['string','number'].includes(typeof r.dados?.mesa)) {
                    s.sessao = r.dados.sessao;
                    s.mesa = typeof r.dados.mesa === 'number' || /^\d+$/.test(r.dados.mesa) ? 'Mesa '+r.dados.mesa : r.dados.mesa;
                    s.pendente = null; gravar(); abrirArea();
                } else if ([400,401,403,409,422,429].includes(r.status)) {
                    const msg = r.status === 429 ? 'Muitas tentativas. Aguarde um pouco e tente novamente.' :
                        pin ? 'Não foi possível entrar com esse código. Confira com o atendente.' : 'Peça ao atendente o código de 6 dígitos desta mesa.';
                    mostrarEntrada(msg);
                } else {
                    mostrarEntrada('Não foi possível acessar a mesa. Tente novamente ou fale com o atendente.',false);
                }
            } catch {
                mostrarEntrada('Não foi possível conectar. Tente novamente ou fale com o atendente.',false);
            } finally {
                abrindo = false; el('entrar').disabled = false; el('tentarEntrada').disabled = false;
            }
        }
        function desenharPedidos() {
            const lista = el('listaPedidos');
            pedidosDesenhados = JSON.stringify(pedidos);
            lista.replaceChildren();
            if (s.pendente?.acao === 'observacao') {
                const pend = cria('section',null,'sheet ticket');
                pend.append(cria('h3','Observação do pedido #'+s.pendente.pedidoId+' aguardando confirmação'),
                    cria('p',s.pendente.observacao,'note'));
                const b = btn('Verificar observação',() => void registrar(s.pendente));
                b.disabled = enviando; pend.append(b); lista.append(pend);
            }
            for (const p of pedidos) {
                if (!idValido(p?.pedidoId)) continue;
                const box = cria('article',null,'sheet ticket'), cab = cria('div',null,'row');
                cab.append(cria('h3','Pedido #'+p.pedidoId),cria('span',Object.hasOwn(estados,p.status) ? estados[p.status] : 'Aguardando atualização','badge'));
                box.append(cab);
                if (Number.isFinite(p.total)) box.append(cria('p','Total do pedido: '+moeda.format(p.total)));
                if (Array.isArray(p.itens)) {
                    const list = cria('ul');
                    for (const i of p.itens) {
                        if (!i || typeof i.nome !== 'string') continue;
                        const linha = cria('li',String(i.quantidade)+' × '+i.nome);
                        if (i.observacao) linha.append(cria('small',' ('+i.observacao+')'));
                        list.append(linha);
                    }
                    box.append(list);
                }
                if (p.observacao) box.append(cria('p','Observação inicial: '+p.observacao));
                if (Array.isArray(p.observacoes) && p.observacoes.length) {
                    const list = cria('ul');
                    for (const o of p.observacoes) {
                        if (!o || typeof o.texto !== 'string') continue;
                        const li = cria('li',o.texto,'note');
                        li.append(cria('small',o.lida === true ? 'Vista pela cozinha' : 'Enviada, aguardando leitura'));
                        list.append(li);
                    }
                    box.append(list);
                }
                if (permiteNota(p.status) && !bloqueados.has(p.pedidoId) && !s.pendente) {
                    const form = cria('form'), campo = cria('textarea'), label = cria('label','Nova observação para a cozinha');
                    campo.id = 'nota-'+p.pedidoId; label.htmlFor = campo.id; campo.rows = 2; campo.maxLength = 250; campo.required = true;
                    campo.placeholder = 'Ex.: bife bem passado'; campo.value = rascunhos.get(p.pedidoId) || '';
                    campo.disabled = enviando;
                    campo.addEventListener('input',() => rascunhos.set(p.pedidoId,campo.value));
                    const b = cria('button','Enviar observação'); b.type = 'submit'; b.disabled = enviando;
                    form.append(label,campo,b);
                    form.addEventListener('submit',e => {
                        e.preventDefault();
                        const observacao = nota(campo.value);
                        if (!observacao) { aviso('Escreva a observação antes de enviar.',true); return; }
                        void registrar({acao:'observacao',pedidoId:p.pedidoId,observacao,chaveEnvio:win.crypto.randomUUID()});
                    });
                    box.append(form);
                } else if (p.status === 'pronto' || p.status === 'entregue' || bloqueados.has(p.pedidoId)) {
                    box.append(cria('p','Para ajustar este pedido, fale com o atendente.'));
                }
                lista.append(box);
            }
        }
        async function atualizarPedidos({suave = false} = {}) {
            if (!s.sessao || consultando || enviando) return;
            consultando = true;
            if (!suave) el('atualizar').disabled = true;
            const sessaoNaConsulta = s.sessao;
            try {
                const r = await chamar({acao:'status'});
                if (s.sessao !== sessaoNaConsulta || enviando) return;
                if (r.ok && Array.isArray(r.dados?.pedidos)) {
                    const mudou = pedidosDesenhados !== JSON.stringify(r.dados.pedidos);
                    pedidos = r.dados.pedidos;
                    el('estadoPedidos').textContent = pedidos.length ? '' : 'Você ainda não enviou pedidos nesta sessão.';
                    if (mudou && (!suave || !el('listaPedidos').contains(doc.activeElement))) desenharPedidos();
                } else if ([401,403].includes(r.status)) encerrarSessao();
                else throw new Error('status');
            } catch { el('estadoPedidos').textContent = 'Não foi possível atualizar agora. Tente novamente.'; }
            finally { consultando = false; el('atualizar').disabled = false; }
        }
        async function registrar(t) {
            if (enviando || !s.sessao || !tentativaValida(t) || (s.pendente && s.pendente.chaveEnvio !== t.chaveEnvio)) return;
            const anterior = s.pendente;
            s.pendente = t;
            try { gravar(); } catch {
                s.pendente = anterior;
                aviso('Não foi possível salvar a tentativa. Fale com o atendente.',true); return;
            }
            enviando = true; desenharCarrinho(); desenharProdutos(); desenharPedidos();
            let novoPedido = false, precisaAtualizar = false;
            try {
                const r = await chamar(t);
                if (r.ok && resultadoValido(t,r.dados)) {
                    s.pendente = null; gravar();
                    if (t.acao === 'pedido') {
                        carrinho.clear(); el('notaPedido').value = '';
                        aviso('Pedido #'+r.dados.pedidoId+' enviado à cozinha. Acompanhe o preparo abaixo.');
                        novoPedido = true;
                    } else {
                        rascunhos.delete(t.pedidoId); aviso('Observação enviada. A confirmação de leitura aparece no pedido.');
                        precisaAtualizar = true;
                    }
                } else if ([401,403].includes(r.status)) encerrarSessao();
                else if (rejeicaoDefinitiva(r.status)) {
                    s.pendente = null; gravar();
                    if (t.acao === 'observacao' && r.status === 409) {
                        bloqueados.add(t.pedidoId); precisaAtualizar = true;
                        aviso('Não dá mais para incluir observação neste pedido. Fale com o atendente.',true);
                    } else {
                        aviso(r.dados?.mensagem || 'Não foi possível enviar. Revise os dados ou fale com o atendente.',true);
                        if (t.acao === 'pedido') void carregarCatalogo();
                    }
                } else throw new Error('uncertain');
            } catch {
                s.pendente = t;
                aviso(t.acao === 'pedido' ? 'O envio ainda não foi confirmado. Toque em Verificar envio. Não refaça o pedido.' :
                    'O envio ainda não foi confirmado. Toque em Verificar observação.',true);
            } finally {
                enviando = false; desenharCarrinho(); desenharProdutos(); desenharPedidos();
                if (novoPedido) mudarAba('pedidos',true);
                else if (precisaAtualizar) void atualizarPedidos();
            }
        }
        el('formPin').addEventListener('submit',e => {
            e.preventDefault();
            const pin = el('pin').value.trim();
            el('pin').value = '';
            if (/^\d{6}$/.test(pin)) void abrir(pin);
        });
        el('tentarEntrada').addEventListener('click',() => void abrir());
        el('busca').addEventListener('input',desenharProdutos);
        el('recarregar').addEventListener('click',() => void carregarCatalogo());
        el('atualizar').addEventListener('click',() => { desenharPedidos(); void atualizarPedidos(); });
        el('abaCardapio').addEventListener('click',() => mudarAba('cardapio'));
        el('abaPedidos').addEventListener('click',() => mudarAba('pedidos'));
        el('novoPedido').addEventListener('click',() => mudarAba('cardapio',true));
        el('abrirCarrinho').addEventListener('click',() => { el('tituloCarrinho').focus({preventScroll:true}); el('carrinho').scrollIntoView(); });
        el('formPedido').addEventListener('submit',e => {
            e.preventDefault();
            if (enviando || s.pendente?.acao === 'observacao') return;
            if (s.pendente) { void registrar(s.pendente); return; }
            if (!pronta) return;
            try { void registrar(montarPedido(carrinho,produtos,win.crypto.randomUUID(),el('notaPedido').value)); }
            catch (e) { aviso(e.message,true); }
        });
        win.setInterval(() => { if (tela === 'pedidos' && !doc.hidden) void atualizarPedidos({suave:true}); },6500);
        if (s.sessao) { abrirArea(); if (tela !== 'pedidos') void atualizarPedidos({suave:true}); }
        else void abrir();
    }
    return {iniciar,lerSessao,montarPedido,permiteNota,resultadoValido,rejeicaoDefinitiva,tentativaValida,preco,estoque,urlImagem};
})();
if (typeof module === 'object' && module.exports) module.exports = Mesa;
else Mesa.iniciar(document,window,typeof API_BASE === 'string' ? API_BASE : '');
