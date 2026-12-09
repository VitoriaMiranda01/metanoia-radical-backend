'use strict';

// Provedor Sicoob -- o mesmo comportamento que estava em server.js.
// Nada aqui mudou de proposito: URLs, escopos, chave Pix, expiracao e a
// verificacao TLS desligada continuam iguais, para que a separacao em modulos
// nao altere o que esta em producao. Este provedor sai quando o Sicoob for
// desligado (Fase 6 do plano de migracao).

const https = require('https');
const axios = require('axios');
const qs = require('qs');
const { lerSegredo, exigirVariavel } = require('../lib/config');

const AUTH_URL =
  'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token';
const API_URL = 'https://api.sicoob.com.br/pix/api/v2';
const USER_AGENT = 'MetanoiaRadical-App/1.0';

// Chave CNPJ que ja estava fixa no codigo. Pode ser trocada por variavel.
const CHAVE_PADRAO = '61092027000146';

function criarAgente() {
  const cert = lerSegredo('SICOOB_CERT');
  const key = lerSegredo('SICOOB_KEY');
  if (!cert || !key) throw new Error('Certificado do Sicoob nao configurado');

  return new https.Agent({
    cert,
    key,
    passphrase: process.env.SICOOB_CERT_PASS,
    // Mantido como estava. O certificado do servidor do Sicoob nao e
    // conferido; ligar isto exige testar antes contra o Sicoob de verdade.
    rejectUnauthorized: false,
  });
}

async function obterToken(httpsAgent) {
  const resposta = await axios({
    method: 'post',
    url: AUTH_URL,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': USER_AGENT,
    },
    httpsAgent,
    data: qs.stringify({
      grant_type: 'client_credentials',
      client_id: exigirVariavel('SICOOB_CLIENT_ID'),
      scope: 'cob.read cob.write pix.read pix.write',
    }),
  });
  return resposta.data.access_token;
}

/**
 * Cria uma cobranca imediata e devolve { txid, pixCopiaECola }.
 * pixCopiaECola pode vir vazio; quem chama decide o que fazer.
 */
async function criarCobranca({ cobranca }) {
  const httpsAgent = criarAgente();
  const token = await obterToken(httpsAgent);
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
  };

  const criada = await axios({
    method: 'post',
    url: `${API_URL}/cob`,
    headers,
    httpsAgent,
    data: { ...cobranca, chave: process.env.SICOOB_CHAVE_PIX || CHAVE_PADRAO },
  });

  const txid = criada.data.txid;
  let pixCopiaECola = criada.data.brcode || criada.data.pixCopiaECola;

  // Se nao veio na criacao, consulta pelo txid.
  if (!pixCopiaECola && txid) {
    const consulta = await axios({
      method: 'get',
      url: `${API_URL}/cob/${txid}`,
      headers,
      httpsAgent,
    });
    pixCopiaECola = consulta.data.brcode || consulta.data.pixCopiaECola;
  }

  return { txid, pixCopiaECola };
}

module.exports = { nome: 'sicoob', criarCobranca };
