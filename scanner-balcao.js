'use strict';

const LEITOR_SESSAO = 'menucentral.leitor-balcao.v1';
const TOKEN_RE = /^[a-fA-F0-9]{64}$/;
const CODIGO_RE = /^[\w.\-]{1,64}$/;
const UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const FORMATOS_CAMERA = ['code_128', 'ean_13', 'ean_8', 'upc_a'];

function lerSessao(storage, fragmento = '') {
    let anterior = null;
    try { anterior = JSON.parse(storage.getItem(LEITOR_SESSAO) || 'null'); } catch {}
    const novo = fragmento.length > 0 ? fragmento.slice(1) : null;
    const token = (novo ?? anterior?.token) || '';
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
    const normalizado = token.toLowerCase();
    const p = anterior?.token === normalizado ? anterior.pendente : null;
    const pendente = p && typeof p.codigo === 'string' && typeof p.eventoId === 'string' &&
        CODIGO_RE.test(p.codigo) && UUID_RE.test(p.eventoId)
        ? { codigo: p.codigo, eventoId: p.eventoId } : null;
    return { token: normalizado, pendente };
}

function montarLeitor({ win, doc, endpoint, requisitar }) {
    const el = id => doc.getElementById(id);
    const { location, history, navigator } = win;
    const fragmento = location.hash;
    // Remova a sessão do endereço antes de abrir a câmera ou iniciar chamadas.
    if (fragmento) history.replaceState(history.state, '', location.pathname + location.search);
    let storage;
    try { storage = win.sessionStorage; } catch {}
    let sessao = lerSessao(storage, fragmento);
    let processando = false, encerrada = false;
    let stream = null, controles = null, geracaoCamera = 0, timer = null;
    const video = el('videoLeitor');
    const aviso = (texto, estilo = '') => {
        const caixa = el('scannerAviso');
        caixa.textContent = texto;
        caixa.className = estilo;
    };
    function salvarSessao() {
        try {
            if (sessao) storage.setItem(LEITOR_SESSAO, JSON.stringify(sessao));
            else storage.removeItem(LEITOR_SESSAO);
        } catch {}
    }
    function render() {
        const cameraAtiva = !!stream;
        const ocupado = processando || !!sessao?.pendente;
        el('scannerArea').hidden = !sessao;
        el('cameraQuadro').hidden = !cameraAtiva;
        el('iniciarLeitor').hidden = cameraAtiva || !!sessao?.pendente;
        el('pararLeitor').hidden = !cameraAtiva;
        el('iniciarLeitor').disabled = ocupado;
        el('repetirEnvio').hidden = !sessao?.pendente;
        el('repetirEnvio').disabled = processando || encerrada;
        el('scannerCodigo').disabled = ocupado || encerrada;
        el('enviarCodigo').disabled = ocupado || encerrada;
        el('encerrarLeitor').disabled = processando;
    }
    function pararCamera() {
        geracaoCamera++;
        win.clearTimeout(timer);
        timer = null;
        try { controles?.stop(); } catch {}
        controles = null;
        try { stream?.getTracks().forEach(track => track.stop()); } catch {}
        stream = null;
        if (video.srcObject) {
            video.pause();
            video.srcObject = null;
        }
        render();
    }
    async function transmitir() {
        if (!sessao?.pendente || processando || encerrada) return;
        const atual = sessao;
        const pendente = atual.pendente;
        processando = true;
        render();
        aviso('Enviando leitura ao caixa…');
        const abortador = new win.AbortController();
        const limite = win.setTimeout(() => abortador.abort(), 8000);
        try {
            const resposta = await requisitar(endpoint, {
                method: 'POST', mode: 'cors', cache: 'no-store', redirect: 'error', credentials: 'omit',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: atual.token, codigo: pendente.codigo, eventoId: pendente.eventoId }),
                signal: abortador.signal
            });
            let dados;
            try { dados = await resposta.json(); } catch {}
            if (resposta.ok && dados?.aceito === true) {
                atual.pendente = null;
                salvarSessao();
                el('scannerCodigo').value = '';
                aviso('Leitura enviada. Confira o item na lista do caixa.', 'sucesso');
            } else if (resposta.status === 401 || resposta.status === 403 || resposta.status === 410) {
                // Pode ter sido aceita antes de a sessão vencer; não crie outro evento às cegas.
                encerrada = true;
                aviso('Sessão do leitor indisponível. Confira a última leitura no caixa e abra um novo link de pareamento.', 'erro');
            } else if ([400, 404, 409, 422].includes(resposta.status) && typeof dados?.mensagem === 'string') {
                // O servidor informou que a operação foi rejeitada.
                atual.pendente = null;
                salvarSessao();
                aviso(dados.mensagem.slice(0, 240), 'erro');
            } else {
                throw new Error('confirmação indisponível');
            }
        } catch {
            aviso('Não recebi a confirmação. Toque em “Conferir e reenviar leitura” para consultar o mesmo envio, sem adicionar uma segunda unidade.', 'erro');
        } finally {
            win.clearTimeout(limite);
            processando = false;
            render();
        }
    }
    function novoCodigo(valor) {
        if (!sessao || processando || sessao.pendente || encerrada) return false;
        const codigo = String(valor ?? '').trim();
        if (!CODIGO_RE.test(codigo)) {
            aviso('Código inválido. Use letras, números, hífen, ponto ou sublinhado.', 'erro');
            return false;
        }
        if (typeof win.crypto?.randomUUID !== 'function') {
            aviso('Abra o link seguro (HTTPS) do Menu Central para enviar leituras.', 'erro');
            return false;
        }
        pararCamera();
        sessao.pendente = { codigo, eventoId: win.crypto.randomUUID() };
        salvarSessao();
        void transmitir();
        return true;
    }
    async function iniciarCamera() {
        if (!sessao || processando || sessao.pendente || encerrada || stream) return;
        let leitor;
        const geracao = ++geracaoCamera;
        el('iniciarLeitor').disabled = true;
        if (!navigator.mediaDevices?.getUserMedia) {
            aviso('A câmera exige um navegador compatível e o endereço HTTPS. Você ainda pode digitar o código.', 'erro');
            render();
            return;
        }
        const Native = win.BarcodeDetector;
        try {
            if (Native && typeof Native.getSupportedFormats === 'function') {
                const formatos = await Native.getSupportedFormats();
                if (FORMATOS_CAMERA.every(formato => formatos.includes(formato))) {
                    leitor = new Native({ formats: formatos.includes('itf') ? [...FORMATOS_CAMERA, 'itf'] : FORMATOS_CAMERA });
                }
            }
        } catch {}
        const Fallback = win.ZXingBrowser?.BrowserMultiFormatOneDReader;
        if (!leitor && !Fallback) {
            if (geracaoCamera === geracao) {
                aviso('O navegador não oferece leitor de câmera. Digite o código ou tente em outro navegador.', 'erro');
                render();
            }
            return;
        }
        if (geracaoCamera !== geracao || doc.hidden) return;
        aviso('Permita o acesso à câmera para ler o código.');
        try {
            const novaStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
                audio: false
            });
            if (geracaoCamera !== geracao || doc.hidden) {
                novaStream.getTracks().forEach(track => track.stop());
                return;
            }
            stream = novaStream;
            render();
            aviso('Centralize o código de barras na câmera.');
            if (leitor) {
                video.srcObject = stream;
                await video.play();
                const loop = async () => {
                    if (geracaoCamera !== geracao || !stream) return;
                    try {
                        if (video.readyState >= 2) {
                            const resultados = await leitor.detect(video);
                            if (geracaoCamera !== geracao) return;
                            const candidatos = (resultados || []).filter(x => x.format !== 'itf' || /^\d{14}$/.test(x.rawValue)).map(x => x.rawValue).filter(c => typeof c === 'string' && CODIGO_RE.test(c.trim()));
                            if (candidatos.length === 1 && novoCodigo(candidatos[0])) return;
                            if (candidatos.length > 1) aviso('Há mais de um código no quadro. Aponte para uma única embalagem.');
                        }
                    } catch {}
                    if (geracaoCamera === geracao) timer = win.setTimeout(loop, 180);
                };
                timer = win.setTimeout(loop, 0);
            } else {
                // Bundle local: recebe apenas o vídeo no navegador, nada da sessão de caixa.
                const ctrl = await new Fallback().decodeFromStream(stream, video, (resultado) => {
                    if (geracaoCamera !== geracao || !resultado) return;
                    // IDs estáveis do bundle ZXing fixado: Code 128, EAN-8/13, ITF e UPC-A.
                    // Não enviar UPC-E sem expansão: o texto de 8 dígitos é ambíguo.
                    const formato = resultado.getBarcodeFormat();
                    const codigo = resultado.getText();
                    if ([4, 6, 7, 14].includes(formato) || (formato === 8 && /^\d{14}$/.test(codigo))) novoCodigo(codigo);
                    else aviso('Use Code 128, EAN, UPC-A ou ITF de 14 dígitos.');
                });
                if (geracaoCamera !== geracao) ctrl.stop();
                else controles = ctrl;
            }
        } catch {
            if (geracaoCamera === geracao) {
                pararCamera();
                aviso('Não foi possível usar a câmera. Confira a permissão ou digite o código.', 'erro');
            }
        }
    }
    el('iniciarLeitor').addEventListener('click', iniciarCamera);
    el('pararLeitor').addEventListener('click', () => { pararCamera(); aviso('Câmera desligada.'); });
    el('repetirEnvio').addEventListener('click', transmitir);
    el('codigoManual').addEventListener('submit', evento => {
        evento.preventDefault();
        novoCodigo(el('scannerCodigo').value);
    });
    el('encerrarLeitor').addEventListener('click', () => {
        if (!sessao || processando) return;
        if (sessao.pendente && !win.confirm('Confira no caixa se a última leitura entrou antes de desconectar. Desconectar mesmo assim?')) return;
        sessao = null;
        pararCamera();
        salvarSessao();
        aviso('Celular desconectado. Abra um novo link no caixa para voltar.');
    });
    win.addEventListener('pagehide', pararCamera);
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) pararCamera(); });
    salvarSessao();
    render();
    if (sessao) aviso(sessao.pendente ? 'Há uma leitura sem confirmação. Confira e reenvie antes de ler outra.' :
        'Leitor pronto. Ative a câmera ou digite o código.');
    return { iniciarCamera, novoCodigo, transmitir, pararCamera };
}

if (typeof module !== 'undefined') module.exports = { lerSessao, montarLeitor, LEITOR_SESSAO };
if (typeof window !== 'undefined') {
    montarLeitor({ win: window, doc: document, endpoint: `${API_BASE}/api/balcao/scan`, requisitar: window.fetch.bind(window) });
}
