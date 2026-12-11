'use strict';

// Provedor Sicredi -- API Pix no padrao Bacen.
// Base: "Guia Tecnico Integracoes API Pix Sicredi".
//
// Diferencas para o Sicoob:
// - token em POST {base}/oauth/token com "Authorization: Basic
//   base64(client_id:client_secret)";
// - o token vale cerca de 60 minutos e PRECISA ser reaproveitado: pedir um
//   token novo a cada cobranca pode fazer o Sicredi bloquear o IP;
// - mTLS com certificado + chave privada + cadeia Sicredi, e o certificado do
//   servidor do Sicredi E conferido (rejectUnauthorized ligado).
//
// Ainda nao testado contra o Sicredi de verdade: falta a credencial de
// homologacao. A versao da API (/api/v2 ou /api/v3) deve ser confirmada na
// colecao do Postman do Portal do Desenvolvedor -- por isso fica configuravel.

const https = require('https');
const tls = require('tls');
const axios = require('axios');
const qs = require('qs');
const { lerSegredo, exigirVariavel } = require('../lib/config');

const URL_PRODUCAO = 'https://api-pix.sicredi.com.br';
const ESCOPOS_PADRAO = 'cob.read cob.write pix.read';
// Renova o token um pouco antes de vencer, para nao usar um token que expira
// no meio da chamada.
const MARGEM_RENOVACAO_MS = 60 * 1000;

const baseUrl = () => (process.env.SICREDI_BASE_URL || URL_PRODUCAO).replace(/\/+$/, '');
const caminhoApi = () => (process.env.SICREDI_API_PATH || '/api/v2').replace(/\/+$/, '');

let agente = null;
function obterAgente() {
  if (agente) return agente;

  const cert = lerSegredo('SICREDI_CERT');
  const key = lerSegredo('SICREDI_KEY');
  const ca = lerSegredo('SICREDI_CA');
  if (!cert || !key) throw new Error('Certificado do Sicredi nao configurado');

  agente = new https.Agent({
    cert,
    key,
    passphrase: process.env.SICREDI_KEY_PASS || undefined,
    // Cadeia Sicredi, se informada, SOMADA as autoridades publicas do Node
    // (passar so "ca" substituiria a lista padrao).
    ca: ca ? [...tls.rootCertificates, ca] : undefined,
    rejectUnauthorized: true,
    keepAlive: true,
  });
  return agente;
}

// --- Token (reaproveitado ate perto de vencer) ---------------------------
let tokenEmCache = null; // { valor, venceEm }
let pedidoEmAndamento = null; // evita dois pedidos de token simultaneos

async function pedirToken() {
  const clientId = exigirVariavel('SICREDI_CLIENT_ID');
  const clientSecret = exigirVariavel('SICREDI_CLIENT_SECRET');
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  const resposta = await axios({
    method: 'post',
    url: `${baseUrl()}/oauth/token`,
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    httpsAgent: obterAgente(),
    data: qs.stringify({
      grant_type: 'client_credentials',
      scope: process.env.SICREDI_ESCOPOS || ESCOPOS_PADRAO,
    }),
  });

  const { access_token: valor, expires_in: expiraEm } = resposta.data || {};
  if (!valor) throw new Error('Sicredi nao devolveu access_token');

  // O guia descreve expires_in como milissegundos, mas o exemplo traz 3599
  // (segundos). Valores abaixo de 100 mil sao tratados como segundos.
  const segundos = Number(expiraEm) > 100000 ? Number(expiraEm) / 1000 : Number(expiraEm) || 3600;
  tokenEmCache = { valor, venceEm: Date.now() + segundos * 1000 - MARGEM_RENOVACAO_MS };
  return valor;
}

async function obterToken() {
  if (tokenEmCache && Date.now() < tokenEmCache.venceEm) return tokenEmCache.valor;
  if (!pedidoEmAndamento) {
    pedidoEmAndamento = pedirToken().finally(() => {
      pedidoEmAndamento = null;
    });
  }
  return pedidoEmAndamento;
}

function descartarToken() {
  tokenEmCache = null;
}

/**
 * Chamada autenticada a API. Se o Sicredi responder 401 (token recusado),
 * descarta o token e tenta mais uma vez com um novo.
 */
async function chamarApi(config, tentativa = 1) {
  const token = await obterToken();
  try {
    return await axios({
      ...config,
      url: `${baseUrl()}${caminhoApi()}${config.url}`,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...config.headers,
      },
      httpsAgent: obterAgente(),
    });
  } catch (erro) {
    if (erro.response?.status === 401 && tentativa === 1) {
      descartarToken();
      return chamarApi(config, 2);
    }
    throw erro;
  }
}

/**
 * Cria uma cobranca imediata e devolve { txid, pixCopiaECola }.
 */
async function criarCobranca({ cobranca }) {
  const criada = await chamarApi({
    method: 'post',
    url: '/cob',
    data: {
      ...cobranca,
      // Recomendacao do Sicredi: o pagador nao pode alterar o valor.
      valor: { ...cobranca.valor, modalidadeAlteracao: 0 },
      chave: exigirVariavel('SICREDI_CHAVE_PIX'),
    },
  });

  const txid = criada.data?.txid;
  let pixCopiaECola = criada.data?.pixCopiaECola;

  if (!pixCopiaECola && txid) {
    const consulta = await chamarApi({ method: 'get', url: `/cob/${encodeURIComponent(txid)}` });
    pixCopiaECola = consulta.data?.pixCopiaECola;
  }

  return { txid, pixCopiaECola };
}

/** Cadastra (ou troca) a URL do webhook da chave Pix configurada. */
async function cadastrarWebhook(webhookUrl) {
  const chave = encodeURIComponent(exigirVariavel('SICREDI_CHAVE_PIX'));
  await chamarApi({ method: 'put', url: `/webhook/${chave}`, data: { webhookUrl } });
}

/** Mostra o webhook cadastrado para a chave Pix configurada. */
async function consultarWebhook() {
  const chave = encodeURIComponent(exigirVariavel('SICREDI_CHAVE_PIX'));
  const resposta = await chamarApi({ method: 'get', url: `/webhook/${chave}` });
  return resposta.data;
}

// So para os testes automaticos.
function _reiniciarParaTestes() {
  agente = null;
  tokenEmCache = null;
  pedidoEmAndamento = null;
}

module.exports = {
  nome: 'sicredi',
  criarCobranca,
  cadastrarWebhook,
  consultarWebhook,
  _reiniciarParaTestes,
};
