'use strict';

const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const QRCode = require('qrcode');
require('dotenv').config();

const { provedorAtivo } = require('./providers');

const app = express();
app.use(cors({
    origin: [
        'https://metanoiaradicalserra.com.br',
        'https://www.metanoiaradicalserra.com.br'
    ]
}));
app.use(express.json());

// Prazo do QR Code pedido ao banco: 30 minutos, definido pelo cliente em
// 11/12/2026. Igual ao expires_at que a Edge Function grava (antes o banco
// recebia 60 min e o sistema considerava 30).
const EXPIRACAO_SEGUNDOS = Number(process.env.PIX_EXPIRACAO_SEGUNDOS) || 1800;
const ERRO_COBRANCA = 'Erro ao criar cobrança PIX';

// --- Segredo compartilhado com a Edge Function ---------------------------
// O CORS so limita navegadores: sem isto, qualquer pessoa chamava /gerar-pix
// direto e gerava cobrancas em nome da organizacao.
//
// Se BACKEND_SHARED_SECRET estiver definido, o cabecalho x-metanoia-secret e
// obrigatorio. Se nao estiver, a rota continua aberta como antes (e avisa no
// log) -- assim a Edge Function pode ser publicada primeiro, ja enviando o
// cabecalho, e so depois o segredo e ligado aqui, sem derrubar pagamentos.
let avisouSemSegredo = false;

function segredoConfere(recebido, esperado) {
    const a = Buffer.from(String(recebido || ''));
    const b = Buffer.from(esperado);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function exigirSegredo(req, res, next) {
    const esperado = process.env.BACKEND_SHARED_SECRET;
    if (!esperado) {
        if (!avisouSemSegredo) {
            console.warn('[pix] BACKEND_SHARED_SECRET nao definido: /gerar-pix esta aberto');
            avisouSemSegredo = true;
        }
        return next();
    }
    if (!segredoConfere(req.get('x-metanoia-secret'), esperado)) {
        return res.status(401).json({ error: 'Nao autorizado' });
    }
    return next();
}

// Resumo do erro para o log: status e codigo, sem corpo de requisicao nem
// dados do pagador.
function resumoDoErro(erro) {
    const status = erro.response?.status;
    const dados = erro.response?.data || {};
    const tipo = dados.type || dados.title || dados.error || dados.mensagem;
    return [status && `status=${status}`, tipo && `tipo=${tipo}`, !status && erro.message]
        .filter(Boolean)
        .join(' ');
}

// Rota de health check
app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

// Rota para Criar Cobrança PIX
app.post('/gerar-pix', exigirSegredo, async (req, res) => {
    const { valor, cpf, nome } = req.body || {};
    if (!valor || typeof cpf !== 'string' || typeof nome !== 'string') {
        return res.status(400).json({ error: 'Dados da cobrança incompletos' });
    }

    let provedor;
    try {
        provedor = provedorAtivo();
        const { txid, pixCopiaECola } = await provedor.criarCobranca({
            cobranca: {
                calendario: { expiracao: EXPIRACAO_SEGUNDOS },
                devedor: {
                    cpf: cpf.replace(/\D/g, ''),
                    nome: nome.normalize('NFD').replace(/[̀-ͯ]/g, '')
                },
                valor: { original: parseFloat(valor).toFixed(2).toString() },
                solicitacaoPagador: 'Inscricao Metanoia Radical'
            }
        });

        if (!pixCopiaECola) {
            console.error(`[pix] ${provedor.nome}: cobranca sem codigo copia e cola`);
            return res.status(500).json({
                error: 'Código PIX não retornado pelo banco. Verifique a chave PIX e o status da conta.'
            });
        }

        // Imagem do QR Code gerada localmente.
        const qrcode = await QRCode.toDataURL(pixCopiaECola);

        // txid e o identificador da cobranca no banco, usado pelo webhook
        // para achar o registro certo em pix_sicoob (ver sicoob-pix-create).
        return res.json({ pixCopiaECola, qrcode, txid });
    } catch (erro) {
        console.error(`[pix] ${provedor?.nome || '?'}: falha ao gerar cobranca: ${resumoDoErro(erro)}`);
        return res.status(500).json({ error: ERRO_COBRANCA });
    }
});

const PORT = process.env.PORT || 3001;

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Servidor rodando na porta ${PORT}`);
    });
}

module.exports = app;
