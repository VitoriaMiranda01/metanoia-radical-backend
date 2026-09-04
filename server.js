process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const https = require('https');
const axios = require('axios');
const qs = require('qs');
const QRCode = require('qrcode');
require('dotenv').config();

const app = express();
app.use(cors({
    origin: [
        'https://metanoiaradicalserra.com.br',
        'https://www.metanoiaradicalserra.com.br'
    ]
}));
app.use(express.json());

// Configuração do certificado mTLS (carregado sob demanda)
function getHttpsAgent() {
    const certContent = process.env.SICOOB_CERT_CONTENT
        ? Buffer.from(process.env.SICOOB_CERT_CONTENT, 'base64').toString('utf-8')
        : fs.readFileSync(process.env.SICOOB_CERT_PATH);

    const keyContent = process.env.SICOOB_KEY_CONTENT
        ? Buffer.from(process.env.SICOOB_KEY_CONTENT, 'base64').toString('utf-8')
        : fs.readFileSync(process.env.SICOOB_KEY_PATH);

    return new https.Agent({
        cert: certContent,
        key: keyContent,
        passphrase: process.env.SICOOB_CERT_PASS,
        rejectUnauthorized: false
    });
}

// Rota de health check
app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

// Rota para Criar Cobrança PIX
app.post('/gerar-pix', async (req, res) => {
    try {
        const { valor, cpf, nome } = req.body;
        const httpsAgent = getHttpsAgent();

        // 1. Obter token de acesso
        const authResponse = await axios({
            method: 'post',
            url: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent,
            data: qs.stringify({
                grant_type: 'client_credentials',
                client_id: process.env.SICOOB_CLIENT_ID,
                scope: 'cob.read cob.write pix.read pix.write'
            })
        });

        const token = authResponse.data.access_token;

        // 2. Criar a cobrança PIX
        const cobranca = await axios({
            method: 'post',
            url: 'https://api.sicoob.com.br/pix/api/v2/cob',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent,
            data: {
                calendario: { expiracao: 3600 },
                devedor: {
                    cpf: cpf.replace(/\D/g, ''),
                    nome: nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                },
                valor: {
                    original: parseFloat(valor).toFixed(2).toString()
                },
                chave: '61092027000146',
                solicitacaoPagador: 'Inscricao Metanoia Radical'
            }
        });

        // 3. Obter o código PIX copia e cola (brcode)
        const txid = cobranca.data.txid;
        let pixCopiaECola = cobranca.data.brcode || cobranca.data.pixCopiaECola;

        // Se não veio na criação, consulta pelo txid
        if (!pixCopiaECola) {
            const cobConsulta = await axios({
                method: 'get',
                url: `https://api.sicoob.com.br/pix/api/v2/cob/${txid}`,
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'User-Agent': 'MetanoiaRadical-App/1.0'
                },
                httpsAgent
            });
            pixCopiaECola = cobConsulta.data.brcode || cobConsulta.data.pixCopiaECola;
        }

        if (!pixCopiaECola) {
            return res.status(500).json({
                error: 'Código PIX não retornado pelo Sicoob. Verifique a chave PIX e o status da conta.'
            });
        }

        // 4. Gerar imagem do QR Code localmente
        const qrcode = await QRCode.toDataURL(pixCopiaECola);

        // txid precisa ir na resposta -- e o identificador real da cobranca no
        // Sicoob, usado depois para casar a notificacao do webhook com o
        // registro correto na tabela pix_sicoob (ver sicoob-pix-create).
        res.json({ pixCopiaECola, qrcode, txid });

    } catch (error) {
        console.error('Erro ao gerar PIX:', error.response ? JSON.stringify(error.response.data) : error.message);
        res.status(500).json({
            error: 'Erro ao criar cobrança PIX',
            detalhes: error.response?.data || error.message
        });
    }
});

// Rota TEMPORARIA: cadastra a URL do webhook Pix no Sicoob (PUT
// /webhook/{chave}), pra ele comecar a notificar pagamentos confirmados.
// So precisa ser chamada uma vez -- depois de confirmar que funcionou (veja
// GET /verificar-webhook abaixo), pode remover as duas rotas daqui.
app.post('/configurar-webhook', async (req, res) => {
    try {
        const webhookUrl = req.body?.webhookUrl
            || 'https://yxootyzlpefyztiiacrs.supabase.co/functions/v1/sicoob-webhook-handler?token=LUJHlKny6ibSVcWGvf4DOj8y5w7HA4I4ALR-bX8D6cU';
        const chave = '61092027000146';
        const httpsAgent = getHttpsAgent();

        const authResponse = await axios({
            method: 'post',
            url: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent,
            data: qs.stringify({
                grant_type: 'client_credentials',
                client_id: process.env.SICOOB_CLIENT_ID,
                scope: 'webhook.read webhook.write'
            })
        });

        const token = authResponse.data.access_token;

        const webhookResponse = await axios({
            method: 'put',
            url: `https://api.sicoob.com.br/pix/api/v2/webhook/${chave}`,
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent,
            data: { webhookUrl }
        });

        res.json({ success: true, webhookUrl, status: webhookResponse.status, data: webhookResponse.data });

    } catch (error) {
        console.error('Erro ao configurar webhook:', error.response ? JSON.stringify(error.response.data) : error.message);
        res.status(500).json({
            error: 'Erro ao configurar webhook',
            detalhes: error.response?.data || error.message
        });
    }
});

// Rota TEMPORARIA: confirma o que ficou cadastrado no Sicoob pra essa chave.
app.get('/verificar-webhook', async (req, res) => {
    try {
        const chave = '61092027000146';
        const httpsAgent = getHttpsAgent();

        const authResponse = await axios({
            method: 'post',
            url: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent,
            data: qs.stringify({
                grant_type: 'client_credentials',
                client_id: process.env.SICOOB_CLIENT_ID,
                scope: 'webhook.read webhook.write'
            })
        });

        const token = authResponse.data.access_token;

        const webhookResponse = await axios({
            method: 'get',
            url: `https://api.sicoob.com.br/pix/api/v2/webhook/${chave}`,
            headers: {
                'Authorization': `Bearer ${token}`,
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent
        });

        res.json(webhookResponse.data);

    } catch (error) {
        console.error('Erro ao verificar webhook:', error.response ? JSON.stringify(error.response.data) : error.message);
        res.status(500).json({
            error: 'Erro ao verificar webhook',
            detalhes: error.response?.data || error.message
        });
    }
});

const PORT = process.env.PORT || 3001;

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Servidor rodando em http://localhost:${PORT}`);
    });
}

module.exports = app;
