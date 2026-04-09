process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
process.env.NODE_OPTIONS = '--openssl-legacy-provider';
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const https = require('https');
const axios = require('axios');
const qs = require('qs'); // Utilitário para formatar os dados do token
require('dotenv').config();

const app = express();
app.use(cors({
    origin: [
        'https://metanoiaradicalserra.com.br',
        'https://www.metanoiaradicalserra.com.br'
    ]
}));
app.use(express.json());

// Configuração para certificados .pem
// Suporta tanto variáveis de ambiente com conteúdo direto (produção/Railway)
// quanto caminhos de arquivo (desenvolvimento local)
const certContent = process.env.SICOOB_CERT_CONTENT
    ? Buffer.from(process.env.SICOOB_CERT_CONTENT, 'base64').toString('utf-8')
    : fs.readFileSync(process.env.SICOOB_CERT_PATH);

const keyContent = process.env.SICOOB_KEY_CONTENT
    ? Buffer.from(process.env.SICOOB_KEY_CONTENT, 'base64').toString('utf-8')
    : fs.readFileSync(process.env.SICOOB_KEY_PATH);

const httpsAgent = new https.Agent({
    cert: certContent,
    key: keyContent,
    passphrase: process.env.SICOOB_CERT_PASS,
    rejectUnauthorized: false
});

// Rota para Gerar Token do Sicoob
app.get('/token', async (req, res) => {
    try {
        const data = qs.stringify({
            'grant_type': 'client_credentials',
            'client_id': process.env.SICOOB_CLIENT_ID,
            'scope': 'cob.read cob.write pix.read pix.write' // Escopos para PIX
        });

        const response = await axios({
            method: 'post',
            url: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token',
            headers: { 
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            httpsAgent: httpsAgent,
            data: data
        });

        res.json(response.data);
    } catch (error) {
        console.error(error.response ? error.response.data : error.message);
        res.status(500).json({ error: 'Erro ao obter token', detalhes: error.message });
    }
});

const QRCode = require('qrcode');

// Rota para Criar Cobrança PIX
app.post('/gerar-pix', async (req, res) => {
    try {
        const { valor, cpf, nome } = req.body;

        // 1. Pegar o Token (Corrigido: Sintaxe limpa)
        const authResponse = await axios({
            method: 'post', // Faltava o método aqui
            url: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token',
            headers: { 
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent: httpsAgent,
            data: qs.stringify({
                'grant_type': 'client_credentials',
                'client_id': process.env.SICOOB_CLIENT_ID,
                scope: 'cob.read cob.write pix.read pix.write'
            })
        });

        const token = authResponse.data.access_token;

        // 2. Criar a Cobrança
        const cobranca = await axios({
            method: 'post',
            url: 'https://api.sicoob.com.br/pix/api/v2/cob', 
            headers: { 
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'User-Agent': 'MetanoiaRadical-App/1.0'
            },
            httpsAgent: httpsAgent,
            data: {
                calendario: { expiracao: 3600 },
                devedor: { 
                    cpf: cpf.replace(/\D/g, ''), 
                    nome: nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "") // Remove acentos
                },
                valor: { 
                    original: parseFloat(valor).toFixed(2).toString()
                },
                chave: '61092027000146', 
                solicitacaoPagador: 'Inscricao Metanoia Radical'
            }
        });

        // 3. Obter pixCopiaECola (com retry se vier vazio)
        const txid = cobranca.data.txid;
        // O Sicoob retorna o código PIX no campo "brcode" (não "pixCopiaECola")
        // Tenta brcode primeiro, depois pixCopiaECola como fallback
        let pixCopiaECola = cobranca.data.brcode || cobranca.data.pixCopiaECola;

        // O Sicoob retorna o código PIX no campo "brcode" (não "pixCopiaECola")
        // Tenta brcode primeiro, depois pixCopiaECola como fallback
        pixCopiaECola = cobranca.data.brcode || cobranca.data.pixCopiaECola;

        if (!pixCopiaECola) {
            const cobConsulta = await axios({
                method: 'get',
                url: `https://api.sicoob.com.br/pix/api/v2/cob/${txid}`,
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'User-Agent': 'MetanoiaRadical-App/1.0'
                },
                httpsAgent: httpsAgent
            });
            pixCopiaECola = cobConsulta.data.brcode || cobConsulta.data.pixCopiaECola;
        }

        if (!pixCopiaECola) {
            return res.status(500).json({ 
                error: 'Erro ao criar cobrança PIX', 
                detalhes: 'Código PIX não retornado pelo Sicoob. Verifique a chave PIX e o status da conta.' 
            });
        }

        // 4. Gerar QR Code localmente
        const qrcode = await QRCode.toDataURL(pixCopiaECola);

        res.json({ pixCopiaECola, qrcode });

    } catch (error) {
        // Log detalhado para sabermos exatamente onde travou
        console.error("Erro detalhado:", error.response ? JSON.stringify(error.response.data) : error.message);
        res.status(500).json({ 
            error: 'Erro ao criar cobrança PIX', 
            detalhes: error.response?.data || error.message 
        });
    }
});

// Rota para Criar Boleto
app.post('/gerar-boleto', async (req, res) => {
    try {
        const { valor, cpf, nome, endereco, cidade, cep, uf } = req.body;

        // 1. Pegar o Token (Mesmo processo do Pix)
        const authResponse = await axios({
            method: 'post',
            url: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            httpsAgent: httpsAgent,
            data: qs.stringify({
                'grant_type': 'client_credentials',
                'client_id': process.env.SICOOB_CLIENT_ID,
                'scope': 'boletos_inclusao' // Escopo específico para boletos
            })
        });

        const token = authResponse.data.access_token;

        // 2. Criar o Boleto
        const boleto = await axios({
            method: 'post',
            url: 'https://api.sicoob.com.br/cobranca-bancaria/v2/boletos', 
            headers: { 
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            httpsAgent: httpsAgent,
            data: [{
                numeroContrato: parseInt(process.env.SICOOB_NUMERO_CONTRATO),
                modalidade: 1,
                nossoNumero: Math.floor(Math.random() * 9000000) + 1000000,
                dataVencimento: "2026-05-30",
                valor: parseFloat(valor),
                identificacaoEmissaoBoleto: 2,       // 2 = Cliente Emite
                identificacaoDistribuicaoBoleto: 2,  // 2 = Cliente Distribui
                numeroParcela: 1,
                tipoDesconto: 0,                     // 0 = Sem Desconto
                tipoMulta: 0,                        // 0 = Isento
                tipoJurosMora: 3,                    // 3 = Isento
                codigoNegativacao: 3,                // 3 = Não Negativar
                numeroDiasNegativacao: 0,
                codigoProtesto: 3,                   // 3 = Não Protestar
                numeroDiasProtesto: 0,
                pagador: {
                    numeroCpfCnpj: cpf.replace(/\D/g, ''),
                    nome: nome,
                    endereco: endereco,
                    bairro: 'N/I',
                    cidade: cidade,
                    cep: cep.replace(/\D/g, ''),
                    uf: uf
                }
            }]
        });

        res.json(boleto.data);

    } catch (error) {
        console.error("Erro Boleto:", error.response ? error.response.data : error.message);
        res.status(500).json({ error: 'Erro ao criar boleto', detalhes: error.response?.data });
    }
});

const PORT = process.env.PORT || 3001;

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`🚀 Vitória, seu servidor está rodando em http://localhost:${PORT}`);
    });
}

module.exports = app;